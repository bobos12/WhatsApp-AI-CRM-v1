import { Router, type Response } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { checkPermission, type AuthRequest } from '../../auth/auth.middleware';
import { HttpError, isManager } from '../../auth/authorize';
import { prisma } from '../../lib/prisma';
import { listImportTargets } from '../../contacts/import.service';
import { describeCode, INTEGRATION_MESSAGES } from '../../integrations/errors';
import { EXTRA_TARGETS, applyMapping, autoMap, flattenPayload } from '../../integrations/mapping';
import { SOURCE_LABELS, processIngestEvent } from '../../integrations/ingest.service';
import { appsScriptFor, ensureWriteBackHeaders, pollSource } from '../../integrations/google/sheets.service';
import {
  createSource,
  disconnectSource,
  getSourceOr404,
  hookUrl,
  PUSH_SOURCE_TYPES,
  reconnectSource,
  rotateSecret,
  serializeSource,
  WEBHOOK_SOURCE_TYPES,
} from '../../integrations/sources.service';

const router = Router();

function lang(req: AuthRequest): 'ar' | 'en' {
  return String(req.query.lang ?? req.headers['accept-language'] ?? 'ar').startsWith('en') ? 'en' : 'ar';
}

function fail(res: Response, error: unknown) {
  if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
  if (error instanceof z.ZodError) return res.status(400).json({ error: error.issues[0]?.message ?? 'Invalid input' });
  return res.status(500).json({ error: error instanceof Error ? error.message : 'Unknown error' });
}

function requireManager(req: AuthRequest) {
  if (!isManager(req.user?.role)) throw new HttpError(403, 'Only a manager can change integrations.');
}

const SOURCE_TYPES = Object.keys(SOURCE_LABELS) as [keyof typeof SOURCE_LABELS, ...Array<keyof typeof SOURCE_LABELS>];

// Every source with status, speed, last sync and lead count.
router.get('/', checkPermission('read', 'integrations'), async (req: AuthRequest, res) => {
  try {
    const sources = await prisma.integrationSource.findMany({
      where: { status: { not: 'DISCONNECTED' } },
      orderBy: { createdAt: 'asc' },
      include: { account: { select: { label: true } } },
    });
    res.json(sources.map((s) => serializeSource(s, lang(req))));
  } catch (error) {
    fail(res, error);
  }
});

// What an incoming field can be mapped onto, plus the message catalogue for codes.
router.get('/targets', checkPermission('read', 'integrations'), async (req: AuthRequest, res) => {
  try {
    const targets = (await listImportTargets(req.user?.teamId ?? null)).filter((t) => !['source', 'lifecycleStage'].includes(t.id));
    res.json({ targets: [...targets, ...EXTRA_TARGETS], messages: INTEGRATION_MESSAGES });
  } catch (error) {
    fail(res, error);
  }
});

const createSchema = z.object({
  type: z.enum(SOURCE_TYPES),
  name: z.string().trim().max(120).optional(),
  mapping: z.record(z.string()).optional(),
  consentRequired: z.boolean().optional(),
});

// Webhook-style sources (Zapier, Make, TikTok, website, Google Ads, generic).
// Google and Meta sources are created by their own connect flows.
router.post('/', checkPermission('create', 'integrations'), async (req: AuthRequest, res) => {
  try {
    requireManager(req);
    const body = createSchema.parse(req.body);
    if (!WEBHOOK_SOURCE_TYPES.includes(body.type)) throw new HttpError(400, 'This source is connected through its own sign-in flow.');
    const source = await createSource({
      type: body.type,
      name: body.name || SOURCE_LABELS[body.type],
      teamId: req.user?.teamId ?? null,
      mapping: body.mapping ?? null,
      consentRequired: body.consentRequired,
      userId: req.user?.id,
    });
    res.status(201).json({ ...serializeSource(source, lang(req)), hookUrl: hookUrl(source) });
  } catch (error) {
    fail(res, error);
  }
});

