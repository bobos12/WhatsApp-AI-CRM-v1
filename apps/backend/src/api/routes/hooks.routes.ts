import { Router, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { prismaUnscoped } from '../../lib/prisma';
import { runWithTenant } from '../../lib/tenant-context';
import { logger } from '../../lib/logger';
import { recordLead } from '../../integrations/ingest.service';
import { logSource, PUSH_SOURCE_TYPES, secretMatches, WEBHOOK_SOURCE_TYPES } from '../../integrations/sources.service';
import { pollSoon } from '../../integrations/google/sheets.service';

/**
 * Public lead intake: POST /api/hooks/:publicKey/:secret
 *
 * One URL per source, unguessable (publicKey) and authenticated (secret,
 * compared in constant time). Accepts JSON or form data, a single lead or an
 * array. Answers 202 as soon as the lead is stored; processing is queued.
 *
 * No session and no tenant in the request: the tenant comes from the source row.
 */
const router = Router();

// Per source: a busy Zapier zap can burst, but nothing legitimate sends more
// than this. Keyed by publicKey so one noisy source never throttles another.
const perSource = rateLimit({
  windowMs: 60 * 1000,
  max: 240,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `hook:${req.params.publicKey}`,
  message: { ok: false, error: 'Too many requests' },
});

const perIp = rateLimit({
  windowMs: 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Too many requests' },
});

/** Pull a stable id from the payload when the sender provides one. */
function externalIdOf(lead: Record<string, unknown>): string | null {
  for (const key of ['leadgen_id', 'lead_id', 'id', 'external_id', 'submission_id', 'response_id']) {
    const value = lead[key];
    if (typeof value === 'string' || typeof value === 'number') return String(value);
  }
  return null;
}

async function handle(req: Request, res: Response) {
  const { publicKey, secret } = req.params;
  const source = await prismaUnscoped.integrationSource.findUnique({ where: { publicKey } });
  const isPush = Boolean(source && PUSH_SOURCE_TYPES.includes(source.type));
  if (!source || !source.tenantId || (!WEBHOOK_SOURCE_TYPES.includes(source.type) && !isPush)) {
    return res.status(404).json({ ok: false, error: 'Unknown endpoint' });
  }

  const presented = secret || (req.headers['x-neon-secret'] as string | undefined);
  if (!secretMatches(source, presented)) {
    await runWithTenant(source.tenantId, () =>
      logSource(source.id, 'BAD_SECRET', 'WARN', { ip: req.ip }).catch(() => undefined),
    );
    return res.status(401).json({ ok: false, error: 'Invalid secret' });
  }
  if (!source.isActive || source.status === 'DISCONNECTED') {
    return res.status(410).json({ ok: false, error: 'This source is disconnected' });
  }

  // Apps Script push: the body is only a nudge; the rows are read from the sheet.
  if (isPush) {
    const tenantId = source.tenantId;
    void runWithTenant(tenantId, () => pollSoon(source.id)).catch(() => undefined);
    return res.status(202).json({ ok: true });
  }

  const body = req.body;
  const leads: unknown[] = Array.isArray(body) ? body : Array.isArray(body?.leads) ? body.leads : [body];
  if (!leads.length || leads.every((l) => !l || typeof l !== 'object' || !Object.keys(l as object).length)) {
    return res.status(400).json({ ok: false, error: 'Empty payload' });
  }
  if (leads.length > 500) return res.status(413).json({ ok: false, error: 'At most 500 leads per request' });

  const results = await runWithTenant(source.tenantId, async () => {
    const out = [];
    for (const lead of leads) {
      if (!lead || typeof lead !== 'object') continue;
      out.push(await recordLead({ source, payload: lead, externalId: externalIdOf(lead as Record<string, unknown>) }));
    }
    return out;
  });

  res.status(202).json({
    ok: true,
    received: results.length,
    duplicates: results.filter((r) => r.duplicate).length,
  });
}

router.post('/:publicKey/:secret?', perIp, perSource, (req, res) => {
  handle(req, res).catch((error) => {
    logger.warn('hooks.failed', { error: error instanceof Error ? error.message : String(error) });
    res.status(500).json({ ok: false, error: 'Could not store the lead. Please retry.' });
  });
});

// Lets Zapier/Make "test" the URL with a GET without creating a lead.
router.get('/:publicKey/:secret?', perIp, async (req, res) => {
  const source = await prismaUnscoped.integrationSource.findUnique({ where: { publicKey: req.params.publicKey } });
  if (!source || !secretMatches(source, req.params.secret)) return res.status(404).json({ ok: false });
  res.json({ ok: true, source: source.name });
});

export default router;
