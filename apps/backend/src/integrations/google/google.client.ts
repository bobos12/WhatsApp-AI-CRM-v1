import jwt from 'jsonwebtoken';
import type { IntegrationAccount } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { encryptSecret, tryDecryptSecret } from '../../lib/crypto';
import { HttpError } from '../../auth/authorize';
import { publicApiBase } from '../sources.service';
import type { IntegrationCode } from '../errors';

/**
 * Google sign-in and the two APIs we call (Sheets values, Drive file metadata),
 * over plain fetch: no SDK dependency.
 *
 * Scope is `drive.file` only: we can open exactly the files the person picks in
 * the Google Picker, and nothing else in their Drive. It is enough to read and
 * write those sheets through the Sheets API.
 */

export const GOOGLE_SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/drive.file'];

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
const SHEETS_URL = 'https://sheets.googleapis.com/v4/spreadsheets';

/** Overridable in tests. */
export const http = { fetch: (input: string, init?: RequestInit) => fetch(input, init) };

export function googleConfig() {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  return {
    clientId,
    clientSecret,
    apiKey: (process.env.GOOGLE_PICKER_API_KEY || process.env.GOOGLE_API_KEY)?.trim() || null,
    /** The Cloud project number; the Picker needs it as appId for drive.file to apply. */
    appId: process.env.GOOGLE_PROJECT_NUMBER?.trim() || null,
    configured: Boolean(clientId && clientSecret),
  };
}

export function redirectUri() {
  return `${publicApiBase()}/api/integrations/google/callback`;
}

/** Problems Google reports, translated to our codes. */
export class GoogleError extends Error {
  constructor(public code: IntegrationCode, public status: number, message: string) {
    super(message);
  }
}

function classify(status: number, body: string): IntegrationCode {
  if (status === 401 || /invalid_grant|invalid_token|Token has been expired or revoked/i.test(body)) return 'TOKEN_EXPIRED';
  if (status === 403 && /rateLimit|quota/i.test(body)) return 'RATE_LIMITED';
  if (status === 429) return 'RATE_LIMITED';
  if (status === 403) return 'FILE_NOT_SHARED';
  if (status === 404) return 'FILE_NOT_FOUND';
  if (status === 400 && /Unable to parse range/i.test(body)) return 'FILE_NOT_FOUND';
  return 'PROVIDER_ERROR';
}

async function call<T>(url: string, init: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await http.fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  } catch (error) {
    throw new GoogleError('PROVIDER_ERROR', 0, error instanceof Error ? error.message : String(error));
  }
  const text = await res.text();
  if (!res.ok) throw new GoogleError(classify(res.status, text), res.status, text.slice(0, 300));
  return (text ? JSON.parse(text) : {}) as T;
}

// ── OAuth ─────────────────────────────────────────────────────────────────────

interface OAuthState {
  t: string; // tenantId
  u: string; // userId
  r?: string; // where to send the person back to
}

export function buildAuthUrl(state: OAuthState, loginHint?: string | null) {
  const cfg = googleConfig();
  if (!cfg.configured) throw new HttpError(503, 'Google sign-in is not set up on this server yet.', 'GOOGLE_NOT_CONFIGURED');
  const signed = jwt.sign(state, process.env.JWT_SECRET as string, { expiresIn: '15m', audience: 'google-oauth' });
  const params = new URLSearchParams({
    client_id: cfg.clientId!,
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: GOOGLE_SCOPES.join(' '),
    access_type: 'offline',
    // Always ask, so Google always returns a refresh token (it only does on consent).
    prompt: 'consent',
    include_granted_scopes: 'true',
    state: signed,
    ...(loginHint ? { login_hint: loginHint } : {}),
  });
  return `${AUTH_URL}?${params.toString()}`;
}

export function readState(state: string): OAuthState {
  return jwt.verify(state, process.env.JWT_SECRET as string, { audience: 'google-oauth' }) as OAuthState;
}

interface TokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
}

export async function exchangeCode(code: string) {
  const cfg = googleConfig();
  const tokens = await call<TokenResponse>(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: cfg.clientId!,
      client_secret: cfg.clientSecret!,
      redirect_uri: redirectUri(),
      grant_type: 'authorization_code',
    }).toString(),
  });
  const profile = await call<{ sub: string; email?: string }>(USERINFO_URL, {
    headers: { authorization: `Bearer ${tokens.access_token}` },
  });
  return { tokens, profile };
}

/** Save (or refresh) the tenant's Google account after sign-in. */
export async function saveAccount(params: {
  tokens: TokenResponse;
  profile: { sub: string; email?: string };
  userId: string;
}) {
  const { tokens, profile } = params;
  const existing = await prisma.integrationAccount.findFirst({ where: { provider: 'GOOGLE', externalId: profile.sub } });
  const data = {
    label: profile.email || 'Google',
    accessTokenEnc: encryptSecret(tokens.access_token),
    // Google omits the refresh token on re-consent sometimes: keep the old one.
    ...(tokens.refresh_token ? { refreshTokenEnc: encryptSecret(tokens.refresh_token) } : {}),
    tokenExpiresAt: new Date(Date.now() + (tokens.expires_in - 60) * 1000),
    scopes: (tokens.scope || GOOGLE_SCOPES.join(' ')).split(' '),
    status: 'CONNECTED' as const,
    lastErrorCode: null,
    lastErrorAt: null,
    connectedById: params.userId,
  };
  const account = existing
    ? await prisma.integrationAccount.update({ where: { id: existing.id }, data })
    : await prisma.integrationAccount.create({ data: { provider: 'GOOGLE', externalId: profile.sub, ...data } });
  // Sources that were waiting on a reconnect can run again.
  await prisma.integrationSource.updateMany({
    where: { accountId: account.id, status: 'NEEDS_ATTENTION', lastErrorCode: 'TOKEN_EXPIRED' },
    data: { status: 'CONNECTED', lastErrorCode: null, lastErrorAt: null },
  });
  return account;
}

