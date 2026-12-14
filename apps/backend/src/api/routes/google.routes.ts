import { Router, type Response } from 'express';
import { z } from 'zod';
import { checkPermission, type AuthRequest } from '../../auth/auth.middleware';
import { HttpError, isManager } from '../../auth/authorize';
import { prisma } from '../../lib/prisma';
import { runWithContext } from '../../lib/tenant-context';
import { logger } from '../../lib/logger';
import { loadEnv } from '../../lib/env';
import { describeCode } from '../../integrations/errors';
import { serializeSource } from '../../integrations/sources.service';
import {
  GoogleError,
  accessToken,
  buildAuthUrl,
  exchangeCode,
  googleConfig,
  readState,
  revoke,
  saveAccount,
} from '../../integrations/google/google.client';
import { connectSheet, listTabs, previewSheet } from '../../integrations/google/sheets.service';
import { createSourceAutomation } from '../../integrations/automations/automations.service';

/**
 * Google account + Sheets connect flow, mounted at /api/integrations/google.
 * The OAuth callback is the only route without a session: Google redirects the
 * browser there, and the signed `state` says which tenant and user started it.
 */
const router = Router();

function fail(res: Response, error: unknown) {
  if (error instanceof HttpError) return res.status(error.status).json({ error: error.message, code: error.code });
  if (error instanceof z.ZodError) return res.status(400).json({ error: error.issues[0]?.message ?? 'Invalid input' });
  return res.status(500).json({ error: error instanceof Error ? error.message : 'Unknown error' });
}

function requireManager(req: AuthRequest) {
  if (!isManager(req.user?.role)) throw new HttpError(403, 'Only a manager can change integrations.');
}

function lang(req: AuthRequest): 'ar' | 'en' {
  return String(req.query.lang ?? req.headers['accept-language'] ?? 'ar').startsWith('en') ? 'en' : 'ar';
}

async function currentAccount() {
  return prisma.integrationAccount.findFirst({
    where: { provider: 'GOOGLE', status: { not: 'DISCONNECTED' } },
    orderBy: { updatedAt: 'desc' },
  });
}

// Is Google set up on the server, and which account is connected?
router.get('/status', checkPermission('read', 'integrations'), async (req: AuthRequest, res) => {
  try {
    const cfg = googleConfig();
    const account = await currentAccount();
    res.json({
      configured: cfg.configured,
      pickerReady: Boolean(cfg.apiKey && cfg.appId),
      account: account
        ? {
            id: account.id,
            email: account.label,
            status: account.status,
            lastError: account.lastErrorCode ? { code: account.lastErrorCode, message: describeCode(account.lastErrorCode, lang(req)) } : null,
          }
        : null,
    });
  } catch (error) {
    fail(res, error);
  }
});

// Start sign-in. The frontend navigates to the returned URL.
router.get('/connect', checkPermission('update', 'integrations'), async (req: AuthRequest, res) => {
  try {
    requireManager(req);
    const returnTo = typeof req.query.returnTo === 'string' && req.query.returnTo.startsWith('/') ? req.query.returnTo : '/integrations';
    const account = await currentAccount();
    res.json({ url: buildAuthUrl({ t: req.user!.tenantId!, u: req.user!.id, r: returnTo }, account?.label) });
  } catch (error) {
    fail(res, error);
  }
});

router.get('/callback', async (req, res) => {
  const frontend = loadEnv().frontendUrl.replace(/\/$/, '');
  let returnTo = '/integrations';
  const back = (params: Record<string, string>) => {
    const url = new URL(frontend + returnTo);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    res.redirect(url.toString());
  };
  try {
    const state = readState(String(req.query.state ?? ''));
    returnTo = state.r && state.r.startsWith('/') ? state.r : returnTo;
    if (req.query.error) return back({ google: 'cancelled' });
    const code = String(req.query.code ?? '');
    if (!code) return back({ google: 'error' });
    const { tokens, profile } = await exchangeCode(code);
    if (!tokens.scope?.includes('drive.file')) return back({ google: 'missing_scope' });
    await runWithContext({ tenantId: state.t, userId: state.u }, async () => {
      const account = await saveAccount({ tokens, profile, userId: state.u });
      await prisma.auditLog.create({
        data: { userId: state.u, action: 'integration.google_connect', resource: `integration_account:${account.id}`, details: { email: account.label } },
      });
    });
    back({ google: 'connected' });
  } catch (error) {
    logger.warn('google.callback_failed', { error: error instanceof Error ? error.message : String(error) });
    back({ google: 'error' });
  }
});

