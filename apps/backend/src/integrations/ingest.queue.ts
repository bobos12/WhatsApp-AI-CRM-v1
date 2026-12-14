import Queue from 'bull';
import { Prisma } from '@prisma/client';
import { prismaUnscoped } from '../lib/prisma';
import { runWithTenant } from '../lib/tenant-context';
import { logger } from '../lib/logger';
import { processIngestEvent, setIngestEnqueuer } from './ingest.service';

/**
 * Redis is the fast path, Postgres is the record. The free Redis on Render is
 * not persisted, so every lead is an IngestEvent row before it is a job, and the
 * sweeper re-queues whatever a restart (or a Redis outage) dropped.
 */
const redisUrl = process.env.REDIS_URL || 'redis://127.0.0.1:6379';

export const ingestQueue = new Queue('lead-ingest', redisUrl, {
  defaultJobOptions: {
    attempts: 1, // retries are owned by the event row (attempts + sweeper backoff)
    removeOnComplete: true,
    removeOnFail: 100,
  },
});

const SWEEP_MS = 60 * 1000;
const RETENTION_MS = 60 * 60 * 1000;
const PAYLOAD_TTL_DAYS = 30;

async function runEvent(eventId: string) {
  const owner = await prismaUnscoped.ingestEvent.findUnique({ where: { id: eventId }, select: { tenantId: true } });
  if (!owner?.tenantId) return;
  await runWithTenant(owner.tenantId, () => processIngestEvent(eventId));
}

async function addJob(eventId: string) {
  // jobId = eventId: Bull ignores a second add while the first is still queued.
  // Bounded: with Redis down, ioredis would hold the call open forever and the
  // webhook that sent the lead would time out. The sweeper re-queues it later.
  await Promise.race([
    ingestQueue.add({ eventId }, { jobId: eventId }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('queue add timed out')), 3000)),
  ]);
}

/** Retry backoff, by attempts made so far: 30s, 2m, 10m, 30m. */
function backoffMs(attempts: number) {
  return [30_000, 120_000, 600_000, 1_800_000][Math.min(Math.max(attempts - 1, 0), 3)];
}

async function sweep() {
  const now = Date.now();
  const due = await prismaUnscoped.ingestEvent.findMany({
    where: {
      OR: [
        { status: 'PENDING', receivedAt: { lt: new Date(now - 30_000) } },
        { status: 'PROCESSING', lockedAt: { lt: new Date(now - 5 * 60 * 1000) } },
      ],
    },
    select: { id: true, attempts: true, lockedAt: true },
    orderBy: { receivedAt: 'asc' },
    take: 200,
  });
  for (const event of due) {
    if (event.lockedAt && event.attempts > 0 && now - event.lockedAt.getTime() < backoffMs(event.attempts)) continue;
    // Removing a finished/failed job with the same id lets the retry be added.
    const stale = await ingestQueue.getJob(event.id).catch(() => null);
    if (stale && ((await stale.isCompleted()) || (await stale.isFailed()))) await stale.remove().catch(() => undefined);
    await addJob(event.id).catch(() => undefined);
  }
}

/** Raw payloads are only needed for debugging recent leads. */
async function trimOldPayloads() {
  const cutoff = new Date(Date.now() - PAYLOAD_TTL_DAYS * 24 * 60 * 60 * 1000);
  const { count } = await prismaUnscoped.ingestEvent.updateMany({
    where: { receivedAt: { lt: cutoff }, payload: { not: Prisma.DbNull } },
    data: { payload: Prisma.DbNull },
  });
  if (count) logger.info('ingest.payloads_trimmed', { count });
}

let started = false;

export function startIngestWorker() {
  if (started) return;
  started = true;

  setIngestEnqueuer(addJob);

  ingestQueue.process(2, async (job) => {
    await runEvent((job.data as { eventId: string }).eventId);
  });
  ingestQueue.on('error', (error) => logger.warn('ingest.queue_error', { error: error.message }));

  const tick = (name: string, fn: () => Promise<void>) => () =>
    void fn().catch((error) => logger.warn(`ingest.${name}_failed`, { error: error instanceof Error ? error.message : String(error) }));

  setInterval(tick('sweep', sweep), SWEEP_MS).unref();
  setInterval(tick('retention', trimOldPayloads), RETENTION_MS).unref();
  void tick('sweep', sweep)();
  logger.info('ingest.worker_started');
}
