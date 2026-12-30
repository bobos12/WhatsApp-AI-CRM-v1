import { prisma } from '../lib/prisma';
import { getTenantContext, runWithTenant } from '../lib/tenant-context';
import { normalizePhone } from '../lib/phone';
import { emitRealtime } from '../realtime/socket';
import { notifyConversationAssigned } from '../notifications/events';
import { providerManager } from '../providers/manager';
import { markHumanReplied } from './reply-tracking';
import { assertTeamAccess, type AuthActor } from '../auth/authorize';

// How long a cached profile-picture URL is trusted before we ask the provider
// for a fresh one. WhatsApp CDN URLs are signed and eventually expire, so we
// refresh periodically rather than caching forever (the old behaviour, which
// left broken images once a URL expired).
const AVATAR_TTL_MS = 12 * 60 * 60 * 1000; // 12h

/** A profile-picture lookup is a live round-trip to WhatsApp; never wait long. */
const AVATAR_FETCH_TIMEOUT_MS = 4000;

/** Resolve to null if `promise` has not settled within `ms`. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([
    promise.catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), ms)),
  ]);
}

/**
 * Refresh a contact's cached avatar. Best-effort, runs detached from the request.
 *
 * The attempt timestamp is written even when no picture comes back. That is the
 * whole point: a contact with no profile photo (or a private one) yields null,
 * and if we recorded nothing, `isFresh` stayed false forever and EVERY open paid
 * for another live WhatsApp lookup. Stamping the attempt makes a missing picture
 * as cheap to remember as a present one.
 */
async function refreshContactAvatar(
  contactId: string,
  phone: string,
  customFields: Record<string, unknown>,
): Promise<void> {
  const tenantId = getTenantContext()?.tenantId ?? null;
  try {
    const avatarUrl = await withTimeout(
      providerManager.getProfilePictureUrl(phone),
      AVATAR_FETCH_TIMEOUT_MS,
    );
    const write = async () => {
      await prisma.contact.update({
        where: { id: contactId },
        data: {
          customFields: {
            ...customFields,
            ...(avatarUrl ? { avatarUrl } : {}),
            avatarUrlAt: Date.now(),
          },
        },
      });
    };
    // Re-enter the originating tenant's scope: this continues after the request
    // has returned, and `Contact` is tenant-guarded.
    await (tenantId ? runWithTenant(tenantId, write) : write());
  } catch {
    // Cosmetic data — a failed refresh must never surface to the caller.
  }
}

export async function enrichContactAvatar(contact: any) {
  if (!contact?.id) return contact;
  const customFields = (contact.customFields as Record<string, unknown> | null | undefined) || {};
  const fetchedAt = typeof customFields.avatarUrlAt === 'number' ? customFields.avatarUrlAt : 0;
  // Fresh means "checked recently", photo or not — Meta never returns one, so
  // requiring a URL here re-wrote the contact on every chat open.
  const isFresh = Date.now() - fetchedAt < AVATAR_TTL_MS;
  if (isFresh) return contact;

  // Refresh in the BACKGROUND and return immediately.
  //
  // This used to be awaited on the critical path of opening a conversation — an
  // un-timed network call to WhatsApp — so a chat could not render until the
  // provider answered. For a contact with no profile picture nothing was ever
  // cached, so the full cost was paid on every single open. That is the "some
  // contacts take forever to load" symptom.
  //
  // An avatar is decoration: showing a slightly stale one (or none) while the
  // fresh one lands on the next open is a far better trade than stalling the
  // chat behind it.
  void refreshContactAvatar(contact.id, contact.phone, customFields);
  return contact;
}

export async function logActivity(
  action: string,
  resource: string,
  details?: Record<string, unknown>,
  userId?: string,
) {
  await prisma.auditLog.create({
    data: { action, resource, details: (details ?? {}) as any, userId: userId ?? null },
  });
}

type ConversationFilters = {
  status?: string;
  search?: string;
  assignedTo?: string;
  teamId?: string;
  view?: 'all' | 'mine' | 'my-team' | 'unassigned' | 'closed';
  currentUserId?: string;
  currentUserTeamId?: string;
  limit?: number;
};

/**
 * Give each reply the message it quotes when that message is older than the
 * page, so the chat can show it without loading the history in between.
 */
