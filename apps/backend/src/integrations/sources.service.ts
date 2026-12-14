import crypto from 'node:crypto';
import type { IntegrationSource, LeadSourceType, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { encryptSecret, tryDecryptSecret } from '../lib/crypto';
import { HttpError } from '../auth/authorize';
import { describeCode, type IntegrationCode } from './errors';
import { SOURCE_LABELS } from './ingest.service';

/** Delivery speed shown on every source. */
export const SOURCE_SPEED: Record<LeadSourceType, 'instant' | 'polling'> = {
  GOOGLE_SHEETS: 'polling',
  GOOGLE_FORMS: 'polling',
  META_LEAD_ADS: 'instant',
  GOOGLE_ADS: 'instant',
  WEBSITE_FORM: 'instant',
  ZAPIER: 'instant',
  MAKE: 'instant',
  TIKTOK: 'instant',
  WEBHOOK: 'instant',
  CRM_API: 'instant',
};

/** Sources that receive leads through our webhook URL (no sign-in needed). */
export const WEBHOOK_SOURCE_TYPES: LeadSourceType[] = ['ZAPIER', 'MAKE', 'TIKTOK', 'WEBHOOK', 'WEBSITE_FORM', 'GOOGLE_ADS'];

/** Sources whose URL only says "something changed, read now" (Apps Script push). */
export const PUSH_SOURCE_TYPES: LeadSourceType[] = ['GOOGLE_SHEETS', 'GOOGLE_FORMS'];

function randomToken(bytes: number) {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function publicApiBase(): string {
  return (process.env.PUBLIC_API_URL || `http://localhost:${process.env.PORT || 4000}`).replace(/\/$/, '');
}

export function hookUrl(source: Pick<IntegrationSource, 'publicKey' | 'secretEnc'>): string | null {
  const secret = tryDecryptSecret(source.secretEnc);
  if (!secret) return null;
  return `${publicApiBase()}/api/hooks/${source.publicKey}/${secret}`;
}

/** Constant-time comparison of a presented secret with the stored one. */
export function secretMatches(source: Pick<IntegrationSource, 'secretEnc'>, presented: string | undefined | null): boolean {
  const stored = tryDecryptSecret(source.secretEnc);
  if (!stored || !presented) return false;
  const a = crypto.createHash('sha256').update(stored).digest();
  const b = crypto.createHash('sha256').update(String(presented)).digest();
  return crypto.timingSafeEqual(a, b);
}

export async function logSource(
  sourceId: string | null,
  code: IntegrationCode,
  level: 'INFO' | 'WARN' | 'ERROR' = 'INFO',
  details?: Record<string, unknown>,
) {
  await prisma.integrationLog.create({
    data: { sourceId, code, level, details: (details ?? undefined) as Prisma.InputJsonValue | undefined },
  });
}

async function audit(userId: string | null | undefined, action: string, sourceId: string, details: Record<string, unknown>) {
  await prisma.auditLog.create({
    data: { userId: userId ?? null, action, resource: `integration:${sourceId}`, details: details as Prisma.InputJsonValue },
  });
}

export function serializeSource(source: IntegrationSource & { account?: { label: string } | null }, lang: 'ar' | 'en' = 'ar') {
  return {
    id: source.id,
    type: source.type,
    typeLabel: SOURCE_LABELS[source.type],
    name: source.name,
    status: source.status,
    isActive: source.isActive,
    speed: SOURCE_SPEED[source.type],
    pollIntervalSec: source.pollIntervalSec,
    account: source.account ? { label: source.account.label } : null,
    config: source.config,
    mapping: source.mapping,
    importExisting: source.importExisting,
    consentRequired: source.consentRequired,
    leadCount: source.leadCount,
    lastSyncAt: source.lastSyncAt,
    lastLeadAt: source.lastLeadAt,
    lastError: source.lastErrorCode
      ? { code: source.lastErrorCode, message: describeCode(source.lastErrorCode, lang), at: source.lastErrorAt }
      : null,
    createdAt: source.createdAt,
  };
}

export async function createSource(params: {
  type: LeadSourceType;
  name: string;
  teamId?: string | null;
  accountId?: string | null;
  config?: Record<string, unknown> | null;
  mapping?: Record<string, string> | null;
  importExisting?: boolean;
  consentRequired?: boolean;
  pollIntervalSec?: number;
  userId?: string | null;
}) {
  const needsSecret = WEBHOOK_SOURCE_TYPES.includes(params.type) || PUSH_SOURCE_TYPES.includes(params.type);
  const source = await prisma.integrationSource.create({
    data: {
      type: params.type,
      name: params.name.trim().slice(0, 120) || SOURCE_LABELS[params.type],
      teamId: params.teamId ?? null,
      accountId: params.accountId ?? null,
      config: (params.config ?? undefined) as Prisma.InputJsonValue | undefined,
      mapping: (params.mapping ?? undefined) as Prisma.InputJsonValue | undefined,
      importExisting: params.importExisting ?? false,
      consentRequired: params.consentRequired ?? false,
      pollIntervalSec: Math.min(Math.max(params.pollIntervalSec ?? 300, 60), 3600),
      publicKey: randomToken(12),
      secretEnc: needsSecret ? encryptSecret(randomToken(24)) : null,
      createdById: params.userId ?? null,
    },
  });
  await logSource(source.id, 'CONNECTED');
  await audit(params.userId, 'integration.connect', source.id, { type: source.type, name: source.name });
  return source;
}

export async function getSourceOr404(id: string) {
  const source = await prisma.integrationSource.findUnique({ where: { id }, include: { account: { select: { label: true } } } });
  if (!source) throw new HttpError(404, 'Source not found');
  return source;
}

export async function disconnectSource(id: string, userId?: string | null) {
  const source = await getSourceOr404(id);
  await prisma.integrationSource.update({ where: { id }, data: { status: 'DISCONNECTED', isActive: false } });
  await logSource(id, 'DISCONNECTED');
  await audit(userId, 'integration.disconnect', id, { type: source.type, name: source.name });
}

export async function reconnectSource(id: string, userId?: string | null) {
  const source = await getSourceOr404(id);
  await prisma.integrationSource.update({
    where: { id },
    data: { status: 'CONNECTED', isActive: true, lastErrorCode: null, lastErrorAt: null },
  });
  await logSource(id, 'RECONNECTED');
  await audit(userId, 'integration.reconnect', id, { type: source.type, name: source.name });
}

/** New secret: the old URL stops working immediately. */
export async function rotateSecret(id: string, userId?: string | null) {
  const source = await getSourceOr404(id);
  if (!WEBHOOK_SOURCE_TYPES.includes(source.type) && !PUSH_SOURCE_TYPES.includes(source.type)) {
    throw new HttpError(400, 'This source has no webhook URL');
  }
  const updated = await prisma.integrationSource.update({ where: { id }, data: { secretEnc: encryptSecret(randomToken(24)) } });
  await audit(userId, 'integration.rotate_secret', id, { type: source.type });
  return updated;
}

/** Mark a source as needing attention with a human-readable reason. */
export async function flagSource(id: string, code: IntegrationCode, details?: Record<string, unknown>) {
  await prisma.integrationSource.update({
    where: { id },
    data: { status: 'NEEDS_ATTENTION', lastErrorCode: code, lastErrorAt: new Date() },
  });
  await logSource(id, code, 'ERROR', details);
}