// "Check connection": refresh the token now and report.
router.post('/check', checkPermission('read', 'integrations'), async (req: AuthRequest, res) => {
  try {
    const account = await currentAccount();
    if (!account) return res.json({ ok: false, code: 'GOOGLE_NOT_CONNECTED' });
    try {
      await accessToken({ ...account, tokenExpiresAt: new Date(0) });
      res.json({ ok: true });
    } catch (error) {
      const code = error instanceof GoogleError ? error.code : 'PROVIDER_ERROR';
      res.json({ ok: false, code, message: describeCode(code, lang(req)) });
    }
  } catch (error) {
    fail(res, error);
  }
});

router.post('/disconnect', checkPermission('update', 'integrations'), async (req: AuthRequest, res) => {
  try {
    requireManager(req);
    const account = await currentAccount();
    if (!account) return res.json({ ok: true });
    await revoke(account);
    await prisma.integrationAccount.update({
      where: { id: account.id },
      data: { status: 'DISCONNECTED', accessTokenEnc: null, refreshTokenEnc: null, tokenExpiresAt: null },
    });
    await prisma.integrationSource.updateMany({
      where: { accountId: account.id, status: { not: 'DISCONNECTED' } },
      data: { status: 'NEEDS_ATTENTION', lastErrorCode: 'TOKEN_EXPIRED', lastErrorAt: new Date() },
    });
    await prisma.auditLog.create({
      data: { userId: req.user?.id ?? null, action: 'integration.google_disconnect', resource: `integration_account:${account.id}`, details: { email: account.label } },
    });
    res.json({ ok: true });
  } catch (error) {
    fail(res, error);
  }
});

// What the Google Picker needs in the browser. The token is short-lived and
// limited to drive.file, which is how Google designed the Picker to work.
router.get('/picker', checkPermission('update', 'integrations'), async (req: AuthRequest, res) => {
  try {
    requireManager(req);
    const cfg = googleConfig();
    const account = await currentAccount();
    if (!account) throw new HttpError(409, 'Connect a Google account first.', 'GOOGLE_NOT_CONNECTED');
    res.json({ accessToken: await accessToken(account), apiKey: cfg.apiKey, appId: cfg.appId });
  } catch (error) {
    if (error instanceof GoogleError) return res.status(409).json({ error: error.code, code: error.code });
    fail(res, error);
  }
});

router.get('/spreadsheets/:id', checkPermission('read', 'integrations'), async (req: AuthRequest, res) => {
  try {
    res.json(await listTabs(req.params.id));
  } catch (error) {
    fail(res, error);
  }
});

router.get('/spreadsheets/:id/preview', checkPermission('read', 'integrations'), async (req: AuthRequest, res) => {
  try {
    const sheet = z.string().min(1).parse(req.query.sheet);
    res.json(await previewSheet(req.params.id, sheet, req.user?.teamId ?? null));
  } catch (error) {
    fail(res, error);
  }
});

const connectSchema = z.object({
  type: z.enum(['GOOGLE_SHEETS', 'GOOGLE_FORMS']).default('GOOGLE_SHEETS'),
  spreadsheetId: z.string().min(10).max(200),
  sheetName: z.string().min(1).max(200),
  mapping: z.record(z.string()),
  importExisting: z.boolean().default(false),
  consentRequired: z.boolean().optional(),
  writeBack: z.boolean().optional(),
  pollIntervalSec: z.number().int().min(60).max(3600).optional(),
  /** "What happens to a new lead?" — turned into automations by the engine. */
  onNewLead: z
    .object({
      welcomeTemplateId: z.string().nullable().optional(),
      welcomeVariables: z.record(z.string().max(300)).optional(),
      handToAi: z.boolean().optional(),
      autoAssign: z.boolean().optional(),
    })
    .optional(),
});

router.post('/sheets', checkPermission('create', 'integrations'), async (req: AuthRequest, res) => {
  try {
    requireManager(req);
    const body = connectSchema.parse(req.body);
    const source = await connectSheet({ ...body, teamId: req.user?.teamId ?? null, userId: req.user!.id });
    // The panel's "what happens to a new lead" choices become an editable automation.
    if (body.onNewLead) {
      await createSourceAutomation(source, body.onNewLead, { id: req.user?.id, teamId: req.user?.teamId }, lang(req)).catch((error) =>
        logger.warn('sheets.automation_create_failed', { sourceId: source.id, error: error instanceof Error ? error.message : String(error) }),
      );
    }
    const full = await prisma.integrationSource.findUnique({ where: { id: source.id }, include: { account: { select: { label: true } } } });
    res.status(201).json(serializeSource(full!, lang(req)));
  } catch (error) {
    fail(res, error);
  }
});

export default router;
