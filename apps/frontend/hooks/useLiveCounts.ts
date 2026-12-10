'use client';

import { useStatsStore } from '../stores/stats-store';

/**
 * The inbox badge for the sidebar / bottom nav / mobile drawer: how many chats
 * hold messages nobody has opened, as WhatsApp counts its Chats tab. It used to
 * count every OPEN conversation, read or not, so it sat at 99+ with the inbox
 * fully read.
 *
 * Reads the shared stats store rather than fetching: `RealtimeProvider` drives
 * the refresh once for the whole shell, and reading a chat (a
 * `conversation:updated`) refreshes it.
 *
 * Null means "not answered yet", which the badges render as nothing at all.
 */
export function useLiveCounts() {
  const unreadChats = useStatsStore((s) => s.overview?.unreadConversations ?? null);
  const loaded = useStatsStore((s) => s.loaded.overview);

  return { unreadChats: loaded ? unreadChats : null };
}
