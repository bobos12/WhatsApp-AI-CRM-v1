import crypto from 'node:crypto';
import type { IntegrationSource, LeadSourceType, LeadStatus } from '@prisma/client';
import { prisma, prismaUnscoped } from '../../lib/prisma';
import { runWithTenant } from '../../lib/tenant-context';
import { logger } from '../../lib/logger';
import { HttpError } from '../../auth/authorize';
import { listImportTargets } from '../../contacts/import.service';
import { emitDataChanged } from '../../realtime/socket';
import { autoMap } from '../mapping';
import { readLeadPhone, recordLead } from '../ingest.service';
import { createSource, flagSource, logSource } from '../sources.service';
import {
  GoogleError,
  a1,
  accessToken,
  appendValues,
  batchUpdateValues,
  columnLetter,
  flagAccount,
  getSpreadsheet,
  readValues,
} from './google.client';

/**
 * Google Sheets (and Google Forms, through the form's response sheet).
 *
 * Reading model: rows are read from just after the last processed row (the
 * cursor). Each row's id is a hash of its content, so if rows above the cursor
 * were deleted or inserted (the cursor row no longer matches its fingerprint),
 * one full read re-syncs without importing anything twice.
 */

const LAST_COLUMN = 'ZZ';

/** Sheets are read at least this often, whatever older sources were saved with. */
export const SHEET_POLL_SEC = 20;
/** A new row must read the same for this long before it counts: half-typed or
 *  quickly deleted rows never become leads. */
const SETTLE_MS = 15_000;
/** Rows seen but not yet settled, per source: row number → content hash + first seen. */
const settling = new Map<string, Map<number, { hash: string; at: number; name: string }>>();

/** For the automation card: rows waiting to settle, and when they will be taken. */
export function pendingRows(sourceId: string) {
  return [...(settling.get(sourceId)?.entries() ?? [])].map(([row, p]) => ({ row, name: p.name, readyAt: new Date(p.at + SETTLE_MS).toISOString() }));
}
export const WRITE_BACK_HEADERS = { status: 'حالة Neon', assignee: 'المسؤول في Neon' };

export interface SheetConfig {
  spreadsheetId: string;
  spreadsheetTitle: string;
  sheetName: string;
  /** 1-based row holding the headers. */
  headerRow: number;
  headers: string[];
  /** Data rows present when connected (drives the import progress bar). */
  totalAtConnect: number;
  /** Rows up to this one existed at connect: imported without "new lead" automations. */
  backfillUntilRow?: number;
  /** Fingerprint of the row at the cursor, to notice rows moving. */
  cursorHash?: string | null;
  writeBack?: { enabled: boolean; lastAt?: string | null };
  /** Choices from the connect panel; the automations engine acts on them. */
  onNewLead?: { welcomeTemplateId?: string | null; autoAssign?: boolean };
}

/**
 * Fingerprint of a row's lead data only. Neon's own status/assignee columns are
 * left out: writing them back must not make a row look new or moved.
 */
function rowHash(headers: string[], row: string[]) {
  const payload = rowToPayload(headers, row);
  const stable = Object.keys(payload).sort().map((k) => [k, payload[k]]);
  return crypto.createHash('sha256').update(JSON.stringify(stable)).digest('hex').slice(0, 24);
}

function isEmpty(row: string[] | undefined) {
  return !row || row.every((c) => !c || !c.trim());
}

/** The first non-empty row within the first 10 is the header row. */
function findHeaderRow(rows: string[][]): number {
  const index = rows.findIndex((row) => !isEmpty(row));
  return index < 0 ? 1 : index + 1;
}

function rowToPayload(headers: string[], row: string[]): Record<string, string> {
  const payload: Record<string, string> = {};
  headers.forEach((header, i) => {
    const key = header.trim();
    if (!key || key === WRITE_BACK_HEADERS.status || key === WRITE_BACK_HEADERS.assignee) return;
    const value = (row[i] ?? '').trim();
    if (value) payload[key] = value;
  });
  return payload;
}

async function tokenFor(source: Pick<IntegrationSource, 'accountId' | 'id'>) {
  if (!source.accountId) throw new GoogleError('TOKEN_EXPIRED', 401, 'Source has no Google account');
  const account = await prisma.integrationAccount.findUnique({ where: { id: source.accountId } });
  if (!account || account.status === 'DISCONNECTED') throw new GoogleError('TOKEN_EXPIRED', 401, 'Google account disconnected');
  return { account, token: await accessToken(account) };
}

