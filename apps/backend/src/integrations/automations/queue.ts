import Queue from 'bull';
import { prisma, prismaUnscoped } from '../../lib/prisma';
import { runWithTenant } from '../../lib/tenant-context';
import { logger } from '../../lib/logger';
import { forEachActiveTenant } from '../../tenants/for-each-tenant';
import { integrationEvents } from '../events';
import { emitAutomationEvent, executeRun, setRunEnqueuer } from './engine';
import { triggerSchema } from './types';

/**
 * Same split as lead ingestion: Postgres holds every run (status + nextRunAt),
 * Redis only makes it fast. The sweeper re-queues anything due that Redis lost.
 */
const redisUrl = process.env.REDIS_URL || 'redis://127.0.0.1:6379';

export const automationQueue = new Queue('lead-automations', redisUrl, {
  defaultJobOptions: { attempts: 1, removeOnComplete: true, removeOnFail: 100 },
});

const SWEEP_MS = 60_000;
const NO_REPLY_MS = 5 * 60_000;

async function runJob(runId: string) {
  const owner = await prismaUnscoped.automationRun.findUnique({ where: { id: runId }, select: { tenantId: true } });
  if (!owner?.tenantId) return;
  await runWithTenant(owner.tenantId, () => executeRun(runId));
}

async function addJob(runId: string, delayMs = 0) {
  // A job id per due time: a delayed job and a later "run now" don't collide.
  const jobId = `${runId}:${Date.now() + delayMs}`;
  await Promise.race([
    automationQueue.add({ runId }, { jobId, delay: Math.max(0, delayMs) }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('queue add timed out')), 3000)),
  ]);
}

async function sweep() {
  const due = await prismaUnscoped.automationRun.findMany({
    where: {
      OR: [
        { status: { in: ['PENDING', 'WAITING'] }, nextRunAt: { lte: new Date(Date.now() - 15_000) } },
        { status: 'RUNNING', nextRunAt: { lt: new Date() } },
      ],
    },
    select: { id: true, tenantId: true },
    orderBy: { nextRunAt: 'asc' },
    take: 200,
  });
  for (const run of due) {
    if (!run.tenantId) continue;
    // Run directly: executeRun's claim makes a duplicate queued job harmless.
    await runWithTenant(run.tenantId, () => executeRun(run.id)).catch((error) =>
      logger.warn('automation.sweep_run_failed', { runId: run.id, error: error instanceof Error ? error.message : String(error) }),
    );
  }
}

/**
 * "No reply within N hours": conversations where we wrote last and the
 * customer has been silent for N hours. The event key is the last outbound
 * message, so each silence fires once, and a reply followed by another silence
 * fires again.
 */
async function sweepNoReply() {
  await forEachActiveTenant(async (tenantId) => {
    const automations = await prisma.automation.findMany({ where: { isActive: true }, select: { trigger: true } });
    const hours = new Set<number>();
    for (const a of automations) {
      const t = triggerSchema.safeParse(a.trigger);
      if (t.success && t.data.type === 'conversation.no_reply') hours.add(t.data.hours);
    }
    for (const h of hours) {
      const cutoff = new Date(Date.now() - h * 3_600_000);
      // Two hours of slack covers a sleeping server without reaching far back.
      const from = new Date(cutoff.getTime() - 2 * 3_600_000);
      const conversations = await prisma.conversation.findMany({
        where: { isGroup: false, status: { notIn: ['ARCHIVED', 'SPAM', 'RESOLVED'] }, lastMessageAt: { gt: from, lte: cutoff } },
        select: {
          id: true,
          contactId: true,
          lastInboundAt: true,
          messages: { orderBy: { timestamp: 'desc' }, take: 1, select: { id: true, direction: true, timestamp: true } },
        },
        take: 500,
      });
      for (const c of conversations) {
        const lastMessage = c.messages[0];
        if (!lastMessage || lastMessage.direction !== 'OUTBOUND') continue;
        if (c.lastInboundAt && c.lastInboundAt > lastMessage.timestamp) continue;
        emitAutomationEvent({
          tenantId,
          type: 'conversation.no_reply',
          key: `noreply:${h}:${lastMessage.id}`,
          contactId: c.contactId,
          conversationId: c.id,
          data: { silentHours: h },
        });
      }
    }
  });
}

let started = false;

export function startAutomationWorker() {
  if (started) return;
  started = true;

  setRunEnqueuer(addJob);

  // A lead that finished ingesting is the "new lead" trigger.
  integrationEvents.onLeadIngested((lead) => {
    // Rows imported from before the connection are contacts, not new arrivals.
    if (lead.isBackfill) return;
    emitAutomationEvent({
      tenantId: lead.tenantId,
      type: 'lead.created',
      key: `lead:${lead.eventId}`,
      contactId: lead.contactId,
      data: { sourceId: lead.sourceId, sourceType: lead.sourceType, sourceName: lead.sourceName, isNewContact: lead.isNewContact, fields: lead.fields },
    });
  });

  automationQueue.process(2, async (job) => {
    await runJob((job.data as { runId: string }).runId);
  });
  automationQueue.on('error', (error) => logger.warn('automation.queue_error', { error: error.message }));

  const tick = (name: string, fn: () => Promise<void>) => () =>
    void fn().catch((error) => logger.warn(`automation.${name}_failed`, { error: error instanceof Error ? error.message : String(error) }));
  setInterval(tick('sweep', sweep), SWEEP_MS).unref();
  setInterval(tick('no_reply', sweepNoReply), NO_REPLY_MS).unref();
  void tick('sweep', sweep)();
  logger.info('automation.worker_started');
}