router.get('/:id', checkPermission('read', 'integrations'), async (req: AuthRequest, res) => {
  try {
    const source = await getSourceOr404(req.params.id);
    // Import progress for the success screen: leads handled out of the rows
    // that were in the sheet when it was connected.
    const total = Number((source.config as { totalAtConnect?: number } | null)?.totalAtConnect ?? 0);
    const done = total
      ? await prisma.ingestEvent.count({ where: { sourceId: source.id, status: { in: ['PROCESSED', 'SKIPPED', 'FAILED'] } } })
      : 0;
    res.json({
      ...serializeSource(source, lang(req)),
      progress: total ? { total, done: Math.min(done, total) } : null,
      // The URL carries the secret: managers only.
      hookUrl: isManager(req.user?.role) ? hookUrl(source) : null,
    });
  } catch (error) {
    fail(res, error);
  }
});

const patchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  mapping: z.record(z.string()).optional(),
  consentRequired: z.boolean().optional(),
  importExisting: z.boolean().optional(),
  pollIntervalSec: z.number().int().min(60).max(3600).optional(),
});

router.patch('/:id', checkPermission('update', 'integrations'), async (req: AuthRequest, res) => {
  try {
    requireManager(req);
    await getSourceOr404(req.params.id);
    const body = patchSchema.parse(req.body);
    const updated = await prisma.integrationSource.update({
      where: { id: req.params.id },
      data: body,
      include: { account: { select: { label: true } } },
    });
    await prisma.integrationLog.create({ data: { sourceId: updated.id, code: 'SETTINGS_UPDATED', details: { fields: Object.keys(body) } } });
    res.json(serializeSource(updated, lang(req)));
  } catch (error) {
    fail(res, error);
  }
});

// "Sync now" for sheets.
router.post('/:id/sync', checkPermission('update', 'integrations'), async (req: AuthRequest, res) => {
  try {
    const source = await getSourceOr404(req.params.id);
    if (!PUSH_SOURCE_TYPES.includes(source.type)) throw new HttpError(400, 'This source delivers leads by itself.');
    const recorded = await pollSource(source.id);
    const after = await getSourceOr404(source.id);
    res.json({ recorded, source: serializeSource(after, lang(req)) });
  } catch (error) {
    fail(res, error);
  }
});

// The Apps Script for instant delivery from a sheet (managers: it holds the secret).
router.get('/:id/apps-script', checkPermission('update', 'integrations'), async (req: AuthRequest, res) => {
  try {
    requireManager(req);
    const source = await getSourceOr404(req.params.id);
    if (!PUSH_SOURCE_TYPES.includes(source.type)) throw new HttpError(400, 'Only sheets use Apps Script.');
    const url = hookUrl(source);
    if (!url) throw new HttpError(500, 'This source has no push URL.');
    res.json({ script: appsScriptFor(url) });
  } catch (error) {
    fail(res, error);
  }
});