async function googleAccount() {
  const account = await prisma.integrationAccount.findFirst({
    where: { provider: 'GOOGLE', status: { not: 'DISCONNECTED' } },
    orderBy: { updatedAt: 'desc' },
  });
  if (!account) throw new HttpError(409, 'Connect a Google account first.', 'GOOGLE_NOT_CONNECTED');
  return account;
}

function toHttp(error: unknown): never {
  if (error instanceof GoogleError) {
    // Never 401/403: the frontend reads those as "your Neon session expired".
    const status = error.code === 'FILE_NOT_FOUND' ? 404 : error.code === 'PROVIDER_ERROR' || error.code === 'RATE_LIMITED' ? 502 : 409;
    throw new HttpError(status, error.code, error.code);
  }
  throw error;
}

// ── Connect flow ──────────────────────────────────────────────────────────────

export async function listTabs(spreadsheetId: string) {
  const account = await googleAccount();
  try {
    return await getSpreadsheet(await accessToken(account), spreadsheetId);
  } catch (error) {
    toHttp(error);
  }
}

/** Headers, first rows, a suggested mapping and the row count: step 3 of the panel. */
export async function previewSheet(spreadsheetId: string, sheetName: string, teamId: string | null) {
  const account = await googleAccount();
  try {
    const token = await accessToken(account);
    const rows = await readValues(token, spreadsheetId, a1(sheetName, `A1:${LAST_COLUMN}`));
    const headerRow = findHeaderRow(rows.slice(0, 10));
    const headers = (rows[headerRow - 1] ?? []).map((h) => h.trim());
    const dataRows = rows.slice(headerRow).filter((row) => !isEmpty(row));
    const targets = (await listImportTargets(teamId)).filter((t) => !['source', 'lifecycleStage'].includes(t.id));
    const mapping = autoMap(headers.filter(Boolean), targets);
    return {
      headerRow,
      headers,
      sample: dataRows.slice(0, 3).map((row) => rowToPayload(headers, row)),
      rowCount: dataRows.length,
      lastRow: rows.length,
      mapping,
      hasPhone: Object.values(mapping).includes('phone'),
    };
  } catch (error) {
    toHttp(error);
  }
}

export async function connectSheet(params: {
  type: Extract<LeadSourceType, 'GOOGLE_SHEETS' | 'GOOGLE_FORMS'>;
  spreadsheetId: string;
  sheetName: string;
  mapping: Record<string, string>;
  importExisting: boolean;
  consentRequired?: boolean;
  writeBack?: boolean;
  pollIntervalSec?: number;
  onNewLead?: { welcomeTemplateId?: string | null; autoAssign?: boolean };
  teamId: string | null;
  userId: string;
}) {
  if (!Object.values(params.mapping).includes('phone')) {
    throw new HttpError(400, 'Choose which column holds the phone number.', 'PHONE_COLUMN_REQUIRED');
  }
  const account = await googleAccount();
  let info: Awaited<ReturnType<typeof getSpreadsheet>>;
  let rows: string[][];
  try {
    const token = await accessToken(account);
    info = await getSpreadsheet(token, params.spreadsheetId);
    if (!info.sheets.some((s) => s.title === params.sheetName)) throw new GoogleError('FILE_NOT_FOUND', 404, 'Sheet tab not found');
    rows = await readValues(token, params.spreadsheetId, a1(params.sheetName, `A1:${LAST_COLUMN}`));
  } catch (error) {
    toHttp(error);
  }

  const headerRow = findHeaderRow(rows.slice(0, 10));
  const headers = (rows[headerRow - 1] ?? []).map((h) => h.trim());
  const lastRow = rows.length;
  const total = rows.slice(headerRow).filter((row) => !isEmpty(row)).length;
  const cursor = params.importExisting ? headerRow : Math.max(lastRow, headerRow);

  const config: SheetConfig = {
    spreadsheetId: params.spreadsheetId,
    spreadsheetTitle: info.title,
    sheetName: params.sheetName,
    headerRow,
    headers,
    totalAtConnect: params.importExisting ? total : 0,
    backfillUntilRow: params.importExisting ? lastRow : 0,
    cursorHash: cursor > headerRow ? rowHash(headers, rows[cursor - 1] ?? []) : null,
    writeBack: { enabled: Boolean(params.writeBack), lastAt: new Date().toISOString() },
    onNewLead: params.onNewLead ?? {},
  };

  const source = await createSource({
    type: params.type,
    name: info.title,
    teamId: params.teamId,
    accountId: account.id,
    config: config as unknown as Record<string, unknown>,
    mapping: params.mapping,
    importExisting: params.importExisting,
    consentRequired: params.consentRequired,
    pollIntervalSec: params.pollIntervalSec ?? 300,
    userId: params.userId,
  });
  await prisma.integrationSource.update({ where: { id: source.id }, data: { cursor: String(cursor) } });

  if (params.writeBack) await ensureWriteBackHeaders(source.id).catch((error) => logger.warn('sheets.writeback_headers_failed', { error: String(error) }));
  // Start importing now rather than at the next tick.
  void pollSource(source.id).catch(() => undefined);
  return source;
}

