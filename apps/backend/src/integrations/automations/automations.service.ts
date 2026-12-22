import { Prisma, type Automation } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { requireTenantId } from '../../lib/tenant-context';
import { HttpError } from '../../auth/authorize';
import { emitDataChanged } from '../../realtime/socket';
import { invalidateAutomations, retryRun } from './engine';
import { SHEET_POLL_SEC, pendingRows } from '../google/sheets.service';
import { automationInput, type Action, type AutomationInput, type RunLogEntry } from './types';

async function audit(userId: string | null | undefined, action: string, automationId: string, details: Record<string, unknown>) {
  await prisma.auditLog.create({
    data: { userId: userId ?? null, action, resource: `automation:${automationId}`, details: details as Prisma.InputJsonValue },
  });
}

/** References must point at things that exist in this workspace. */
async function checkReferences(input: AutomationInput) {
  const templateIds = input.actions.flatMap((a) => (a.type === 'send_template' ? [a.templateId] : []));
  const userIds = input.actions.flatMap((a) =>
    (a.type === 'assign' || a.type === 'create_task' || a.type === 'notify') && a.userId ? [a.userId] : [],
  );
  const teamIds = input.actions.flatMap((a) => (a.type === 'assign' && a.teamId ? [a.teamId] : []));
  const sourceIds = [
    ...input.actions.flatMap((a) => (a.type === 'append_sheet_row' ? [a.sourceId] : [])),
    ...(input.trigger.type === 'lead.created' ? input.trigger.sourceIds : []),
  ];
  const [templates, users, teams, sources] = await Promise.all([
    templateIds.length ? prisma.messageTemplate.count({ where: { id: { in: templateIds } } }) : 0,
    userIds.length ? prisma.user.count({ where: { id: { in: userIds } } }) : 0,
    teamIds.length ? prisma.team.count({ where: { id: { in: teamIds } } }) : 0,
    sourceIds.length ? prisma.integrationSource.count({ where: { id: { in: sourceIds } } }) : 0,
  ]);
  const unique = (ids: string[]) => new Set(ids).size;
  if (templates !== unique(templateIds)) throw new HttpError(400, 'TEMPLATE_MISSING', 'TEMPLATE_MISSING');
  if (users !== unique(userIds)) throw new HttpError(400, 'USER_GONE', 'USER_GONE');
  if (teams !== unique(teamIds)) throw new HttpError(400, 'TEAM_GONE', 'TEAM_GONE');
  if (sources !== unique(sourceIds)) throw new HttpError(400, 'FILE_NOT_FOUND', 'FILE_NOT_FOUND');
  for (const a of input.actions) {
    if (a.type === 'assign' && a.mode === 'user' && !a.userId) throw new HttpError(400, 'FIELD_INVALID', 'FIELD_INVALID');
    if (a.type === 'assign' && a.mode === 'team' && !a.teamId) throw new HttpError(400, 'FIELD_INVALID', 'FIELD_INVALID');
  }
}

async function stats(ids: string[]) {
  if (!ids.length) return new Map<string, { failed7d: number; waiting: number }>();
  const since = new Date(Date.now() - 7 * 24 * 3_600_000);
  const [failed, waiting] = await Promise.all([
    prisma.automationRun.groupBy({ by: ['automationId'], where: { automationId: { in: ids }, status: 'FAILED', startedAt: { gt: since } }, _count: { _all: true } }),
    prisma.automationRun.groupBy({ by: ['automationId'], where: { automationId: { in: ids }, status: { in: ['WAITING', 'PENDING', 'RUNNING'] } }, _count: { _all: true } }),
  ]);
  const map = new Map<string, { failed7d: number; waiting: number }>();
  for (const id of ids) map.set(id, { failed7d: 0, waiting: 0 });
  for (const r of failed) map.get(r.automationId)!.failed7d = r._count._all;
  for (const r of waiting) map.get(r.automationId)!.waiting = r._count._all;
  return map;
}

export function serializeAutomation(a: Automation, s?: { failed7d: number; waiting: number }) {
  return {
    id: a.id,
    name: a.name,
    isActive: a.isActive,
    stopOnReply: a.stopOnReply,
    recipeKey: a.recipeKey,
    trigger: a.trigger,
    conditions: a.conditions ?? [],
    actions: a.actions,
    runCount: a.runCount,
    lastRunAt: a.lastRunAt,
    createdAt: a.createdAt,
    failed7d: s?.failed7d ?? 0,
    waiting: s?.waiting ?? 0,
  };
}

