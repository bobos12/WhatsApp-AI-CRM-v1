import { Prisma, type Automation, type AutomationRun } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { runWithTenant } from '../../lib/tenant-context';
import { logger } from '../../lib/logger';
import { emitDataChanged } from '../../realtime/socket';
import { AT_MOST_ONCE, runAction } from './actions';
import {
  actionSchema,
  conditionSchema,
  triggerSchema,
  type Action,
  type AutomationEvent,
  type Condition,
  type RunLogEntry,
  type StepResult,
  type Trigger,
} from './types';

/**
 * The lead automations engine.
 *
 * Something happens (a lead arrives, a status changes) → every active
 * automation whose trigger and conditions match gets an AutomationRun row, keyed
 * by (automation, event) so the same event never runs it twice → the run's steps
 * execute in order. The row is the record: waits are a nextRunAt, not a timer, so
 * a restart or a lost Redis job only delays a step, never drops it.
 */

const MAX_DEPTH = 3;
const MAX_ATTEMPTS = 3;
/** How long a run may keep waiting on a throttle or a template in review. */
const MAX_DEFER_MS = 48 * 60 * 60 * 1000;
/** A claimed run is leased; a crash mid-step lets the sweeper take it back after this. */
export const LEASE_MS = 10 * 60 * 1000;

let enqueue: (runId: string, delayMs?: number) => Promise<void> = async () => undefined;
export function setRunEnqueuer(fn: typeof enqueue) {
  enqueue = fn;
}

// ── Events in ─────────────────────────────────────────────────────────────────

/** Fire-and-forget: the caller (an inbound message, an import) never waits on automations. */
export function emitAutomationEvent(event: AutomationEvent) {
  if ((event.depth ?? 0) >= MAX_DEPTH) {
    logger.warn('automation.depth_limit', { tenantId: event.tenantId, type: event.type, key: event.key });
    return;
  }
  setImmediate(() => {
    void runWithTenant(event.tenantId, () => handleEvent(event)).catch((error) =>
      logger.warn('automation.event_failed', { type: event.type, error: error instanceof Error ? error.message : String(error) }),
    );
  });
}

/** Active automations per tenant, cached briefly: inbound messages are frequent. */
const activeCache = new Map<string, { at: number; rows: Automation[] }>();
export function invalidateAutomations(tenantId: string) {
  activeCache.delete(tenantId);
}
async function activeAutomations(tenantId: string) {
  const hit = activeCache.get(tenantId);
  if (hit && Date.now() - hit.at < 30_000) return hit.rows;
  const rows = await prisma.automation.findMany({ where: { isActive: true } });
  activeCache.set(tenantId, { at: Date.now(), rows });
  return rows;
}