// ── Polling ───────────────────────────────────────────────────────────────────

const running = new Set<string>();

async function handlePollError(source: IntegrationSource, error: unknown) {
  if (!(error instanceof GoogleError)) {
    logger.warn('sheets.poll_failed', { sourceId: source.id, error: error instanceof Error ? error.message : String(error) });
    return;
  }
  if (error.code === 'TOKEN_EXPIRED') {
    if (source.accountId) await flagAccount(source.accountId, 'TOKEN_EXPIRED');
  } else if (error.code === 'FILE_NOT_SHARED' || error.code === 'FILE_NOT_FOUND') {
    if (source.lastErrorCode !== error.code) await flagSource(source.id, error.code);
  } else {
    // Transient (rate limit, Google hiccup): note it, keep going next tick.
    await logSource(source.id, error.code, 'WARN', { status: error.status });
  }
  emitDataChanged('integrations', source.id);
}

/**
 * Read new rows and hand them to ingestion. Returns how many leads were recorded.
 * Must run inside the source's tenant scope.
 */
export async function pollSource(sourceId: string): Promise<number> {
  if (running.has(sourceId)) return 0;
  running.add(sourceId);
  const source = await prisma.integrationSource.findUnique({ where: { id: sourceId } });
  try {
    if (!source || !source.isActive || source.status === 'DISCONNECTED') return 0;
    if (source.status === 'NEEDS_ATTENTION' && source.lastErrorCode === 'TOKEN_EXPIRED') return 0;
    const config = source.config as unknown as SheetConfig;
    const { token } = await tokenFor(source);

    let cursor = Math.max(Number(source.cursor) || config.headerRow, config.headerRow);
    const [headerRows, tail] = await Promise.all([
      readValues(token, config.spreadsheetId, a1(config.sheetName, `A${config.headerRow}:${LAST_COLUMN}${config.headerRow}`)),
      readValues(token, config.spreadsheetId, a1(config.sheetName, `A${cursor}:${LAST_COLUMN}`)),
    ]);
    const headers = (headerRows[0] ?? []).map((h) => h.trim());

    // The phone column must still be there; anything else missing is only a warning.
    const mapping = (source.mapping ?? {}) as Record<string, string>;
    const phoneHeader = Object.keys(mapping).find((k) => mapping[k] === 'phone');
    if (phoneHeader && !headers.includes(phoneHeader)) {
      if (source.lastErrorCode !== 'HEADERS_CHANGED') await flagSource(source.id, 'HEADERS_CHANGED', { missing: phoneHeader });
      return 0;
    }

    const previousCursor = cursor;
    let rows: Array<{ n: number; row: string[] }>;
    const cursorRow = cursor > config.headerRow ? tail[0] : undefined;
    const moved = cursor > config.headerRow && config.cursorHash && rowHash(headers, cursorRow ?? []) !== config.cursorHash;

    if (moved) {
      // Rows above the cursor changed: read everything; content ids keep it idempotent.
      const all = await readValues(token, config.spreadsheetId, a1(config.sheetName, `A${config.headerRow + 1}:${LAST_COLUMN}`));
      rows = all.map((row, i) => ({ n: config.headerRow + 1 + i, row }));
      cursor = config.headerRow;
      await logSource(source.id, 'SETTINGS_UPDATED', 'INFO', { resync: true });
    } else {
      // tail[0] is the cursor row itself (or the header row): new rows follow it.
      rows = tail.slice(1).map((row, i) => ({ n: cursor + 1 + i, row }));
    }

    const phoneIndex = phoneHeader ? headers.indexOf(phoneHeader) : -1;
    const hasPhone = (row: string[]) => phoneIndex < 0 || Boolean((row[phoneIndex] ?? '').trim());

    // A row someone is still typing (no phone yet) at the very end is left for
    // the next read instead of being skipped forever.
    let last = rows.length - 1;
    while (last >= 0 && (isEmpty(rows[last].row) || !hasPhone(rows[last].row))) last--;
    const ready = rows.slice(0, last + 1);

    let recorded = 0;
    let lastRead: { n: number; row: string[] } | null = null;
    const pending = new Map<number, { hash: string; at: number; name: string }>();
    const before = settling.get(source.id);
    for (const { n, row } of ready) {
      if (isEmpty(row)) continue;
      const hash = rowHash(headers, row);
      const isOld = n <= (moved ? previousCursor : config.backfillUntilRow ?? 0);
      if (!isOld) {
        const seen = before?.get(n);
        const at = seen && seen.hash === hash ? seen.at : Date.now();
        if (Date.now() - at < SETTLE_MS) {
          // Not settled yet: hold it and everything after it, look again soon.
          const nameKey = Object.keys(mapping).find((k) => mapping[k] === 'name');
          pending.set(n, { hash, at, name: (nameKey && row[headers.indexOf(nameKey)]) || (phoneIndex >= 0 ? row[phoneIndex] : '') || '' });
          break;
        }
      }
      const payload = rowToPayload(headers, row);
      const result = await recordLead({
        source,
        payload,
        externalId: `row:${rowHash(headers, row)}`,
        // A resync re-reads (and, if edited, re-hashes) old rows: anything up to the
        // last row already read is not a new lead, so it never fires "new lead".
        isBackfill: n <= (moved ? previousCursor : config.backfillUntilRow ?? 0),
      });
      if (!result.duplicate) recorded++;
      cursor = Math.max(cursor, n);
      lastRead = { n, row };
    }
    if (pending.size) {
      settling.set(source.id, pending);
      const tenantId = source.tenantId;
      if (tenantId) setTimeout(() => void runWithTenant(tenantId, () => pollSource(source.id)).catch(() => undefined), SETTLE_MS + 500).unref();
    } else settling.delete(source.id);

    const newHash = lastRead ? rowHash(headers, lastRead.row) : moved ? null : config.cursorHash ?? null;
    await prisma.integrationSource.update({
      where: { id: source.id },
      data: {
        cursor: String(cursor),
        config: { ...config, headers, cursorHash: newHash } as any,
        lastSyncAt: new Date(),
        ...(source.status === 'NEEDS_ATTENTION' ? { status: 'CONNECTED', lastErrorCode: null, lastErrorAt: null } : {}),
      },
    });

    if (config.writeBack?.enabled) await writeBack(source.id, token).catch((error) => handlePollError(source, error));
    emitDataChanged('integrations', source.id); // every read, so "last checked" stays live
    return recorded;
  } catch (error) {
    if (source) await handlePollError(source, error);
    return 0;
  } finally {
    running.delete(sourceId);
  }
}