export async function listAutomations() {
  const rows = await prisma.automation.findMany({ orderBy: { createdAt: 'asc' } });
  const [s, feeds] = await Promise.all([stats(rows.map((r) => r.id)), liveFeeds(rows)]);
  return rows.map((r) => ({ ...serializeAutomation(r, s.get(r.id)), feed: feeds.get(r.id) ?? null }));
}

const POLLED_TYPES = ['GOOGLE_SHEETS', 'GOOGLE_FORMS'];

/** What the card shows live: the sources a "new lead" automation listens to, and its latest runs. */
async function liveFeeds(rows: Automation[]) {
  const map = new Map<string, unknown>();
  const leadRows = rows.filter((r) => (r.trigger as { type?: string } | null)?.type === 'lead.created');
  if (!leadRows.length) return map;
  const sources = await prisma.integrationSource.findMany({
    where: { isActive: true },
    select: { id: true, name: true, type: true, status: true, lastSyncAt: true, lastLeadAt: true, pollIntervalSec: true, cursor: true, config: true },
  });
  for (const r of leadRows) {
    const trigger = r.trigger as { sourceIds?: string[]; sourceTypes?: string[] };
    const mine = sources.filter((src) =>
      trigger.sourceIds?.length ? trigger.sourceIds.includes(src.id) : trigger.sourceTypes?.length ? trigger.sourceTypes.includes(src.type) : true,
    );
    const runs = await prisma.automationRun.findMany({
      where: { automationId: r.id },
      orderBy: { startedAt: 'desc' },
      take: 5,
      select: { id: true, status: true, errorCode: true, startedAt: true, nextRunAt: true, contactId: true },
    });
    const contactIds = runs.map((x) => x.contactId).filter(Boolean) as string[];
    const contacts = contactIds.length ? await prisma.contact.findMany({ where: { id: { in: contactIds } }, select: { id: true, name: true, phone: true } }) : [];
    const byId = new Map(contacts.map((c) => [c.id, c]));
    map.set(r.id, {
      sources: mine.slice(0, 5).map((src) => {
        const polled = POLLED_TYPES.includes(src.type);
        const headerRow = Number((src.config as { headerRow?: number } | null)?.headerRow ?? 1);
        const lastRow = polled ? Number(src.cursor) || 0 : 0;
        return {
          id: src.id,
          name: src.name,
          status: src.status,
          polled,
          lastSyncAt: src.lastSyncAt,
          lastLeadAt: src.lastLeadAt,
          pollIntervalSec: polled ? Math.min(src.pollIntervalSec, SHEET_POLL_SEC) : src.pollIntervalSec,
          lastRow: lastRow > headerRow ? lastRow : null,
          pending: polled ? pendingRows(src.id) : [],
        };
      }),
      recent: runs.map((x) => ({
        id: x.id,
        status: x.status,
        errorCode: x.errorCode,
        startedAt: x.startedAt,
        nextRunAt: x.status === 'WAITING' ? x.nextRunAt : null,
        contact: x.contactId ? byId.get(x.contactId) ?? null : null,
      })),
    });
  }
  return map;
}

export async function getAutomationOr404(id: string) {
  const row = await prisma.automation.findUnique({ where: { id } });
  if (!row) throw new HttpError(404, 'Automation not found');
  return row;
}

function changed(id: string) {
  invalidateAutomations(requireTenantId());
  emitDataChanged('automations', id);
}

export async function createAutomation(raw: unknown, user: { id?: string; teamId?: string | null }) {
  const input = automationInput.parse(raw);
  await checkReferences(input);
  const row = await prisma.automation.create({
    data: {
      name: input.name,
      isActive: input.isActive,
      stopOnReply: input.stopOnReply,
      recipeKey: input.recipeKey ?? null,
      trigger: input.trigger as Prisma.InputJsonValue,
      conditions: input.conditions as Prisma.InputJsonValue,
      actions: input.actions as Prisma.InputJsonValue,
      teamId: user.teamId ?? null,
      createdById: user.id ?? null,
    },
  });
  await audit(user.id, 'automation.created', row.id, { name: row.name, recipeKey: row.recipeKey });
  changed(row.id);
  return serializeAutomation(row);
}

