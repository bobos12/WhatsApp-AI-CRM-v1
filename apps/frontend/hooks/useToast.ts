'use client';

import { create } from 'zustand';

export type ToastType = 'success' | 'error' | 'info' | 'warning' | 'message';

export interface ToastOptions {
  /** Bold heading rendered above the message (e.g. a contact name). */
  title?: string;
  /** When set, the toast is clickable and navigates here on click. */
  href?: string;
  /** Auto-dismiss after this many ms of being on screen (default 4500). */
  duration?: number;
}

export interface Toast extends ToastOptions {
  id: string;
  message: string;
  type: ToastType;
  /** Bumped when an identical toast is raised again: restarts its countdown. */
  rev: number;
}

interface ToastStore {
  toasts: Toast[];
  add: (message: string, type?: ToastType, opts?: ToastOptions) => string;
  remove: (id: string) => void;
}

/** Most toasts stay on screen; a stuck one is still impossible. */
const SAFETY_MS = 20_000;

export const useToastStore = create<ToastStore>((set, get) => ({
  toasts: [],
  add: (message, type = 'info', opts) => {
    // The same message again (a double tap, a burst of identical errors) is one
    // toast with a fresh countdown, not a pile.
    const dupe = get().toasts.find((t) => t.message === message && t.type === type && t.title === opts?.title);
    if (dupe) {
      set((s) => ({ toasts: s.toasts.map((t) => (t.id === dupe.id ? { ...t, rev: t.rev + 1 } : t)) }));
      return dupe.id;
    }
    const id = Math.random().toString(36).slice(2, 9);
    set((s) => ({ toasts: [...s.toasts, { id, message, type, rev: 0, ...opts }] }));
    // The Toaster times each toast while it is visible (and pauses on hover);
    // this only guarantees nothing outlives a missing Toaster.
    setTimeout(() => {
      if (get().toasts.some((t) => t.id === id)) set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, (opts?.duration ?? 4500) + SAFETY_MS);
    return id;
  },
  remove: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

export function useToast() {
  const { add } = useToastStore();
  return {
    success: (msg: string) => add(msg, 'success'),
    error:   (msg: string) => add(msg, 'error'),
    info:    (msg: string) => add(msg, 'info'),
    warning: (msg: string) => add(msg, 'warning'),
    message: (msg: string, opts?: ToastOptions) => add(msg, 'message', opts),
  };
}