const lastManualPoll = new Map<string, number>();

/** "Sync now" and the Apps Script push. Debounced: a burst of edits is one read. */
export async function pollSoon(sourceId: string) {
  const last = lastManualPoll.get(sourceId) ?? 0;
  if (Date.now() - last < 10_000) return;
  lastManualPoll.set(sourceId, Date.now());
  await pollSource(sourceId);
}

const SHEET_TYPES: LeadSourceType[] = ['GOOGLE_SHEETS', 'GOOGLE_FORMS'];

/** One shared tick for every tenant's sheets; each source runs on its own interval. */
async function tick() {
  const sources = await prismaUnscoped.integrationSource.findMany({
    where: { type: { in: SHEET_TYPES }, isActive: true, status: { not: 'DISCONNECTED' } },
    select: { id: true, tenantId: true, lastSyncAt: true, pollIntervalSec: true },
  });
  const now = Date.now();
  for (const s of sources) {
    if (!s.tenantId) continue;
    const every = Math.min(s.pollIntervalSec, SHEET_POLL_SEC) * 1000;
    if (s.lastSyncAt && now - s.lastSyncAt.getTime() < every - 2_000) continue;
    await runWithTenant(s.tenantId, () => pollSource(s.id)).catch(() => undefined);
  }
}

let started = false;
export function startSheetsPoller() {
  if (started) return;
  started = true;
  setInterval(() => void tick().catch((error) => logger.warn('sheets.tick_failed', { error: String(error) })), 5_000).unref();
  logger.info('sheets.poller_started');
}

