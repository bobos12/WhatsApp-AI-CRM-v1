import type { LeadStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { getTenantId, requireTenantId } from '../../lib/tenant-context';
import { logger } from '../../lib/logger';
import { emitDataChanged, emitRealtime } from '../../realtime/socket';
import { sendTemplate } from '../../services/template.service';
import { aiConfigService } from '../../services/ai-config.service';
import { getChannel } from '../../providers/channel.service';
import { metaNameOf } from '../../providers/meta/templates';
import { getOrCreateConversationByPhone } from '../../conversations/conversation-resolver';
import { ConversationsService } from '../../conversations/conversations.service';
import { TasksService } from '../../tasks/tasks.service';
import { notificationsService } from '../../notifications/notifications.service';
import { buildPersonalizationVars } from '../../broadcasts/personalization';
import { GoogleError } from '../google/google.client';
import { appendLeadRow, writeBackContact } from '../google/sheets.service';
import type { Action, AutomationEvent, StepResult } from './types';

export interface ActionContext {
  runId: string;
  automationId: string;
  automationName: string;
  stepIndex: number;
  contactId: string;
  event: AutomationEvent;
  /** Emit a follow-on event (tag added, status changed) one level deeper. */
  emit: (event: Omit<AutomationEvent, 'tenantId' | 'depth' | 'originAutomationId'>) => void;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

// ── Shared lookups ────────────────────────────────────────────────────────────

async function loadContact(contactId: string) {
  return prisma.contact.findUnique({
    where: { id: contactId },
    include: {
      qualification: { select: { id: true, status: true, score: true } },
      contactTags: { select: { tag: { select: { name: true } } } },
    },
  });
}
type LoadedContact = NonNullable<Awaited<ReturnType<typeof loadContact>>>;

async function ensureConversation(contact: LoadedContact) {
  const { conversation } = (await getOrCreateConversationByPhone(contact.phone, contact.teamId)) as {
    conversation: { id: string; assignedTo: string | null; teamId: string | null };
  };
  return conversation;
}

/**
 * Personalisation with fallbacks: "{{first_name|عميلنا}}" renders the first
 * name, or "عميلنا" when it is empty. WhatsApp rejects a template whose
 * parameter is blank, so every slot should carry a fallback.
 */
export function fillTokens(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\{\s*([^}|]+?)\s*(?:\|([^}]*))?\}\}/g, (_, key: string, fallback?: string) => {
    const value = vars[key] ?? vars[key.toLowerCase()] ?? '';
    return value.trim() ? value : (fallback ?? '').trim();
  });
}

function varsFor(contact: LoadedContact, event: AutomationEvent): Record<string, string> {
  // Lead fields first (sheet column names), contact data wins collisions.
  return { ...(event.data.fields ?? {}), ...buildPersonalizationVars(contact, contact.phone) };
}

// ── WhatsApp sending discipline ───────────────────────────────────────────────

/** Space automation sends per workspace: never a burst, whatever the backlog. */
const nextSendAt = new Map<string, number>();
async function sendSlot(tenantId: string, gapMs: number) {
  const now = Date.now();
  const at = Math.max(now, nextSendAt.get(tenantId) ?? 0);
  nextSendAt.set(tenantId, at + gapMs);
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
}

const usageCache = new Map<string, { at: number; used: number; limit: number | null }>();
async function dailyRoom(messagingLimit: string | null): Promise<{ used: number; limit: number | null }> {
  const tenantId = requireTenantId();
  const hit = usageCache.get(tenantId);
  if (hit && Date.now() - hit.at < MINUTE) return hit;
  const { dailyUsage } = await import('../../broadcasts/preflight.service');
  const usage = await dailyUsage(messagingLimit);
  const value = { at: Date.now(), used: usage.used, limit: usage.limit };
  usageCache.set(tenantId, value);
  return value;
}

