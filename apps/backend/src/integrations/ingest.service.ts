import crypto from 'node:crypto';
import type { IntegrationSource, LeadSourceType, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { logger } from '../lib/logger';
import { readPhoneStrict } from '../lib/phone';
import { getTenantId } from '../lib/tenant-context';
import { emitDataChanged } from '../realtime/socket';
import { importRows, listImportTargets } from '../contacts/import.service';
import { createDefinition, listDefinitions } from '../contacts/custom-fields.service';
import { AUTO_CUSTOM_FIELDS, applyMapping, autoMap, campaignFromPayload, flattenPayload, isConsentYes } from './mapping';
import { integrationEvents } from './events';
import type { IntegrationCode } from './errors';

/**
 * The single door every lead walks through, whatever the source.
 *
 *   recordLead()        — store the raw lead (idempotent), queue it.
 *   processIngestEvent() — normalise the phone, merge into the existing contact
 *                          or create one, tag it, make it a lead, announce it.
 *
 * Both run inside the owning tenant's scope.
 */

export const SOURCE_LABELS: Record<LeadSourceType, string> = {
  GOOGLE_SHEETS: 'Google Sheets',
  GOOGLE_FORMS: 'Google Forms',
  META_LEAD_ADS: 'Meta Lead Ads',
  GOOGLE_ADS: 'Google Ads',
  WEBSITE_FORM: 'Website form',
  ZAPIER: 'Zapier',
  MAKE: 'Make',
  TIKTOK: 'TikTok',
  WEBHOOK: 'Webhook',
  CRM_API: 'CRM API',
};

/** Targets an integration never fills on its own: we set source, and a "status" column must not rewrite the lifecycle. */
const NOT_AUTO_MAPPED = new Set(['source', 'lifecycleStage']);

export const MAX_ATTEMPTS = 5;

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as object)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

/** Same payload twice → same id, so a retried webhook without its own id is still processed once. */
export function payloadFingerprint(payload: unknown): string {
  return 'sha256:' + crypto.createHash('sha256').update(stableStringify(payload)).digest('hex').slice(0, 40);
}

type Enqueue = (eventId: string) => Promise<void>;
let enqueue: Enqueue = async () => {
  /* replaced by the queue at boot; until then the sweeper picks events up */
};
export function setIngestEnqueuer(fn: Enqueue) {
  enqueue = fn;
}

export interface RecordResult {
  eventId: string;
  duplicate: boolean;
}

export async function recordLead(params: {
  source: Pick<IntegrationSource, 'id'>;
  payload: unknown;
  externalId?: string | null;
  /** Existed before the source was connected: import, but don't trigger "new lead". */
  isBackfill?: boolean;
}): Promise<RecordResult> {
  const externalId = (params.externalId && String(params.externalId).slice(0, 200)) || payloadFingerprint(params.payload);
  try {
    const event = await prisma.ingestEvent.create({
      data: {
        sourceId: params.source.id,
        externalId,
        payload: (params.payload ?? null) as Prisma.InputJsonValue,
        isBackfill: Boolean(params.isBackfill),
      },
      select: { id: true },
    });
    await prisma.integrationSource.update({ where: { id: params.source.id }, data: { lastSyncAt: new Date() } });
    await enqueue(event.id).catch((error) =>
      logger.warn('ingest.enqueue_failed', { eventId: event.id, error: error instanceof Error ? error.message : String(error) }),
    );
    return { eventId: event.id, duplicate: false };
  } catch (error: any) {
    if (error?.code === 'P2002') {
      const existing = await prisma.ingestEvent.findFirst({
        where: { sourceId: params.source.id, externalId },
        select: { id: true },
      });
      return { eventId: existing?.id ?? '', duplicate: true };
    }
    throw error;
  }
}

/**
 * Read a phone the way leads actually type it. Saudi local formats (05…, 5…)
 * resolve with the default country; a full international number written
 * without + (9665…, 2010…) is tried as international before giving up.
 */