// ── Two-way sync: lead status + assignee back into the sheet ─────────────────

export const STATUS_LABELS_AR: Record<LeadStatus, string> = {
  NEW_LEAD: 'عميل جديد',
  QUALIFIED: 'مؤهل',
  HOT: 'ساخن',
  WARM: 'دافئ',
  COLD: 'بارد',
  CUSTOMER: 'عميل',
  LOST: 'خسارة',
  NOT_INTERESTED: 'غير مهتم',
  SPAM: 'مزعج',
};

/** Add the two Neon columns after the last header, once. */
export async function ensureWriteBackHeaders(sourceId: string) {
  const source = await prisma.integrationSource.findUnique({ where: { id: sourceId } });
  if (!source) return;
  const config = source.config as unknown as SheetConfig;
  const { token } = await tokenFor(source);
  const header = (await readValues(token, config.spreadsheetId, a1(config.sheetName, `A${config.headerRow}:${LAST_COLUMN}${config.headerRow}`)))[0] ?? [];
  const missing = [WRITE_BACK_HEADERS.status, WRITE_BACK_HEADERS.assignee].filter((h) => !header.includes(h));
  if (!missing.length) return;
  const start = header.length + 1;
  await batchUpdateValues(token, config.spreadsheetId, [
    { range: a1(config.sheetName, `${columnLetter(start)}${config.headerRow}`), values: [missing] },
  ]);
}

/**
 * Write status/assignee for leads from this sheet that changed since the last
 * write. Rows are found by phone number, not remembered row numbers, so sorting
 * or deleting rows in the sheet never writes onto the wrong person.
 */
async function writeBack(sourceId: string, token: string, onlyContactIds?: string[]) {
  const source = await prisma.integrationSource.findUnique({ where: { id: sourceId } });
  if (!source) return;
  const config = source.config as unknown as SheetConfig;
  const since = new Date(config.writeBack?.lastAt ?? 0);
  const startedAt = new Date();

  const [changedLeads, changedConvs] = await Promise.all([
    prisma.leadQualification.findMany({ where: { updatedAt: { gt: since } }, select: { contactId: true }, take: 1000 }),
    prisma.conversation.findMany({ where: { updatedAt: { gt: since } }, select: { contactId: true }, take: 1000 }),
  ]);
  const candidateIds = onlyContactIds
    ? onlyContactIds
    : [...new Set([...changedLeads, ...changedConvs].map((r) => r.contactId).filter(Boolean) as string[])];
  if (!candidateIds.length) {
    await saveWriteBackTime(source.id, config, startedAt);
    return;
  }
  const fromThisSheet = await prisma.ingestEvent.findMany({
    where: { sourceId: source.id, status: 'PROCESSED', contactId: { in: candidateIds } },
    select: { contactId: true },
    distinct: ['contactId'],
  });
  const ids = fromThisSheet.map((e) => e.contactId!) as string[];
  if (!ids.length) {
    await saveWriteBackTime(source.id, config, startedAt);
    return;
  }

  const contacts = await prisma.contact.findMany({
    where: { id: { in: ids } },
    select: {
      phone: true,
      qualification: { select: { status: true } },
      conversations: { select: { assignedTo: true }, orderBy: { updatedAt: 'desc' }, take: 1 },
    },
  });
  const assigneeIds = [...new Set(contacts.map((c) => c.conversations[0]?.assignedTo).filter(Boolean) as string[])];
  const users = assigneeIds.length
    ? await prisma.user.findMany({ where: { id: { in: assigneeIds } }, select: { id: true, name: true } })
    : [];
  const userName = new Map(users.map((u) => [u.id, u.name]));

  const sheet = await readValues(token, config.spreadsheetId, a1(config.sheetName, `A${config.headerRow}:${LAST_COLUMN}`));
  const headers = (sheet[0] ?? []).map((h) => h.trim());
  const mapping = (source.mapping ?? {}) as Record<string, string>;
  const phoneHeader = Object.keys(mapping).find((k) => mapping[k] === 'phone');
  const phoneCol = phoneHeader ? headers.indexOf(phoneHeader) : -1;
  const statusCol = headers.indexOf(WRITE_BACK_HEADERS.status);
  const assigneeCol = headers.indexOf(WRITE_BACK_HEADERS.assignee);
  if (phoneCol < 0 || statusCol < 0 || assigneeCol < 0) {
    if (statusCol < 0 || assigneeCol < 0) await ensureWriteBackHeaders(source.id);
    return; // next tick writes once the columns exist
  }

  const rowByPhone = new Map<string, number>();
  sheet.slice(1).forEach((row, i) => {
    const read = readLeadPhone(row[phoneCol] ?? '');
    if (read.ok && !rowByPhone.has(read.e164)) rowByPhone.set(read.e164, config.headerRow + 1 + i);
  });

  const updates: Array<{ range: string; values: string[][] }> = [];
  for (const contact of contacts) {
    const rowNumber = rowByPhone.get(contact.phone);
    if (!rowNumber) continue;
    const status = contact.qualification ? STATUS_LABELS_AR[contact.qualification.status] : '';
    const assignee = userName.get(contact.conversations[0]?.assignedTo ?? '') ?? '';
    const current = sheet[rowNumber - config.headerRow] ?? [];
    if ((current[statusCol] ?? '') === status && (current[assigneeCol] ?? '') === assignee) continue;
    updates.push({ range: a1(config.sheetName, `${columnLetter(statusCol + 1)}${rowNumber}`), values: [[status]] });
    updates.push({ range: a1(config.sheetName, `${columnLetter(assigneeCol + 1)}${rowNumber}`), values: [[assignee]] });
  }
  await batchUpdateValues(token, config.spreadsheetId, updates);
  if (!onlyContactIds) await saveWriteBackTime(source.id, config, startedAt);
}

