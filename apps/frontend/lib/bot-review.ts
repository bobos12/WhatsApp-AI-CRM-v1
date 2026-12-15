export interface BotReviewFields {
  botReplyCount?: number;
  lastHumanReplyAt?: string | null;
  botReviewedAt?: string | null;
}

/** Only the bot has replied in this chat, and nobody has reviewed it yet. */
export const needsBotReview = (c: BotReviewFields) =>
  (c.botReplyCount ?? 0) > 0 && !c.lastHumanReplyAt && !c.botReviewedAt;