function parseTrigger(raw: unknown): Trigger | null {
  const parsed = triggerSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function triggerMatches(trigger: Trigger, event: AutomationEvent): boolean {
  if (trigger.type !== event.type) return false;
  const d = event.data;
  switch (trigger.type) {
    case 'lead.created':
      if (trigger.sourceIds.length && !trigger.sourceIds.includes(d.sourceId ?? '')) return false;
      if (trigger.sourceTypes.length && !trigger.sourceTypes.includes(d.sourceType ?? '')) return false;
      if (trigger.newOnly && d.isNewContact === false) return false;
      return true;
    case 'lead.status_changed':
      return !trigger.to.length || trigger.to.includes(d.status as never);
    case 'lead.score_reached':
      // Crossing the line, not every analysis above it.
      return (d.score ?? 0) >= trigger.min && (d.previousScore ?? 0) < trigger.min;
    case 'conversation.no_reply':
      return d.silentHours === trigger.hours;
    case 'tag.added':
      return (d.tag ?? '').trim().toLowerCase() === trigger.tag.trim().toLowerCase();
    case 'message.received':
      if (trigger.firstOnly && !d.isFirstMessage) return false;
      if (trigger.keyword && !(d.text ?? '').toLowerCase().includes(trigger.keyword.toLowerCase())) return false;
      return true;
  }
}

async function conditionsMatch(conditions: Condition[], event: AutomationEvent): Promise<boolean> {
  if (!conditions.length) return true;
  const contact = await prisma.contact.findUnique({
    where: { id: event.contactId },
    select: {
      name: true, email: true, company: true, customFields: true, consentAt: true, marketingOptOut: true,
      qualification: { select: { status: true, score: true } },
      contactTags: { select: { tag: { select: { name: true } } } },
    },
  });
  if (!contact) return false;
  const tags = new Set(contact.contactTags.map((t) => t.tag.name.trim().toLowerCase()));
  const custom = (contact.customFields ?? {}) as Record<string, unknown>;
  const fieldValue = (key: string): string => {
    const k = key.trim();
    if (k === 'name' || k === 'email' || k === 'company') return contact[k] ?? '';
    if (custom[k] != null) return String(custom[k]);
    return event.data.fields?.[k] ?? '';
  };

  return conditions.every((c) => {
    switch (c.type) {
      case 'has_tag': return tags.has(c.tag.trim().toLowerCase());
      case 'not_tag': return !tags.has(c.tag.trim().toLowerCase());
      case 'status_is': return Boolean(contact.qualification && c.statuses.includes(contact.qualification.status));
      case 'score_gte': return (contact.qualification?.score ?? 0) >= c.min;
      case 'source_is': return c.sourceIds.includes(event.data.sourceId ?? '');
      case 'has_consent': return Boolean(contact.consentAt) && !contact.marketingOptOut;
      case 'field': {
        const value = fieldValue(c.key).trim();
        const target = (c.value ?? '').trim().toLowerCase();
        if (c.op === 'exists') return Boolean(value);
        if (c.op === 'not_exists') return !value;
        if (c.op === 'equals') return value.toLowerCase() === target;
        return value.toLowerCase().includes(target);
      }
    }
  });
}

export async function handleEvent(event: AutomationEvent) {
  const automations = await activeAutomations(event.tenantId);
  for (const automation of automations) {
    if (automation.id === event.originAutomationId) continue; // never triggers itself
    const trigger = parseTrigger(automation.trigger);
    if (!trigger || !triggerMatches(trigger, event)) continue;
    const conditions = conditionSchema.array().safeParse(automation.conditions ?? []);
    if (!conditions.success || !(await conditionsMatch(conditions.data, event))) continue;
    await startRun(automation, event);
  }
}

/** Re-checked before the first send, so runs queued before a rule changed obey it. */
async function leadPrecheck(run: AutomationRun & { automation: Automation }): Promise<string | null> {
  const trigger = parseTrigger(run.automation.trigger);
  if (trigger?.type !== 'lead.created' || !run.eventKey.startsWith('lead:')) return null;
  const lead = await prisma.ingestEvent.findUnique({ where: { id: run.eventKey.slice(5) }, select: { isBackfill: true, isNewContact: true, sourceId: true } });
  if (!lead) return null;
  if (lead.isBackfill || (trigger.newOnly && !lead.isNewContact)) return 'NOT_NEW_LEAD';
  // The row may have been deleted from the sheet since it was read.
  const contact = run.contactId ? await prisma.contact.findUnique({ where: { id: run.contactId }, select: { phone: true } }) : null;
  if (contact?.phone) {
    const { phoneStillInSheet } = await import('../google/sheets.service');
    if (!(await phoneStillInSheet(lead.sourceId, contact.phone))) return 'ROW_DELETED';
  }
  return null;
}

async function startRun(automation: Automation, event: AutomationEvent) {
  let run: AutomationRun;
  try {
    run = await prisma.automationRun.create({
      data: {
        automationId: automation.id,
        eventKey: event.key,
        contactId: event.contactId,
        status: 'PENDING',
        nextRunAt: new Date(),
        context: event as unknown as Prisma.InputJsonValue,
        log: [],
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return; // already ran for this event
    throw error;
  }
  await prisma.automation.update({
    where: { id: automation.id },
    data: { runCount: { increment: 1 }, lastRunAt: new Date() },
  });
  emitDataChanged('automations', automation.id);
  await enqueue(run.id).catch(() => undefined); // the sweeper picks it up
}

// ── Running ───────────────────────────────────────────────────────────────────

function parseActions(raw: unknown): Action[] | null {
  const parsed = actionSchema.array().safeParse(raw);
  return parsed.success ? parsed.data : null;
}

const now = () => new Date();
const stamp = () => new Date().toISOString();

/**
 * Execute a run from its current step. Must run inside the run's tenant scope.
 * Safe to call twice: only one caller wins the claim.
 */
export async function executeRun(runId: string) {
  const leaseUntil = new Date(Date.now() + LEASE_MS);
  const claimed = await prisma.automationRun.updateMany({
    where: {
      id: runId,
      OR: [
        { status: { in: ['PENDING', 'WAITING'] }, OR: [{ nextRunAt: null }, { nextRunAt: { lte: now() } }] },
        // A run whose worker died mid-step: its lease has run out.
        { status: 'RUNNING', nextRunAt: { lt: now() } },
      ],
    },
    data: { status: 'RUNNING', nextRunAt: leaseUntil },
  });
  if (!claimed.count) return;

  const run = await prisma.automationRun.findUnique({ where: { id: runId }, include: { automation: true } });
  if (!run) return;
  const event = run.context as unknown as AutomationEvent;
  const log = (Array.isArray(run.log) ? run.log : []) as unknown as RunLogEntry[];
  const actions = parseActions(run.automation.actions);

  const save = (data: Prisma.AutomationRunUpdateInput) =>
    prisma.automationRun.update({ where: { id: run.id }, data: { ...data, log: log as unknown as Prisma.InputJsonValue } });
  const finish = async (status: 'COMPLETED' | 'FAILED' | 'CANCELLED', errorCode: string | null = null) => {
    await save({ status, errorCode, finishedAt: now(), nextRunAt: null });
    emitDataChanged('automations', run.automationId);
  };

  if (!actions) return finish('FAILED', 'FIELD_INVALID');
  if (!run.automation.isActive && run.stepIndex === 0) return finish('CANCELLED', 'AUTOMATION_OFF');
  if (run.stepIndex === 0 && !log.some((e) => e.status === 'ok' || e.status === 'sending')) {
    const stop = await leadPrecheck(run);
    if (stop) return finish('CANCELLED', stop);
  }

  let step = run.stepIndex;
  let attempts = run.attempts;

  // A message step that was mid-send when the worker died may have gone out.
  // Sending it again could message the customer twice, so it is recorded as
  // uncertain and the run moves on.
  const last = log[log.length - 1];
  if (last && last.i === step && last.status === 'sending') {
    last.status = 'uncertain';
    last.code = 'SEND_UNCERTAIN';
    step++;
    await save({ stepIndex: step });
  }

  while (step < actions.length) {
    const action = actions[step];
    if (AT_MOST_ONCE.has(action.type)) {
      log.push({ i: step, type: action.type, status: 'sending', at: stamp() });
      await save({});
    }

    const result: StepResult = await runAction(action, {
      runId: run.id,
      automationId: run.automationId,
      automationName: run.automation.name,
      stepIndex: step,
      contactId: run.contactId ?? event.contactId,
      event,
      emit: (next) =>
        emitAutomationEvent({
          ...next,
          tenantId: event.tenantId,
          depth: (event.depth ?? 0) + 1,
          originAutomationId: run.automationId,
        }),
    });

    // Replace the provisional "sending" entry rather than stacking a second one.
    if (log.length && log[log.length - 1].i === step && log[log.length - 1].status === 'sending') log.pop();
    // A step deferred several times keeps one entry, updated in place.
    const tail = log[log.length - 1];
    const previousDefer = tail && tail.i === step && tail.status === 'deferred' ? log.pop() : undefined;

    switch (result.kind) {
      case 'ok':
        log.push({ i: step, type: action.type, status: 'ok', note: result.note, detail: result.detail, at: stamp() });
        step++;
        attempts = 0;
        await save({ stepIndex: step, attempts });
        continue;
      case 'skipped':
        log.push({ i: step, type: action.type, status: 'skipped', code: result.code, detail: result.detail, at: stamp() });
        step++;
        attempts = 0;
        await save({ stepIndex: step, attempts });
        continue;
      case 'wait': {
        const at = new Date(Date.now() + result.ms);
        log.push({ i: step, type: action.type, status: 'waiting', detail: { until: at.toISOString() }, at: stamp() });
        step++;
        await save({ stepIndex: step, status: 'WAITING', nextRunAt: at, attempts: 0 });
        await enqueue(run.id, result.ms).catch(() => undefined);
        emitDataChanged('automations', run.automationId);
        return;
      }
      case 'defer': {
        const since = new Date(String(previousDefer?.detail?.since ?? stamp()));
        if (Date.now() - since.getTime() > MAX_DEFER_MS) {
          log.push({ i: step, type: action.type, status: 'failed', code: result.code, at: stamp() });
          return finish('FAILED', result.code);
        }
        const at = new Date(Date.now() + result.ms);
        log.push({ i: step, type: action.type, status: 'deferred', code: result.code, detail: { since: since.toISOString(), until: at.toISOString() }, at: stamp() });
        await save({ stepIndex: step, status: 'WAITING', nextRunAt: at });
        await enqueue(run.id, result.ms).catch(() => undefined);
        return;
      }
      case 'retry': {
        attempts++;
        if (attempts >= MAX_ATTEMPTS) {
          log.push({ i: step, type: action.type, status: 'failed', code: result.code, detail: result.detail, at: stamp() });
          await save({ attempts });
          return finish('FAILED', result.code);
        }
        const delay = [60_000, 5 * 60_000, 30 * 60_000][attempts - 1];
        log.push({ i: step, type: action.type, status: 'deferred', code: result.code, detail: { ...result.detail, since: stamp(), retry: attempts }, at: stamp() });
        await save({ stepIndex: step, status: 'WAITING', attempts, nextRunAt: new Date(Date.now() + delay) });
        await enqueue(run.id, delay).catch(() => undefined);
        return;
      }
      case 'failed':
        log.push({ i: step, type: action.type, status: 'failed', code: result.code, detail: result.detail, at: stamp() });
        return finish('FAILED', result.code);
    }
  }
  await finish('COMPLETED');
}

/** The customer replied: runs waiting in a stop-on-reply automation end here. */
export async function cancelWaitingRunsOnReply(contactId: string) {
  const runs = await prisma.automationRun.findMany({
    where: { contactId, status: 'WAITING', automation: { stopOnReply: true } },
    select: { id: true, automationId: true, log: true },
  });
  for (const run of runs) {
    const log = (Array.isArray(run.log) ? run.log : []) as unknown as RunLogEntry[];
    // Only a deliberate wait is cancelled; a throttled send still goes out.
    if (log[log.length - 1]?.status !== 'waiting') continue;
    await prisma.automationRun.updateMany({
      where: { id: run.id, status: 'WAITING' },
      data: { status: 'CANCELLED', errorCode: 'CUSTOMER_REPLIED', finishedAt: now(), nextRunAt: null },
    });
    emitDataChanged('automations', run.automationId);
  }
}

/** Retry a failed run from the step that failed. */
export async function retryRun(runId: string) {
  const run = await prisma.automationRun.findUnique({ where: { id: runId } });
  if (!run || run.status !== 'FAILED') return false;
  await prisma.automationRun.update({
    where: { id: run.id },
    data: { status: 'PENDING', attempts: 0, errorCode: null, finishedAt: null, nextRunAt: now() },
  });
  await enqueue(run.id).catch(() => undefined);
  return true;
}