async function saveWriteBackTime(sourceId: string, config: SheetConfig, at: Date) {
  const fresh = await prisma.integrationSource.findUnique({ where: { id: sourceId }, select: { config: true } });
  const current = (fresh?.config ?? config) as unknown as SheetConfig;
  await prisma.integrationSource.update({
    where: { id: sourceId },
    data: { config: { ...current, writeBack: { enabled: current.writeBack?.enabled ?? true, lastAt: at.toISOString() } } as any },
  });
}

/** Apps Script the person pastes once for instant delivery. */
export function appsScriptFor(hookUrl: string) {
  return `// Neon: send new rows instantly instead of every few minutes.
// 1) Extensions > Apps Script, paste this, Save.  2) Run "installNeon" once and allow access.
const NEON_URL = '${hookUrl}';

function notifyNeon() {
  UrlFetchApp.fetch(NEON_URL, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ ping: true }),
    muteHttpExceptions: true,
  });
}

function onNeonChange(e) { notifyNeon(); }

function installNeon() {
  const ss = SpreadsheetApp.getActive();
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'onNeonChange'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('onNeonChange').forSpreadsheet(ss).onChange().create();
  ScriptApp.newTrigger('onNeonChange').forSpreadsheet(ss).onFormSubmit().create();
  notifyNeon();
}
`;
}

// ── Automation actions ────────────────────────────────────────────────────────

const SHEET_SOURCE_TYPES: LeadSourceType[] = ['GOOGLE_SHEETS', 'GOOGLE_FORMS'];

/**
 * Write one contact's status and assignee into every sheet it came from, now.
 * Returns how many sheets were written. Throws GoogleError on Google failures.
 */
export async function writeBackContact(contactId: string): Promise<number> {
  const events = await prisma.ingestEvent.findMany({
    where: { contactId, status: 'PROCESSED', source: { type: { in: SHEET_SOURCE_TYPES }, status: { not: 'DISCONNECTED' } } },
    select: { sourceId: true },
    distinct: ['sourceId'],
  });
  let written = 0;
  for (const { sourceId } of events) {
    const source = await prisma.integrationSource.findUnique({ where: { id: sourceId } });
    if (!source) continue;
    const { token } = await tokenFor(source);
    await ensureWriteBackHeaders(source.id);
    await writeBack(source.id, token, [contactId]);
    written++;
  }
  return written;
}

/**
 * Add a lead as a new row in a connected sheet, filling the columns the sheet
 * maps (name, phone, email, custom fields) and Neon's status/assignee columns.
 * The row is pre-recorded as already seen, so the sheet's own poll does not
 * bring the same person back in as a fresh lead.
 */