/** Mark the account (and its sources) as needing a reconnect. */
export async function flagAccount(accountId: string, code: IntegrationCode) {
  await prisma.integrationAccount.update({
    where: { id: accountId },
    data: { status: 'NEEDS_ATTENTION', lastErrorCode: code, lastErrorAt: new Date() },
  });
  await prisma.integrationSource.updateMany({
    where: { accountId, status: 'CONNECTED' },
    data: { status: 'NEEDS_ATTENTION', lastErrorCode: code, lastErrorAt: new Date() },
  });
}

/** A valid access token, refreshed when it is about to expire. */
export async function accessToken(account: IntegrationAccount): Promise<string> {
  const current = tryDecryptSecret(account.accessTokenEnc);
  if (current && account.tokenExpiresAt && account.tokenExpiresAt.getTime() > Date.now() + 30_000) return current;

  const refresh = tryDecryptSecret(account.refreshTokenEnc);
  if (!refresh) {
    await flagAccount(account.id, 'TOKEN_EXPIRED');
    throw new GoogleError('TOKEN_EXPIRED', 401, 'No refresh token');
  }
  const cfg = googleConfig();
  try {
    const tokens = await call<TokenResponse>(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: cfg.clientId!,
        client_secret: cfg.clientSecret!,
        refresh_token: refresh,
        grant_type: 'refresh_token',
      }).toString(),
    });
    await prisma.integrationAccount.update({
      where: { id: account.id },
      data: {
        accessTokenEnc: encryptSecret(tokens.access_token),
        tokenExpiresAt: new Date(Date.now() + (tokens.expires_in - 60) * 1000),
        ...(account.status === 'NEEDS_ATTENTION' ? { status: 'CONNECTED', lastErrorCode: null, lastErrorAt: null } : {}),
      },
    });
    return tokens.access_token;
  } catch (error) {
    if (error instanceof GoogleError && (error.code === 'TOKEN_EXPIRED' || error.status === 400)) {
      await flagAccount(account.id, 'TOKEN_EXPIRED');
      throw new GoogleError('TOKEN_EXPIRED', 401, error.message);
    }
    throw error;
  }
}

export async function revoke(account: IntegrationAccount) {
  const token = tryDecryptSecret(account.refreshTokenEnc) || tryDecryptSecret(account.accessTokenEnc);
  if (!token) return;
  await http
    .fetch(`${REVOKE_URL}?token=${encodeURIComponent(token)}`, { method: 'POST', signal: AbortSignal.timeout(10_000) })
    .catch(() => undefined);
}

// ── Sheets ────────────────────────────────────────────────────────────────────

export interface SpreadsheetInfo {
  spreadsheetId: string;
  title: string;
  sheets: Array<{ sheetId: number; title: string; rowCount: number }>;
}

export async function getSpreadsheet(token: string, spreadsheetId: string): Promise<SpreadsheetInfo> {
  const data = await call<any>(
    `${SHEETS_URL}/${encodeURIComponent(spreadsheetId)}?fields=spreadsheetId,properties.title,sheets.properties(sheetId,title,gridProperties.rowCount)`,
    { headers: { authorization: `Bearer ${token}` } },
  );
  return {
    spreadsheetId: data.spreadsheetId,
    title: data.properties?.title ?? '',
    sheets: (data.sheets ?? []).map((s: any) => ({
      sheetId: s.properties.sheetId,
      title: s.properties.title,
      rowCount: s.properties.gridProperties?.rowCount ?? 0,
    })),
  };
}

/** A1 range for a sheet whose name may contain spaces, quotes or Arabic. */
export function a1(sheetName: string, range: string) {
  return `'${sheetName.replace(/'/g, "''")}'!${range}`;
}

export async function readValues(token: string, spreadsheetId: string, range: string): Promise<string[][]> {
  const data = await call<{ values?: unknown[][] }>(
    `${SHEETS_URL}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueRenderOption=FORMATTED_VALUE&majorDimension=ROWS`,
    { headers: { authorization: `Bearer ${token}` } },
  );
  return (data.values ?? []).map((row) => row.map((cell) => (cell == null ? '' : String(cell))));
}

export async function batchUpdateValues(
  token: string,
  spreadsheetId: string,
  data: Array<{ range: string; values: string[][] }>,
) {
  if (!data.length) return;
  await call(`${SHEETS_URL}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ valueInputOption: 'RAW', data }),
  });
}

/** Add one row after the last row of a table that starts at `range`. */
export async function appendValues(token: string, spreadsheetId: string, range: string, values: string[][]) {
  const query = 'valueInputOption=RAW&insertDataOption=INSERT_ROWS';
  await call(`${SHEETS_URL}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}:append?${query}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ values }),
  });
}

/** Column number (1-based) → letters: 1 → A, 27 → AA. */
export function columnLetter(n: number): string {
  let s = '';
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