async function attachQuoted<T extends { id: string; replyToId: string | null; replyToBody: string | null }>(conversationId: string, items: T[]) {
  const here = new Set(items.map((m) => m.id));

  // Replies whose original wasn't matched on arrival still carry WhatsApp's id for it.
  const unmatched = items.filter((m) => !m.replyToId && m.replyToBody !== null).map((m) => m.id);
  const context = new Map<string, { id?: string; from?: string }>();
  if (unmatched.length) {
    const rows = await prisma.message.findMany({ where: { id: { in: unmatched } }, select: { id: true, raw: true } });
    for (const r of rows) {
      const c = (r.raw as { context?: { id?: string; from?: string } } | null)?.context;
      if (c?.id) context.set(r.id, c);
    }
  }

  const ids = [...new Set(items.map((m) => m.replyToId).filter((id): id is string => !!id && !here.has(id)))];
  const externalIds = [...new Set([...context.values()].map((c) => c.id!))];
  if (!ids.length && !externalIds.length) return items;

  const found = await prisma.message.findMany({
    where: { conversationId, OR: [{ id: { in: ids } }, { externalId: { in: externalIds } }] },
    select: {
      id: true, externalId: true, fromMe: true, direction: true, body: true, type: true, timestamp: true,
      mediaUrl: true, mediaMimeType: true, mediaFileName: true, mediaCaption: true, mediaDuration: true,
      schemaVersion: true, renderable: true,
    },
  });
  const byId = new Map(found.flatMap((m) => [[m.id, m], [m.externalId, m]] as const));
  return items.map((m) => {
    const c = context.get(m.id);
    const quoted = byId.get(m.replyToId ?? c?.id ?? '');
    if (quoted) return { ...m, quoted };
    return c?.from ? { ...m, quotedFrom: c.from } : m;
  });
}

export class ConversationsService {
  static async getConversations(filters?: ConversationFilters) {
    const where: any = { isGroup: false };

    if (filters?.view) {
      switch (filters.view) {
        case 'mine':
          where.assignedTo = filters.currentUserId;
          break;
        case 'my-team':
          if (filters.currentUserTeamId) where.assignedTeamId = filters.currentUserTeamId;
          break;
        case 'unassigned':
          where.assignedTo = null;
          where.assignedTeamId = null;
          break;
        case 'closed':
          where.status = { in: ['RESOLVED', 'ARCHIVED'] };
          break;
      }
    }

    if (filters?.status && filters.view !== 'closed') {
      where.status = filters.status;
    }

    if (filters?.search) {
      where.contact = {
        is: {
          OR: [
            { name: { contains: filters.search, mode: 'insensitive' } },
            { phone: { contains: filters.search } },
          ],
        },
      };
    }

    if (filters?.assignedTo) where.assignedTo = filters.assignedTo;
    if (filters?.teamId) where.teamId = filters.teamId;

    const take = Math.min(filters?.limit ?? 100, 200);

    const conversations = await prisma.conversation.findMany({
      include: {
        contact: {
          include: {
            contactTags: { include: { tag: true } },
          },
        },
        assignedUser: { select: { id: true, name: true, email: true, role: true } },
        assignedTeam: { select: { id: true, name: true } },
        messages: { orderBy: { timestamp: 'desc' }, take: 1 },
      },
      orderBy: [
        { isPinned: 'desc' },
        { lastMessageAt: 'desc' },
      ],
      where,
      take,
    });

    const deduped = new Map<string, (typeof conversations)[number]>();
    for (const conv of conversations) {
      const existing = deduped.get(conv.contactId);
      if (!existing) { deduped.set(conv.contactId, conv); continue; }
      const existingTime = existing.lastMessageAt ? new Date(existing.lastMessageAt).getTime() : 0;
      const currentTime = conv.lastMessageAt ? new Date(conv.lastMessageAt).getTime() : 0;
      if (currentTime >= existingTime) deduped.set(conv.contactId, conv);
    }

    // Avatar URLs are already stored in contact.customFields.avatarUrl from
    // previous fetches. The single-conversation path (getConversation) refreshes
    // stale avatars when a chat is opened — no provider calls needed here.
    return [...deduped.values()];
  }