export async function appendLeadRow(sourceId: string, contactId: string, fields: Record<string, string> = {}) {
  const source = await prisma.integrationSource.findUnique({ where: { id: sourceId } });
  if (!source || !SHEET_SOURCE_TYPES.includes(source.type) || source.status === 'DISCONNECTED') {
    throw new GoogleError('FILE_NOT_FOUND', 404, 'Sheet source not connected');
  }
  const contact = await prisma.contact.findUnique({
    where: { id: contactId },
    select: {
      name: true, phone: true, email: true, company: true, notes: true, customFields: true,
      qualification: { select: { status: true } },
      conversations: { select: { assignedUser: { select: { name: true } } }, orderBy: { updatedAt: 'desc' }, take: 1 },
    },
  });
  if (!contact) throw new GoogleError('FILE_NOT_FOUND', 404, 'Contact not found');

  const config = source.config as unknown as SheetConfig;
  const { token } = await tokenFor(source);
  const headerRows = await readValues(token, config.spreadsheetId, a1(config.sheetName, `A${config.headerRow}:${LAST_COLUMN}${config.headerRow}`));
  const headers = (headerRows[0] ?? []).map((h) => h.trim());
  const mapping = (source.mapping ?? {}) as Record<string, string>;
  const custom = (contact.customFields ?? {}) as Record<string, unknown>;
  const name = contact.name ?? '';
  const valueFor = (header: string): string => {
    if (header === WRITE_BACK_HEADERS.status) return contact.qualification ? STATUS_LABELS_AR[contact.qualification.status] : '';
    if (header === WRITE_BACK_HEADERS.assignee) return contact.conversations[0]?.assignedUser?.name ?? '';
    const target = mapping[header];
    switch (target) {
      case 'phone': return contact.phone;
      case 'name': return name;
      case 'first_name': return name.split(/\s+/)[0] ?? '';
      case 'last_name': return name.split(/\s+/).slice(1).join(' ');
      case 'email': return contact.email ?? '';
      case 'company': return contact.company ?? '';
      case 'notes': return contact.notes ?? '';
      case undefined: case '': case 'ignore': break;
      default: if (custom[target] != null) return String(custom[target]);
    }
    // Same column name in the lead's own source (e.g. both sheets have "المدينة").
    return fields[header] ?? '';
  };
  const row = headers.map(valueFor);
  if (!row.some(Boolean)) throw new GoogleError('HEADERS_CHANGED', 409, 'No column to write into');

  await prisma.ingestEvent
    .create({
      data: {
        sourceId: source.id,
        externalId: `row:${rowHash(headers, row)}`,
        status: 'SKIPPED',
        reasonCode: 'WRITTEN_BY_NEON',
        contactId,
        processedAt: new Date(),
      },
    })
    .catch(() => undefined); // already recorded: same row content written before
  await appendValues(token, config.spreadsheetId, a1(config.sheetName, `A${config.headerRow}`), [row]);
}

/**
 * Is this phone still somewhere in the sheet? Checked right before a "new lead"
 * message goes out, so a row deleted after it was read never gets a message.
 * Unknown (sheet unreadable) counts as yes: a Google hiccup must not drop leads.
 */
export async function phoneStillInSheet(sourceId: string, e164: string): Promise<boolean> {
  try {
    const source = await prisma.integrationSource.findUnique({ where: { id: sourceId } });
    if (!source || !SHEET_TYPES.includes(source.type)) return true;
    const config = source.config as unknown as SheetConfig;
    const mapping = (source.mapping ?? {}) as Record<string, string>;
    const phoneHeader = Object.keys(mapping).find((k) => mapping[k] === 'phone');
    const index = phoneHeader ? (config.headers ?? []).indexOf(phoneHeader) : -1;
    if (index < 0) return true;
    const { token } = await tokenFor(source);
    const col = columnLetter(index + 1);
    const cells = await readValues(token, config.spreadsheetId, a1(config.sheetName, `${col}${config.headerRow + 1}:${col}`));
    const want = e164.replace(/\D/g, '').slice(-9);
    return cells.some((r) => {
      const raw = (r[0] ?? '').trim();
      if (!raw) return false;
      const read = readLeadPhone(raw);
      return (read.ok ? read.e164 : raw).replace(/\D/g, '').slice(-9) === want;
    });
  } catch {
    return true;
  }
}
