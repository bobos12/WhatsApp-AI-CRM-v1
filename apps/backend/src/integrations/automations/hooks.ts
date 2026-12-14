import { getTenantId } from '../../lib/tenant-context';
import { logger } from '../../lib/logger';

/**
 * The small surface the rest of the CRM calls to tell automations something
 * happened. Each is fire-and-forget and never throws into its caller: an
 * automation problem must not cost an inbound message or a lead analysis.
 * The engine is imported lazily, so these modules stay free of import cycles.
 */

function safely(name: string, fn: () => Promise<void>) {
  void fn().catch((error) => logger.warn(`automation.hook_${name}_failed`, { error: error instanceof Error ? error.message : String(error) }));
}

export function automationOnInbound(input: {
  contactId: string;
  conversationId: string;
  messageId: string;
  text: string;
  isFirstMessage: boolean;
}) {
  const tenantId = getTenantId();
  if (!tenantId) return;
  safely('inbound', async () => {
    const { emitAutomationEvent, cancelWaitingRunsOnReply } = await import('./engine');
    await cancelWaitingRunsOnReply(input.contactId);
    emitAutomationEvent({
      tenantId,
      type: 'message.received',
      key: `msg:${input.messageId}`,
      contactId: input.contactId,
      conversationId: input.conversationId,
      data: { text: input.text.slice(0, 2000), isFirstMessage: input.isFirstMessage },
    });
  });
}

export function automationOnLeadAnalyzed(input: {
  contactId: string;
  conversationId: string;
  statusEventId: string | null;
  status: string;
  fromStatus: string | null;
  score: number;
  previousScore: number;
  analyzedAt: Date;
}) {
  const tenantId = getTenantId();
  if (!tenantId) return;
  safely('lead', async () => {
    const { emitAutomationEvent } = await import('./engine');
    if (input.statusEventId) {
      emitAutomationEvent({
        tenantId,
        type: 'lead.status_changed',
        key: `status:${input.statusEventId}`,
        contactId: input.contactId,
        conversationId: input.conversationId,
        data: { status: input.status, fromStatus: input.fromStatus, score: input.score },
      });
    }
    if (input.score > input.previousScore) {
      emitAutomationEvent({
        tenantId,
        type: 'lead.score_reached',
        key: `score:${input.contactId}:${input.analyzedAt.getTime()}`,
        contactId: input.contactId,
        conversationId: input.conversationId,
        data: { score: input.score, previousScore: input.previousScore, status: input.status },
      });
    }
  });
}

/** A person tagged a contact by hand. Bulk imports deliberately do not trigger. */
export function automationOnTagAdded(contactId: string, tagId: string) {
  const tenantId = getTenantId();
  if (!tenantId) return;
  safely('tag', async () => {
    const [{ emitAutomationEvent }, { prisma }] = await Promise.all([import('./engine'), import('../../lib/prisma')]);
    const tag = await prisma.tag.findUnique({ where: { id: tagId }, select: { name: true } });
    if (!tag) return;
    emitAutomationEvent({
      tenantId,
      type: 'tag.added',
      key: `tag:${contactId}:${tagId}:${Date.now()}`,
      contactId,
      data: { tag: tag.name },
    });
  });
}