  static async getConversation(id: string) {
    const conversation = await prisma.conversation.findUnique({
      where: { id },
      include: {
        contact: true,
        assignedUser: { select: { id: true, name: true, email: true, role: true } },
        assignedTeam: { select: { id: true, name: true } },
        messages: {
          orderBy: { timestamp: 'desc' },
          take: 50,
          include: {
            reactions: { include: { user: { select: { id: true, name: true } } } },
          },
        },
      },
    });
    if (conversation?.contact) {
      conversation.contact = await enrichContactAvatar(conversation.contact);
    }
    if (conversation?.messages) {
      (conversation.messages as any[]).reverse();
    }
    return conversation;
  }

  static async getMessages(conversationId: string, cursor?: string, limit = 50) {
    const take = Math.min(limit, 100);
    const messages = await prisma.message.findMany({
      where: { conversationId },
      orderBy: { timestamp: 'desc' },
      take: take + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      include: {
        reactions: { include: { user: { select: { id: true, name: true } } } },
      },
    });

    const hasMore = messages.length > take;
    const items = hasMore ? messages.slice(0, take) : messages;
    // Return in ascending order for chat display
    items.reverse();

    return {
      messages: await attachQuoted(conversationId, items),
      nextCursor: hasMore ? messages[take - 1].id : null,
      hasMore,
    };
  }

  static async updateConversationStatus(id: string, status: string, userId?: string) {
    const conversation = await prisma.conversation.findUnique({ where: { id } });
    if (!conversation) throw new Error('Conversation not found');
    const updated = await prisma.conversation.update({
      where: { id },
      data: { status: status as any },
    });
    emitRealtime('conversation:updated', { conversationId: updated.id, status: updated.status }, conversation.teamId);
    await logActivity('status_change', 'conversation', { conversationId: id, status }, userId);
    return updated;
  }

  static async assignConversation(id: string, agentId: string | null, userId?: string) {
    const conversation = await prisma.conversation.findUnique({ where: { id } });
    if (!conversation) throw new Error('Conversation not found');
    const updated = await prisma.conversation.update({
      where: { id },
      data: { assignedTo: agentId },
      include: { assignedUser: { select: { id: true, name: true, email: true } } },
    });
    emitRealtime('conversation:updated', {
      conversationId: updated.id,
      assignedTo: agentId,
      assignedUser: updated.assignedUser,
    }, conversation.teamId);
    await logActivity('assign_user', 'conversation', { conversationId: id, agentId }, userId);
    if (agentId && agentId !== conversation.assignedTo) {
      void notifyConversationAssigned({ conversationId: id, assigneeId: agentId, actorId: userId ?? null });
    }
    return updated;
  }

  static async assignTeam(id: string, teamId: string | null, userId?: string) {
    const conversation = await prisma.conversation.findUnique({ where: { id } });
    if (!conversation) throw new Error('Conversation not found');
    const team = teamId
      ? await prisma.team.findUnique({ where: { id: teamId }, select: { id: true, name: true } })
      : null;
    const updated = await prisma.conversation.update({
      where: { id },
      data: { assignedTeamId: teamId },
    });
    emitRealtime('conversation:updated', {
      conversationId: updated.id,
      assignedTeamId: teamId,
      assignedTeam: team,
    }, conversation.teamId);
    await logActivity('assign_team', 'conversation', { conversationId: id, teamId }, userId);
    return { ...updated, assignedTeam: team };
  }

  static async updatePipeline(id: string, pipeline: string | null, userId?: string) {
    const conversation = await prisma.conversation.findUnique({ where: { id } });
    if (!conversation) throw new Error('Conversation not found');
    const updated = await prisma.conversation.update({
      where: { id },
      data: { pipeline: pipeline as any },
    });
    emitRealtime('conversation:updated', {
      conversationId: updated.id,
      pipeline: updated.pipeline,
    }, conversation.teamId);
    await logActivity('pipeline_change', 'conversation', { conversationId: id, pipeline }, userId);
    return updated;
  }

  static async markAsRead(id: string) {
    const conversation = await prisma.conversation.findUnique({ where: { id } });
    if (!conversation) throw new Error('Conversation not found');
    if (conversation.unreadCount === 0) return conversation;
    const updated = await prisma.conversation.update({
      where: { id },
      data: { unreadCount: 0 },
    });
    emitRealtime('conversation:updated', { conversationId: updated.id, unreadCount: 0 }, conversation.teamId);
    return updated;
  }

