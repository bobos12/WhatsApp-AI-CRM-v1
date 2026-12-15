-- Track bot vs human replies per conversation, to flag chats only the bot has handled.
ALTER TABLE "Conversation" ADD COLUMN "botReplyCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Conversation" ADD COLUMN "lastHumanReplyAt" TIMESTAMP(3);
ALTER TABLE "Conversation" ADD COLUMN "botReviewedAt" TIMESTAMP(3);

-- Older messages don't record who sent them. Replying from the inbox assigns the
-- chat to the sender, so treat assigned chats with outgoing messages as already
-- handled by a person rather than risk labelling them bot-only.
UPDATE "Conversation" c
SET "lastHumanReplyAt" = COALESCE(c."lastMessageAt", CURRENT_TIMESTAMP)
WHERE c."assignedTo" IS NOT NULL
  AND EXISTS (SELECT 1 FROM "Message" m WHERE m."conversationId" = c."id" AND m."fromMe" = true);
