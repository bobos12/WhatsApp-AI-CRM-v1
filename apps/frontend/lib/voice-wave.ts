'use client';

import { useEffect, useSyncExternalStore } from 'react';

/** The shape of a voice note: peaks (0..1) and its real length in seconds. */
export interface VoiceWave {
  peaks: number[];
  duration: number;
}

const STORE_KEY = 'vn-waves';
const STORE_MAX = 300;
const PEAKS = 64;
const MAX_PARALLEL = 2;

/** null = tried and could not be read (no CORS, unsupported codec…). */
const waves = new Map<string, VoiceWave | null>();
const pending = new Set<string>();
const queue: string[] = [];
const listeners = new Set<() => void>();
let running = 0;
let hydrated = false;

function hydrate() {
  if (hydrated || typeof window === 'undefined') return;
  hydrated = true;
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? '[]') as Array<[string, number, string]>;
    for (const [src, duration, packed] of saved) {
      waves.set(src, { duration, peaks: [...packed].map((c) => parseInt(c, 36) / 35) });
    }
  } catch { /* a broken cache only costs a re-read */ }
}

function persist() {
  try {
    const rows = [...waves.entries()]
      .filter((e): e is [string, VoiceWave] => !!e[1] && !e[0].startsWith('blob:'))
      .slice(-STORE_MAX)
      .map(([src, w]) => [src, Math.round(w.duration * 10) / 10, w.peaks.map((p) => Math.round(p * 35).toString(36)).join('')]);
    localStorage.setItem(STORE_KEY, JSON.stringify(rows));
  } catch { /* storage full or blocked */ }
}

async function decode(data: ArrayBuffer): Promise<AudioBuffer> {
  // A low rate keeps a long note small in memory; older Safari only takes 44.1k.
  let ctx: OfflineAudioContext;
  try { ctx = new OfflineAudioContext(1, 1, 8000); } catch { ctx = new OfflineAudioContext(1, 1, 44100); }
  return ctx.decodeAudioData(data);
}

function toPeaks(buffer: AudioBuffer): number[] {
  const data = buffer.getChannelData(0);
  const size = Math.max(1, Math.floor(data.length / PEAKS));
  const raw = Array.from({ length: PEAKS }, (_, i) => {
    let sum = 0;
    const end = Math.min(data.length, (i + 1) * size);
    for (let j = i * size; j < end; j++) sum += data[j] * data[j];
    return Math.sqrt(sum / size);
  });
  const top = Math.max(...raw);
  return top > 0 ? raw.map((v) => Math.pow(v / top, 0.8)) : raw.map(() => 0);
}

function pump() {
  while (running < MAX_PARALLEL && queue.length) {
    const src = queue.shift()!;
    running++;
    void (async () => {
      try {
        const res = await fetch(src);
        if (!res.ok) throw new Error('voice_fetch_failed');
        const buffer = await decode(await res.arrayBuffer());
        waves.set(src, { peaks: toPeaks(buffer), duration: buffer.duration });
        persist();
      } catch {
        waves.set(src, null);
      } finally {
        running--;
        pending.delete(src);
        listeners.forEach((fn) => fn());
        pump();
      }
    })();
  }
}

function request(src: string) {
  if (waves.has(src) || pending.has(src)) return;
  pending.add(src);
  queue.push(src);
  pump();
}

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

/** undefined = not read yet, null = can't be read. Reads the file once `load` is true. */
export function useVoiceWave(src: string | null | undefined, load: boolean): VoiceWave | null | undefined {
  const wave = useSyncExternalStore(
    subscribe,
    () => { hydrate(); return src ? waves.get(src) : undefined; },
    () => undefined,
  );
  useEffect(() => { if (src && load) request(src); }, [src, load]);
  return wave;
}

// ── Which received notes have been listened to (blue, as on WhatsApp) ────────

const PLAYED_KEY = 'vn-played';

export function wasPlayed(id: string): boolean {
  try { return (JSON.parse(localStorage.getItem(PLAYED_KEY) ?? '[]') as string[]).includes(id); } catch { return false; }
}

export function rememberPlayed(id: string) {
  try {
    const ids = JSON.parse(localStorage.getItem(PLAYED_KEY) ?? '[]') as string[];
    if (!ids.includes(id)) localStorage.setItem(PLAYED_KEY, JSON.stringify([...ids, id].slice(-1000)));
  } catch { /* storage blocked */ }
}