  /**
   * Delete a chat, as WhatsApp's "Delete chat" does: the thread and its
   * messages go, the contact stays. If the customer writes again a fresh chat
   * opens. Tasks keep existing (their link nulls out); notifications about the
   * chat are dropped so nobody is sent into a conversation that is gone.
   */
  static async deleteConversation(id: string, actor: AuthActor) {
    const conversation = await prisma.conversation.findUnique({
      where: { id },
      select: { id: true, teamId: true, contactId: true },
    });
    if (!conversation) return null;
    assertTeamAccess(actor, conversation);
    await prisma.$transaction(async (tx) => {
      await tx.internalNote.deleteMany({ where: { conversationId: id } });
      await tx.botReplyLog.deleteMany({ where: { conversationId: id } });
      await tx.message.deleteMany({ where: { conversationId: id } });
      await tx.notification.deleteMany({ where: { conversationId: id } });
      await tx.conversation.delete({ where: { id } });
    });
    emitRealtime('conversation:deleted', { conversationId: id }, conversation.teamId);
    await logActivity('conversation_deleted', 'conversation', { conversationId: id, contactId: conversation.contactId }, actor.id).catch(() => {});
    return conversation;
  }

  /** Delete several chats at once (multi-select). Same rules as one. */
  static async deleteConversations(ids: string[], actor: AuthActor) {
    const found = await prisma.conversation.findMany({
      where: { id: { in: ids } },
      select: { id: true, teamId: true, contactId: true },
    });
    if (found.length === 0) return [];
    for (const c of found) assertTeamAccess(actor, c);
    const foundIds = found.map((c) => c.id);
    await prisma.$transaction(async (tx) => {
      await tx.internalNote.deleteMany({ where: { conversationId: { in: foundIds } } });
      await tx.botReplyLog.deleteMany({ where: { conversationId: { in: foundIds } } });
      await tx.message.deleteMany({ where: { conversationId: { in: foundIds } } });
      await tx.notification.deleteMany({ where: { conversationId: { in: foundIds } } });
      await tx.conversation.deleteMany({ where: { id: { in: foundIds } } });
    });
    for (const c of found) emitRealtime('conversation:deleted', { conversationId: c.id }, c.teamId);
    await logActivity('conversations_deleted', 'conversation', { count: found.length, conversationIds: foundIds }, actor.id).catch(() => {});
    return found;
  }