export async function updateAutomation(id: string, raw: unknown, userId?: string) {
  await getAutomationOr404(id);
  const input = automationInput.parse(raw);
  await checkReferences(input);
  const row = await prisma.automation.update({
    where: { id },
    data: {
      name: input.name,
      isActive: input.isActive,
      stopOnReply: input.stopOnReply,
      trigger: input.trigger as Prisma.InputJsonValue,
      conditions: input.conditions as Prisma.InputJsonValue,
      actions: input.actions as Prisma.InputJsonValue,
    },
  });
  await audit(userId, 'automation.updated', id, { name: row.name });
  changed(id);
  return serializeAutomation(row);
}

export async function setAutomationActive(id: string, isActive: boolean, userId?: string) {
  await getAutomationOr404(id);
  const row = await prisma.automation.update({ where: { id }, data: { isActive } });
  await audit(userId, isActive ? 'automation.enabled' : 'automation.disabled', id, {});
  changed(id);
  return serializeAutomation(row);
}

export async function deleteAutomation(id: string, userId?: string) {
  const row = await getAutomationOr404(id);
  await prisma.automation.delete({ where: { id } });
  await audit(userId, 'automation.deleted', id, { name: row.name });
  changed(id);
}

/** Recent runs with the contact they ran for, newest first. */
export async function listRuns(automationId: string, limit = 50) {
  const runs = await prisma.automationRun.findMany({
    where: { automationId },
    orderBy: { startedAt: 'desc' },
    take: Math.min(Math.max(limit, 1), 200),
  });
  const contactIds = [...new Set(runs.map((r) => r.contactId).filter(Boolean) as string[])];
  const contacts = contactIds.length
    ? await prisma.contact.findMany({ where: { id: { in: contactIds } }, select: { id: true, name: true, phone: true } })
    : [];
  const byId = new Map(contacts.map((c) => [c.id, c]));
  return runs.map((r) => ({
    id: r.id,
    status: r.status,
    errorCode: r.errorCode,
    startedAt: r.startedAt,
    finishedAt: r.finishedAt,
    nextRunAt: r.status === 'WAITING' ? r.nextRunAt : null,
    contact: r.contactId ? byId.get(r.contactId) ?? null : null,
    log: (Array.isArray(r.log) ? r.log : []) as unknown as RunLogEntry[],
  }));
}

export async function retryAutomationRun(automationId: string, runId: string) {
  const run = await prisma.automationRun.findFirst({ where: { id: runId, automationId } });
  if (!run) throw new HttpError(404, 'Run not found');
  if (!(await retryRun(runId))) throw new HttpError(409, 'Only a failed run can be retried.');
}

// ── Sheet connect panel → its "new lead" automation ───────────────────────────

export interface OnNewLeadChoice {
  welcomeTemplateId?: string | null;
  welcomeVariables?: Record<string, string>;
  handToAi?: boolean;
  autoAssign?: boolean;
}

/**
 * The connect panel's "what happens to a new lead" choices become an ordinary
 * automation tied to that source, so they show up, and can be edited or
 * switched off, on the Automations tab like any other.
 */
export async function createSourceAutomation(
  source: { id: string; name: string },
  choice: OnNewLeadChoice,
  user: { id?: string; teamId?: string | null },
  lang: 'ar' | 'en' = 'ar',
) {
  const actions: Action[] = [];
  if (choice.welcomeTemplateId) {
    actions.push({ type: 'send_template', templateId: choice.welcomeTemplateId, variables: choice.welcomeVariables ?? {}, requireConsent: false });
  }
  if (choice.handToAi) actions.push({ type: 'hand_to_ai' });
  if (choice.autoAssign) actions.push({ type: 'assign', mode: 'round_robin' });
  if (!actions.length) return null;
  const name = lang === 'en' ? `Welcome new leads from ${source.name}` : `ترحيب فوري بعملاء ${source.name}`;
  return createAutomation(
    {
      name,
      isActive: true,
      recipeKey: 'sheet_welcome',
      trigger: { type: 'lead.created', sourceIds: [source.id], sourceTypes: [] },
      conditions: [],
      actions,
      stopOnReply: true,
    },
    user,
  );
}

export type { RunLogEntry };
