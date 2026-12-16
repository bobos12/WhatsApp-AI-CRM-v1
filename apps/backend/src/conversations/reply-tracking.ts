import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { logger } from '../lib/logger';
import { emitRealtime } from '../realtime/socket';

// Who has replied in a chat. The inbox asks for review while botReplyCount > 0
// and both lastHumanReplyAt and botReviewedAt are null.

async function update(conversationId: string, data: Prisma.ConversationUpdateInput) {
  const { teamId, ...fields } = await prisma.conversation.update({
    where: { id: conversationId },
    data,
    select: { teamId: true, botReplyCount: true, lastHumanReplyAt: true, botReviewedAt: true },
  });
  emitRealtime('conversation:updated', { conversationId, ...fields }, teamId);
  return fields;
}

// Called after a message has been sent, so a failure here is logged and never
// reported as a failed send.
async function track(conversationId: string, data: Prisma.ConversationUpdateInput): Promise<void> {
  try {
    await update(conversationId, data);
  } catch (err) {
    logger.warn('conversation.reply_tracking_failed', { conversationId, error: String(err) });
  }
}

export const markBotReplied = (conversationId: string) => track(conversationId, { botReplyCount: { increment: 1 }, botReviewedAt: null });
export async function markHumanReplied(conversationId: string): Promise<void> {
  await track(conversationId, { lastHumanReplyAt: new Date() });
  try {
    const { aiBotService } = await import('../services/ai-bot.service');
    await aiBotService.onHumanReply(conversationId);
  } catch (err) {
    logger.warn('conversation.handoff_release_failed', { conversationId, error: String(err) });
  }
}
/** A team member checked the bot's replies. Throws if it could not be saved. */
export const markBotReviewed = (conversationId: string) => update(conversationId, { botReviewedAt: new Date() });