  /**
   * Delete messages from a chat in the CRM ("delete for me": the Cloud API has
   * no way to unsend). The chat preview falls back to the newest message left.
   */
  static async deleteMessages(conversationId: string, messageIds: string[], userId?: string) {
    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { id: true, teamId: true },
    });
    if (!conversation) return null;
    const found = await prisma.message.findMany({
      where: { id: { in: messageIds }, conversationId },
      select: { id: true },
    });
    const ids = found.map((m) => m.id);
    if (ids.length === 0) return { conversationId, deleted: [] as string[], lastMessagePreview: undefined };

    await prisma.message.deleteMany({ where: { id: { in: ids } } });

    const latest = await prisma.message.findFirst({
      where: { conversationId },
      orderBy: { timestamp: 'desc' },
      select: { body: true, mediaCaption: true, type: true },
    });
    const TYPE_LABEL: Record<string, string> = {
      IMAGE: '📷 Photo', VIDEO: '🎥 Video', AUDIO: '🎤 Voice message', DOCUMENT: '📄 Document', STICKER: 'Sticker', LOCATION: '📍 Location',
    };
    const preview = latest
      ? (latest.body?.trim() || latest.mediaCaption?.trim() || TYPE_LABEL[String(latest.type)] || 'Message')
      : null;
    await prisma.conversation.update({
      where: { id: conversationId },
      data: { lastMessage: preview, lastMessagePreview: preview },
    });

    emitRealtime('message:deleted', { conversationId, messageIds: ids }, conversation.teamId);
    emitRealtime('conversation:updated', { conversationId, lastMessagePreview: preview }, conversation.teamId);
    await logActivity('messages_deleted', 'conversation', { conversationId, count: ids.length }, userId).catch(() => {});
    return { conversationId, deleted: ids, lastMessagePreview: preview };
  }

  /** Mark several chats read (multi-select). */
  static async markManyAsRead(ids: string[]) {
    const rows = await prisma.conversation.findMany({
      where: { id: { in: ids }, unreadCount: { gt: 0 } },
      select: { id: true, teamId: true },
    });
    if (rows.length === 0) return [];
    await prisma.conversation.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { unreadCount: 0 } });
    for (const r of rows) emitRealtime('conversation:updated', { conversationId: r.id, unreadCount: 0 }, r.teamId);
    return rows.map((r) => r.id);
  }

  /**
   * Mark every chat read in one go — including older duplicate threads the list
   * folds away per contact, which otherwise kept the inbox badge up with
   * nothing visible to open.
   */
  static async markAllAsRead(userId?: string) {
    const { count } = await prisma.conversation.updateMany({
      where: { isGroup: false, unreadCount: { gt: 0 } },
      data: { unreadCount: 0 },
    });
    emitRealtime('conversations:read-all', { count });
    if (userId) await logActivity('conversations_read_all', 'conversation', { count }, userId).catch(() => {});
    return count;
  }

  static async pinConversation(id: string, isPinned: boolean) {
    const conversation = await prisma.conversation.findUnique({ where: { id } });
    if (!conversation) throw new Error('Conversation not found');
    const updated = await prisma.conversation.update({
      where: { id },
      data: { isPinned },
    });
    emitRealtime('conversation:updated', { conversationId: id, isPinned }, conversation.teamId);
    return updated;
  }

  static async snoozeConversation(id: string, snoozedUntil: Date | null) {
    const conversation = await prisma.conversation.findUnique({ where: { id } });
    if (!conversation) throw new Error('Conversation not found');
    const updated = await prisma.conversation.update({
      where: { id },
      data: {
        snoozedUntil,
        // When snoozed, move to ON_HOLD; when unsnoozing, restore to OPEN
        status: snoozedUntil ? ('ON_HOLD' as any) : ('OPEN' as any),
      },
    });
    emitRealtime('conversation:updated', {
      conversationId: id,
      snoozedUntil: snoozedUntil?.toISOString() ?? null,
      status: updated.status,
    }, conversation.teamId);
    return updated;
  }

  static async sendReply(
    conversationId: string,
    message: string,
    contactId?: string,
    media?: {
      mediaBuffer?: Buffer;
      mediaMimeType?: string;
      mediaFileName?: string;
      mediaCaption?: string;
      mediaDuration?: number;
      mediaUrl?: string;
      mediaIsVoiceNote?: boolean;
    },
    replyTo?: { replyToId?: string; replyToBody?: string },
    clientId?: string,
    agentId?: string,
    /**
     * Send an approved template instead of free-form text. On the Cloud API this
     * is how an agent reopens a conversation whose 24h window has closed — the
     * only content Meta will deliver at that point.
     */
    template?: import('../providers/types').OutboundTemplate,
  ) {
    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      include: { contact: true },
    });
    if (!conversation) throw new Error('Conversation not found');

    const resolvedContact = contactId
      ? await prisma.contact.findUnique({ where: { id: contactId } })
      : conversation.contact;
    if (!resolvedContact) throw new Error('Contact not found');

    const exactPhone = normalizePhone(resolvedContact.phone);
    if (!exactPhone) throw new Error('Invalid contact phone number');

    // Refuse a send the provider is certain to reject, and say why in terms the
    // agent can act on. Without this the failure surfaces as an opaque Meta
    // error code after a wasted round trip — and on the Cloud API a closed
    // window is an ordinary daily occurrence, not an edge case.
    const { assertCanSend } = await import('../messaging/send-policy');
    await assertCanSend({
      conversationId,
      kind: template ? 'template' : 'text',
      lastInboundAt: conversation.lastInboundAt,
    });

    const { providerManager: pm } = await import('../providers/manager');
    await pm.sendMessage({
      clientId,
      conversationId,
      phone: exactPhone,
      text: message,
      template,
      media: media?.mediaBuffer
        ? {
            buffer: media.mediaBuffer,
            mimetype: media.mediaMimeType || 'application/octet-stream',
            filename: media.mediaFileName ?? undefined,
            caption: media.mediaCaption ?? undefined,
            duration: media.mediaDuration ?? undefined,
            isVoiceNote: media.mediaIsVoiceNote,
            url: media.mediaUrl ?? undefined,
          }
        : undefined,
      replyTo: replyTo?.replyToId
        ? { id: replyTo.replyToId, body: replyTo.replyToBody || '' }
        : undefined,
    });
    await markHumanReplied(conversationId);

    // Auto-assign to the sending agent if the conversation has no assigned agent
    if (agentId && !conversation.assignedTo) {
      await ConversationsService.assignConversation(conversationId, agentId, agentId);
    }
  }
}
