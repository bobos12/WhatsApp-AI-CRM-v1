-- Handoff state, crash-safe pending replies, and which messages the bot has dealt with.
ALTER TABLE "Conversation" ADD COLUMN "handoffAt" TIMESTAMP(3);
ALTER TABLE "Conversation" ADD COLUMN "botPendingAt" TIMESTAMP(3);
ALTER TABLE "Conversation" ADD COLUMN "botHandledSeq" DOUBLE PRECISION;
CREATE INDEX "Conversation_botPendingAt_idx" ON "Conversation"("botPendingAt");

-- Notes written by the AI have no author; its handoff summary is pinned.
ALTER TABLE "InternalNote" ALTER COLUMN "authorId" DROP NOT NULL;
ALTER TABLE "InternalNote" ADD COLUMN "isPinned" BOOLEAN NOT NULL DEFAULT false;

-- One row per bot turn: what was sent, by which model, or why nothing was.
CREATE TABLE "BotReplyLog" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT,
    "conversationId" TEXT NOT NULL,
    "messageExternalId" TEXT,
    "outcome" TEXT NOT NULL,
    "reason" TEXT,
    "provider" TEXT,
    "model" TEXT,
    "latencyMs" INTEGER,
    "finishReason" TEXT,
    "retries" INTEGER NOT NULL DEFAULT 0,
    "usedFallback" BOOLEAN NOT NULL DEFAULT false,
    "handoff" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BotReplyLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "BotReplyLog_tenantId_idx" ON "BotReplyLog"("tenantId");
CREATE INDEX "BotReplyLog_conversationId_createdAt_idx" ON "BotReplyLog"("conversationId", "createdAt" DESC);
