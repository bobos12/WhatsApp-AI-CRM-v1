import { create } from 'zustand';

interface ChatOpenStore {
  isOpen: boolean;
  setOpen: (open: boolean) => void;
  /** Selecting chats: the selection bar takes the bottom nav's place. */
  selecting: boolean;
  setSelecting: (selecting: boolean) => void;
}

export const useChatOpen = create<ChatOpenStore>((set) => ({
  isOpen: false,
  setOpen: (open) => set({ isOpen: open }),
  selecting: false,
  setSelecting: (selecting) => set({ selecting }),
}));