// Turn the status/assignee columns on or off.
router.post('/:id/write-back', checkPermission('update', 'integrations'), async (req: AuthRequest, res) => {
  try {
    requireManager(req);
    const enabled = z.object({ enabled: z.boolean() }).parse(req.body).enabled;
    const source = await getSourceOr404(req.params.id);
    if (!PUSH_SOURCE_TYPES.includes(source.type)) throw new HttpError(400, 'Only sheets can sync back.');
    const config = (source.config ?? {}) as Record<string, any>;
    await prisma.integrationSource.update({
      where: { id: source.id },
      data: { config: { ...config, writeBack: { enabled, lastAt: config.writeBack?.lastAt ?? new Date().toISOString() } } },
    });
    if (enabled) await ensureWriteBackHeaders(source.id).catch(() => undefined);
    res.json({ ok: true });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/:id/disconnect', checkPermission('update', 'integrations'), async (req: AuthRequest, res) => {
  try {
    requireManager(req);
    await disconnectSource(req.params.id, req.user?.id);
    res.json({ ok: true });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/:id/reconnect', checkPermission('update', 'integrations'), async (req: AuthRequest, res) => {
  try {
    requireManager(req);
    await reconnectSource(req.params.id, req.user?.id);
    res.json({ ok: true });
  } catch (error) {
    fail(res, error);
  }
});

router.post('/:id/rotate-secret', checkPermission('update', 'integrations'), async (req: AuthRequest, res) => {
  try {
    requireManager(req);
    const source = await rotateSecret(req.params.id, req.user?.id);
    res.json({ hookUrl: hookUrl(source) });
  } catch (error) {
    fail(res, error);
  }
});

// Activity log: leads received (with readable outcome) and source events, newest first.
router.get('/:id/activity', checkPermission('read', 'integrations'), async (req: AuthRequest, res) => {
  try {
    await getSourceOr404(req.params.id);
    const l = lang(req);
    const take = Math.min(Number(req.query.limit) || 50, 200);
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const [events, logs, counts] = await Promise.all([
      prisma.ingestEvent.findMany({
        where: { sourceId: req.params.id, ...(status ? { status: status as any } : {}) },
        orderBy: { receivedAt: 'desc' },
        take,
        select: {
          id: true,
          externalId: true,
          status: true,
          reasonCode: true,
          reasonDetail: true,
          contactId: true,
          isNewContact: true,
          attempts: true,
          receivedAt: true,
          processedAt: true,
        },
      }),
      prisma.integrationLog.findMany({ where: { sourceId: req.params.id }, orderBy: { createdAt: 'desc' }, take: 30 }),
      prisma.ingestEvent.groupBy({ by: ['status'], where: { sourceId: req.params.id }, _count: { _all: true } }),
    ]);
    const contacts = await prisma.contact.findMany({
      where: { id: { in: events.map((e) => e.contactId).filter((id): id is string => Boolean(id)) } },
      select: { id: true, name: true, phone: true },
    });
    const byId = new Map(contacts.map((c) => [c.id, c]));
    res.json({
      counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])),
      events: events.map((e) => ({
        ...e,
        reason: describeCode(e.reasonCode, l),
        contact: e.contactId ? byId.get(e.contactId) ?? null : null,
      })),
      logs: logs.map((log) => ({ id: log.id, level: log.level, code: log.code, message: describeCode(log.code, l), at: log.createdAt })),
    });
  } catch (error) {
    fail(res, error);
  }
});

// The latest payload, flattened, with the mapping that applies to it: drives the
// "send a test lead → map its fields" step.
router.get('/:id/sample', checkPermission('read', 'integrations'), async (req: AuthRequest, res) => {
  try {
    const source = await getSourceOr404(req.params.id);
    const event = await prisma.ingestEvent.findFirst({
      where: { sourceId: source.id, payload: { not: Prisma.DbNull } },
      orderBy: { receivedAt: 'desc' },
      select: { id: true, payload: true, receivedAt: true },
    });
    if (!event) return res.json({ sample: null });
    const flat = flattenPayload(event.payload);
    const targets = (await listImportTargets(source.teamId)).filter((t) => !['source', 'lifecycleStage'].includes(t.id));
    const mapping = (source.mapping as Record<string, string> | null) ?? autoMap(Object.keys(flat), targets);
    res.json({ sample: { eventId: event.id, receivedAt: event.receivedAt, fields: flat, mapping, preview: applyMapping(flat, mapping) } });
  } catch (error) {
    fail(res, error);
  }
});

// Try a skipped/failed lead again (e.g. after fixing the mapping).
router.post('/:id/events/:eventId/retry', checkPermission('update', 'integrations'), async (req: AuthRequest, res) => {
  try {
    const event = await prisma.ingestEvent.findFirst({ where: { id: req.params.eventId, sourceId: req.params.id } });
    if (!event) throw new HttpError(404, 'Lead not found');
    if (event.status === 'PROCESSED') return res.json({ ok: true, status: event.status });
    await prisma.ingestEvent.update({
      where: { id: event.id },
      data: { status: 'PENDING', attempts: 0, lockedAt: null, reasonCode: null, reasonDetail: null },
    });
    await processIngestEvent(event.id);
    const after = await prisma.ingestEvent.findUnique({ where: { id: event.id }, select: { status: true, reasonCode: true } });
    res.json({ ok: true, status: after?.status, reason: describeCode(after?.reasonCode, lang(req)) });
  } catch (error) {
    fail(res, error);
  }
});

export default router;