async function isSuppressed(phone: string) {
  const entry = await prisma.suppressionEntry.findFirst({
    where: { phone, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    select: { id: true },
  });
  return Boolean(entry);
}

async function sentRecently(conversationId: string, metaName: string) {
  const hit = await prisma.message.findFirst({
    where: {
      conversationId,
      direction: 'OUTBOUND',
      kind: 'template',
      timestamp: { gt: new Date(Date.now() - 24 * HOUR) },
      content: { path: ['templateName'], equals: metaName },
    },
    select: { id: true },
  });
  return Boolean(hit);
}

async function sendTemplateAction(action: Extract<Action, { type: 'send_template' }>, ctx: ActionContext): Promise<StepResult> {
  const template = await prisma.messageTemplate.findUnique({ where: { id: action.templateId } });
  if (!template) return { kind: 'failed', code: 'TEMPLATE_MISSING' };
  const metaStatus = (template.metaStatus ?? '').toUpperCase();
  if (['REJECTED', 'DISABLED', 'DELETED', 'PAUSED'].includes(metaStatus)) {
    return { kind: 'failed', code: 'TEMPLATE_REJECTED', detail: { template: template.name, reason: template.metaRejectedReason } };
  }
  // Business-initiated messages must be an approved template. A template still
  // in review is waited for, not swapped for free text.
  if (metaStatus !== 'APPROVED' || !template.metaTemplateId) {
    return { kind: 'defer', ms: 30 * MINUTE, code: 'TEMPLATE_PENDING' };
  }

  const contact = await loadContact(ctx.contactId);
  if (!contact) return { kind: 'failed', code: 'CONTACT_GONE' };
  if (contact.marketingOptOut || (await isSuppressed(contact.phone))) return { kind: 'skipped', code: 'OPTED_OUT' };
  if (action.requireConsent && !contact.consentAt) return { kind: 'skipped', code: 'NO_CONSENT' };

  const channel = await getChannel();
  if (!channel.cloud) return { kind: 'defer', ms: HOUR, code: 'WHATSAPP_NOT_CONNECTED' };
  if (channel.restrictedUntil && channel.restrictedUntil > new Date()) {
    return { kind: 'defer', ms: Math.max(channel.restrictedUntil.getTime() - Date.now(), 15 * MINUTE), code: 'CHANNEL_RESTRICTED' };
  }
  const room = await dailyRoom(channel.messagingLimit);
  if (room.limit != null && room.used >= Math.floor(room.limit * 0.95)) {
    return { kind: 'defer', ms: HOUR, code: 'LIMIT_REACHED' };
  }

  const conversation = await ensureConversation(contact);
  if (await sentRecently(conversation.id, metaNameOf(template))) return { kind: 'skipped', code: 'ALREADY_SENT' };

  const vars = varsFor(contact, ctx.event);
  const slots: string[] = Array.isArray(template.variables) ? (template.variables as string[]) : [];
  const values: Record<string, string> = {};
  for (const slot of slots) {
    const pattern = action.variables[slot] ?? `{{${/^\d+$/.test(slot) ? 'first_name' : slot}}}`;
    values[slot] = fillTokens(pattern, vars);
  }
  const blank = slots.filter((slot) => !values[slot]);
  if (blank.length) return { kind: 'failed', code: 'TEMPLATE_VALUE_MISSING', detail: { slots: blank } };

  // A poor quality rating slows sending further instead of stopping it.
  await sendSlot(requireTenantId(), channel.qualityRating === 'RED' ? 8000 : channel.qualityRating === 'YELLOW' ? 3000 : 1500);

  try {
    await sendTemplate(contact.phone, template, values, { conversationId: conversation.id });
    usageCache.delete(requireTenantId());
    return { kind: 'ok', detail: { template: template.name } };
  } catch (error) {
    const code = (error as { code?: string })?.code ?? '';
    const message = error instanceof Error ? error.message : String(error);
    if (code === 'META_RATE_LIMITED') return { kind: 'defer', ms: 15 * MINUTE, code: 'RATE_LIMITED' };
    if (code === 'WARMUP_DAILY_LIMIT') return { kind: 'defer', ms: HOUR, code: 'LIMIT_REACHED' };
    if (code === 'CHANNEL_RESTRICTED' || code === 'META_ACCOUNT_RESTRICTED') return { kind: 'defer', ms: 2 * HOUR, code: 'CHANNEL_RESTRICTED' };
    if (code === 'CLOUD_API_NOT_CONFIGURED' || code === 'META_AUTH') return { kind: 'defer', ms: HOUR, code: 'WHATSAPP_NOT_CONNECTED' };
    if (code === 'META_UNDELIVERABLE') return { kind: 'failed', code: 'NOT_ON_WHATSAPP', detail: { message } };
    if (code === 'META_TEMPLATE_ERROR') return { kind: 'failed', code: 'TEMPLATE_REJECTED', detail: { message } };
    // Anything else may or may not have reached Meta: never resend blindly.
    return { kind: 'failed', code: 'SEND_FAILED', detail: { message } };
  }
}

// ── Conversation actions ──────────────────────────────────────────────────────

async function handToAi(action: Extract<Action, { type: 'hand_to_ai' }>, ctx: ActionContext): Promise<StepResult> {
  const contact = await loadContact(ctx.contactId);
  if (!contact) return { kind: 'failed', code: 'CONTACT_GONE' };
  const conversation = await ensureConversation(contact);
  await prisma.conversation.update({
    where: { id: conversation.id },
    data: { botOverride: true, botPausedUntil: null, handoffAt: null, botGoal: action.goal?.trim() || null },
  });
  emitRealtime('conversation:updated', { conversationId: conversation.id, botOverride: true }, conversation.teamId);
  // The chat is handed over either way; say so when the agent itself is off.
  return (await aiConfigService.load()).enabled ? { kind: 'ok' } : { kind: 'ok', note: 'AI_OFF' };
}

const ASSIGNABLE_ROLES = ['AGENT', 'TEAM_LEAD'] as const;

async function leastBusy(userIds: string[]) {
  if (!userIds.length) return null;
  const counts = await prisma.conversation.groupBy({
    by: ['assignedTo'],
    where: { status: 'OPEN', assignedTo: { in: userIds } },
    _count: { id: true },
  });
  const load = new Map(counts.map((c) => [c.assignedTo as string, c._count.id]));
  const min = Math.min(...userIds.map((id) => load.get(id) ?? 0));
  const tied = userIds.filter((id) => (load.get(id) ?? 0) === min);
  return tied[Math.floor(Math.random() * tied.length)];
}

async function assign(action: Extract<Action, { type: 'assign' }>, ctx: ActionContext): Promise<StepResult> {
  const contact = await loadContact(ctx.contactId);
  if (!contact) return { kind: 'failed', code: 'CONTACT_GONE' };
  const conversation = await ensureConversation(contact);

  if (action.mode === 'user') {
    if (!action.userId) return { kind: 'failed', code: 'FIELD_INVALID' };
    const user = await prisma.user.findUnique({ where: { id: action.userId }, select: { id: true } });
    if (!user) return { kind: 'failed', code: 'USER_GONE' };
    if (conversation.assignedTo !== user.id) await ConversationsService.assignConversation(conversation.id, user.id);
    return { kind: 'ok' };
  }

  if (action.mode === 'team') {
    if (!action.teamId) return { kind: 'failed', code: 'FIELD_INVALID' };
    const team = await prisma.team.findUnique({ where: { id: action.teamId }, select: { id: true } });
    if (!team) return { kind: 'failed', code: 'TEAM_GONE' };
    await ConversationsService.assignTeam(conversation.id, team.id);
  }

  // Round robin (also within the chosen team): the least busy available agent.
  if (conversation.assignedTo) return { kind: 'skipped', code: 'ALREADY_ASSIGNED' };
  const users = await prisma.user.findMany({
    where: { role: { in: [...ASSIGNABLE_ROLES] }, ...(action.teamId ? { teamId: action.teamId } : {}) },
    select: { id: true },
  });
  const pick = await leastBusy(users.map((u) => u.id));
  if (!pick) return { kind: 'skipped', code: 'NO_AGENTS' };
  await ConversationsService.assignConversation(conversation.id, pick);
  return { kind: 'ok' };
}

// ── CRM data actions ──────────────────────────────────────────────────────────

async function addTag(action: Extract<Action, { type: 'add_tag' }>, ctx: ActionContext): Promise<StepResult> {
  const contact = await loadContact(ctx.contactId);
  if (!contact) return { kind: 'failed', code: 'CONTACT_GONE' };
  const name = action.tag.trim();
  const teamId = contact.teamId ?? null;
  let tag = await prisma.tag.findFirst({ where: { teamId, name: { equals: name, mode: 'insensitive' } } });
  if (!tag) {
    tag = await prisma.tag.create({ data: { name, teamId } }).catch(async () =>
      prisma.tag.findFirst({ where: { teamId, name: { equals: name, mode: 'insensitive' } } }),
    );
  }
  if (!tag) return { kind: 'failed', code: 'PROCESSING_FAILED' };
  const existing = await prisma.contactTag.findUnique({ where: { contactId_tagId: { contactId: contact.id, tagId: tag.id } } });
  if (existing) return { kind: 'skipped', code: 'ALREADY_TAGGED' };
  await prisma.contactTag.create({ data: { contactId: contact.id, tagId: tag.id } });
  emitDataChanged('contacts', contact.id);
  ctx.emit({ type: 'tag.added', key: `tag:${contact.id}:${tag.id}:${ctx.runId}`, contactId: contact.id, data: { tag: tag.name } });
  return { kind: 'ok' };
}

async function setStatus(action: Extract<Action, { type: 'set_status' }>, ctx: ActionContext): Promise<StepResult> {
  const contact = await loadContact(ctx.contactId);
  if (!contact) return { kind: 'failed', code: 'CONTACT_GONE' };
  const from = contact.qualification?.status ?? null;
  if (from === action.status) return { kind: 'skipped', code: 'ALREADY_IN_STATUS' };
  const qualification = await prisma.leadQualification.upsert({
    where: { contactId: contact.id },
    create: { contactId: contact.id, teamId: contact.teamId, status: action.status as LeadStatus },
    update: { status: action.status as LeadStatus },
  });
  const event = await prisma.leadStatusEvent.create({
    data: {
      qualificationId: qualification.id,
      contactId: contact.id,
      teamId: contact.teamId,
      fromStatus: from,
      toStatus: action.status as LeadStatus,
      score: qualification.score,
      reason: `Automation: ${ctx.automationName}`.slice(0, 280),
    },
  });
  emitDataChanged('leads', contact.id);
  ctx.emit({
    type: 'lead.status_changed',
    key: `status:${event.id}`,
    contactId: contact.id,
    data: { status: action.status, fromStatus: from },
  });
  return { kind: 'ok' };
}

async function createTask(action: Extract<Action, { type: 'create_task' }>, ctx: ActionContext): Promise<StepResult> {
  const contact = await loadContact(ctx.contactId);
  if (!contact) return { kind: 'failed', code: 'CONTACT_GONE' };
  const conversation = await ensureConversation(contact);
  const assigneeId = action.assignTo === 'user' ? action.userId : conversation.assignedTo ?? undefined;
  await TasksService.createTask({
    title: fillTokens(action.title, varsFor(contact, ctx.event)).slice(0, 200),
    contactId: contact.id,
    conversationId: conversation.id,
    assigneeId,
    teamId: contact.teamId ?? undefined,
    priority: 'HIGH',
    dueDate: action.dueInHours != null ? new Date(Date.now() + action.dueInHours * HOUR) : undefined,
  });
  emitDataChanged('tasks', contact.id);
  return { kind: 'ok' };
}

async function notify(action: Extract<Action, { type: 'notify' }>, ctx: ActionContext): Promise<StepResult> {
  const contact = await loadContact(ctx.contactId);
  if (!contact) return { kind: 'failed', code: 'CONTACT_GONE' };
  const conversation = await ensureConversation(contact);
  let recipients: string[] = [];
  if (action.to === 'user' && action.userId) recipients = [action.userId];
  else if (action.to === 'owner' && conversation.assignedTo) recipients = [conversation.assignedTo];
  if (!recipients.length) {
    const managers = await prisma.user.findMany({ where: { role: { in: ['ADMIN', 'SUPER_ADMIN', 'TEAM_LEAD'] } }, select: { id: true } });
    recipients = managers.map((m) => m.id);
  }
  if (!recipients.length) return { kind: 'skipped', code: 'NO_AGENTS' };
  const who = contact.name?.trim() || contact.phone;
  const custom = action.message ? fillTokens(action.message, varsFor(contact, ctx.event)) : null;
  await notificationsService.notify({
    type: 'REMINDER',
    priority: 'HIGH',
    recipients,
    title: { ar: `${ctx.automationName}: ${who}`, en: `${ctx.automationName}: ${who}` },
    body: custom ? { ar: custom, en: custom } : null,
    contactId: contact.id,
    conversationId: conversation.id,
    teamId: contact.teamId,
    dedupeKey: `automation:${ctx.runId}:${ctx.stepIndex}`,
  });
  return { kind: 'ok' };
}

// ── Google Sheets actions ─────────────────────────────────────────────────────

function sheetFailure(error: unknown): StepResult {
  if (error instanceof GoogleError) {
    if (error.code === 'RATE_LIMITED' || error.code === 'PROVIDER_ERROR') return { kind: 'retry', code: error.code };
    return { kind: 'failed', code: error.code };
  }
  return { kind: 'retry', code: 'PROCESSING_FAILED', detail: { message: error instanceof Error ? error.message : String(error) } };
}

async function updateSheetRow(_action: Action, ctx: ActionContext): Promise<StepResult> {
  try {
    const written = await writeBackContact(ctx.contactId);
    return written ? { kind: 'ok' } : { kind: 'skipped', code: 'NO_SHEET' };
  } catch (error) {
    return sheetFailure(error);
  }
}

async function appendSheetRow(action: Extract<Action, { type: 'append_sheet_row' }>, ctx: ActionContext): Promise<StepResult> {
  // Writing a lead back into the sheet it came from would only duplicate the row.
  if (ctx.event.data.sourceId === action.sourceId) return { kind: 'skipped', code: 'SAME_SHEET' };
  try {
    await appendLeadRow(action.sourceId, ctx.contactId, ctx.event.data.fields ?? {});
    return { kind: 'ok' };
  } catch (error) {
    return sheetFailure(error);
  }
}

// ── Dispatcher ────────────────────────────────────────────────────────────────

/** Steps whose effect cannot be undone or safely repeated (a message). */
export const AT_MOST_ONCE: ReadonlySet<Action['type']> = new Set(['send_template', 'append_sheet_row']);

export async function runAction(action: Action, ctx: ActionContext): Promise<StepResult> {
  try {
    switch (action.type) {
      case 'send_template': return await sendTemplateAction(action, ctx);
      case 'hand_to_ai': return await handToAi(action, ctx);
      case 'assign': return await assign(action, ctx);
      case 'add_tag': return await addTag(action, ctx);
      case 'set_status': return await setStatus(action, ctx);
      case 'create_task': return await createTask(action, ctx);
      case 'notify': return await notify(action, ctx);
      case 'update_sheet_row': return await updateSheetRow(action, ctx);
      case 'append_sheet_row': return await appendSheetRow(action, ctx);
      case 'wait': return { kind: 'wait', ms: action.minutes * MINUTE };
    }
  } catch (error) {
    logger.warn('automation.action_failed', {
      tenantId: getTenantId(),
      runId: ctx.runId,
      type: action.type,
      error: error instanceof Error ? error.message : String(error),
    });
    return { kind: 'retry', code: 'PROCESSING_FAILED', detail: { message: error instanceof Error ? error.message : String(error) } };
  }
}