export function readLeadPhone(raw: string, defaultCountry = 'SA'): { ok: true; e164: string } | { ok: false; code: IntegrationCode } {
  const input = (raw || '').trim();
  if (!input) return { ok: false, code: 'PHONE_MISSING' };
  const local = readPhoneStrict(input, defaultCountry);
  if (local.ok) return { ok: true, e164: local.e164 };
  const digits = input.replace(/\D/g, '');
  if (digits.length >= 11) {
    const intl = readPhoneStrict('+' + digits.replace(/^00/, ''));
    if (intl.ok) return { ok: true, e164: intl.e164 };
  }
  return { ok: false, code: 'PHONE_INVALID' };
}

async function ensureAutoFields(teamId: string | null, keys: string[]) {
  if (!keys.length) return;
  const existing = new Set((await listDefinitions(teamId, { includeInactive: true })).map((d) => d.key));
  for (const key of keys) {
    if (existing.has(key) || !AUTO_CUSTOM_FIELDS[key]) continue;
    try {
      await createDefinition(teamId, { key, label: AUTO_CUSTOM_FIELDS[key].label, type: 'TEXT' as any });
    } catch (error: any) {
      if (error?.status !== 409) throw error; // created concurrently: fine
    }
  }
}

async function finish(
  eventId: string,
  status: 'PROCESSED' | 'SKIPPED' | 'FAILED',
  extra: { reasonCode?: IntegrationCode; reasonDetail?: string; contactId?: string; isNewContact?: boolean } = {},
) {
  await prisma.ingestEvent.update({
    where: { id: eventId },
    data: { status, processedAt: new Date(), lockedAt: null, ...extra },
  });
}

/**
 * Process one stored lead. Safe to call more than once for the same event:
 * the claim below lets exactly one caller through, and a crashed claim is
 * reclaimed by the sweeper after the lock goes stale.
 */
export async function processIngestEvent(eventId: string): Promise<void> {
  const staleLock = new Date(Date.now() - 5 * 60 * 1000);
  const claimed = await prisma.ingestEvent.updateMany({
    where: {
      id: eventId,
      OR: [{ status: 'PENDING' }, { status: 'PROCESSING', lockedAt: { lt: staleLock } }],
    },
    data: { status: 'PROCESSING', lockedAt: new Date(), attempts: { increment: 1 } },
  });
  if (claimed.count === 0) return;

  const event = await prisma.ingestEvent.findUnique({ where: { id: eventId }, include: { source: true } });
  if (!event) return;
  const source = event.source;

  try {
    if (!source.isActive || source.status === 'DISCONNECTED') {
      return finish(event.id, 'SKIPPED', { reasonCode: 'SOURCE_DISCONNECTED' });
    }

    const flat = flattenPayload(event.payload);

    // The saved mapping wins for the keys it names; keys it has never seen (a
    // webhook sender changed its field names) are still matched automatically,
    // but never onto a target the saved mapping already fills from this payload.
    const saved = (source.mapping ?? {}) as Record<string, string>;
    const targets = (await listImportTargets(source.teamId)).filter((t) => !NOT_AUTO_MAPPED.has(t.id));
    const unseen = Object.keys(flat).filter((key) => !(key in saved));
    const claimed = new Set(Object.keys(flat).filter((key) => key in saved).map((key) => saved[key]));
    const guessed = Object.fromEntries(
      Object.entries(autoMap(unseen, targets)).filter(([, target]) => !claimed.has(target)),
    );
    const mapping = { ...guessed, ...saved };
    if (!Object.keys(saved).length && Object.keys(guessed).length) {
      // First lead: keep the guess so the mapping screen shows what was used.
      await prisma.integrationSource.update({ where: { id: source.id }, data: { mapping: guessed } });
    }

    const values = applyMapping(flat, mapping);
    if (!values.campaign) {
      const campaign = campaignFromPayload(flat);
      if (campaign) values.campaign = campaign;
    }

    const consent = isConsentYes(values.consent);
    if (source.consentRequired && !consent) {
      return finish(event.id, 'SKIPPED', { reasonCode: 'NO_CONSENT' });
    }

    const phone = values.country_code ? { ok: true as const, e164: values.phone ?? '' } : readLeadPhone(values.phone ?? '');
    if (!phone.ok) {
      return finish(event.id, 'SKIPPED', { reasonCode: phone.code, reasonDetail: values.phone || undefined });
    }

    const autoKeys = Object.keys(AUTO_CUSTOM_FIELDS).filter((key) => values[key]);
    await ensureAutoFields(source.teamId, autoKeys);

    const label = SOURCE_LABELS[source.type];
    const tags = [label, source.name, ...(values.tags ? values.tags.split(/[,;|]/) : [])]
      .map((t) => t.trim())
      .filter((t, i, all) => t && all.indexOf(t) === i);

    const { consent: _consent, ...rest } = values;
    const row = { ...rest, phone: phone.e164, tags: tags.join(','), source: label };
    const options = { duplicateStrategy: 'MERGE' as const, defaultCountry: 'SA', createMissingTags: true, source: label };

    let summary = await importRows([{ row: 1, values: row }], options, source.teamId);
    let result = summary.results[0];
    let warning: string | undefined;

    // A bad optional field (an email typo) must not lose the lead: retry with
    // the essentials only and keep the reason on the event.
    if (result?.outcome === 'failed') {
      warning = (result.errors ?? []).join(' ');
      summary = await importRows(
        [{ row: 1, values: { phone: phone.e164, name: rest.name ?? '', tags: row.tags, source: label } }],
        options,
        source.teamId,
      );
      result = summary.results[0];
    }

    if (!result?.contactId || result.outcome === 'failed') {
      return finish(event.id, 'FAILED', {
        reasonCode: 'FIELD_INVALID',
        reasonDetail: (result?.errors ?? []).join(' ') || warning,
      });
    }

    const contactId = result.contactId;
    const isNewContact = result.outcome === 'created';

    const existingLead = await prisma.leadQualification.findUnique({ where: { contactId }, select: { id: true } });
    if (!existingLead) {
      await prisma.leadQualification.create({ data: { contactId, teamId: source.teamId, status: 'NEW_LEAD' } });
    }

    if (consent) {
      await prisma.contact.updateMany({
        where: { id: contactId, consentAt: null },
        data: { consentAt: new Date(), consentSource: 'form' },
      });
    }

    await finish(event.id, 'PROCESSED', {
      contactId,
      isNewContact,
      ...(warning ? { reasonCode: 'FIELD_INVALID' as const, reasonDetail: warning } : {}),
    });
    await prisma.integrationSource.update({
      where: { id: source.id },
      data: { leadCount: { increment: 1 }, lastLeadAt: new Date() },
    });

    emitDataChanged('contacts');
    emitDataChanged('leads');
    emitDataChanged('integrations', source.id);

    integrationEvents.emitLeadIngested({
      tenantId: getTenantId() ?? '',
      eventId: event.id,
      sourceId: source.id,
      sourceType: source.type,
      sourceName: source.name,
      contactId,
      isNewContact,
      isBackfill: event.isBackfill,
      fields: { ...rest, phone: phone.e164 },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('ingest.process_failed', { eventId, attempt: event.attempts, error: message });
    const giveUp = event.attempts >= MAX_ATTEMPTS;
    await prisma.ingestEvent.update({
      where: { id: event.id },
      data: giveUp
        ? { status: 'FAILED', reasonCode: 'PROCESSING_FAILED', reasonDetail: message.slice(0, 500), processedAt: new Date(), lockedAt: null }
        : // Back to the queue; lockedAt doubles as "not before" for the sweeper's backoff.
          { status: 'PENDING', lockedAt: new Date() },
    });
  }
}
