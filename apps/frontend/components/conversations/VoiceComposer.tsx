'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Trash2, Send, Square, Play, Pause, Loader2, ChevronLeft, Mic } from 'lucide-react';
import { useTranslation } from 'react-i18next';

const BARS = 32;

function fmt(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Live input level from the microphone, as a rolling row of bars. */
function useLevels(stream: MediaStream | null, active: boolean) {
  const [levels, setLevels] = useState<number[]>(() => Array(BARS).fill(0.08));
  useEffect(() => {
    if (!stream || !active) return;
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const data = new Uint8Array(analyser.fftSize);
    let raf = 0;
    let last = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < 75) return;
      last = now;
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) { const v = (data[i] - 128) / 128; sum += v * v; }
      const rms = Math.sqrt(sum / data.length);
      const level = Math.min(1, Math.max(0.08, rms * 4.5));
      setLevels((prev) => [...prev.slice(1), level]);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); source.disconnect(); void ctx.close().catch(() => {}); };
  }, [stream, active]);
  return levels;
}

/**
 * The composer while a voice note is being made, laid out as WhatsApp's:
 * discard on one side, send on the other, the recording in between. Recording
 * shows the live waveform and timer; stopping turns it into a preview that can
 * be played before it is sent.
 */
export default function VoiceComposer({
  recording,
  seconds,
  audio,
  stream,
  sending,
  holdSlide = null,
  cancelAt = 110,
  onDiscard,
  onStop,
  onSend,
}: {
  /** Held mic: how far the finger has slid toward cancel (px), else null. */
  holdSlide?: number | null;
  cancelAt?: number;
  recording: boolean;
  seconds: number;
  audio: File | null;
  stream: MediaStream | null;
  sending: boolean;
  onDiscard: () => void;
  onStop: () => void;
  onSend: () => void;
}) {
  const { t, i18n } = useTranslation('chat');
  const rtl = i18n.language?.startsWith('ar') ?? false;
  const levels = useLevels(stream, recording);

  const url = useMemo(() => (audio ? URL.createObjectURL(audio) : null), [audio]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0);
  const [duration, setDuration] = useState(0);
  // Chrome reports Infinity for a fresh MediaRecorder webm; the timer knows better.
  const total = Number.isFinite(duration) && duration > 0 ? duration : seconds;

  const toggle = () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) void el.play().catch(() => {}); else el.pause();
  };

  const circle = 'press flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors';

  // Held: the finger is on the mic. Show the timer and "slide to cancel",
  // which follows the finger and fades as it nears the cancel point.
  if (recording && holdSlide !== null) {
    const p = Math.min(1, holdSlide / cancelAt);
    return (
      <div className="flex items-center gap-1.5" role="group" aria-label={t('window.recording')}>
        <div className="flex h-10 min-w-0 flex-1 items-center gap-2.5 overflow-hidden rounded-full bg-[rgb(var(--wa-input))] px-3">
          <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden="true">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-60 motion-reduce:animate-none" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-red-500" />
          </span>
          <span dir="ltr" className="w-10 shrink-0 font-mono text-[14px] font-semibold tabular-nums text-ink">{fmt(seconds)}</span>
          <span
            className="ms-auto flex shrink-0 items-center gap-1 text-[14px] text-ink-3"
            style={{ transform: `translateX(${(rtl ? 1 : -1) * holdSlide}px)`, opacity: 1 - p * 0.8 }}
          >
            <ChevronLeft className="h-4 w-4 icon-mirror motion-safe:animate-pulse" aria-hidden="true" />
            {t('composer.slideToCancel')}
          </span>
        </div>
        <span
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-red-500 text-white shadow-pop"
          style={{ transform: `scale(${1.15 - p * 0.15})` }}
          aria-hidden="true"
        >
          <Mic className="h-[22px] w-[22px]" />
        </span>
      </div>
    );
  }

  return (
    <div className="pop-enter flex items-center gap-1.5" role="group" aria-label={recording ? t('window.recording') : t('window.voiceNoteReady')}>
      <button
        type="button"
        onClick={onDiscard}
        className={`${circle} text-ink-3 hover:bg-red-500/10 hover:text-red-600`}
        aria-label={t('composer.cancelRecording')}
        title={t('composer.cancelRecording')}
      >
        <Trash2 className="h-[21px] w-[21px]" strokeWidth={1.9} />
      </button>

      <div className="flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-full border border-black/[0.08] bg-[rgb(var(--wa-input))] px-3 dark:border-transparent">
        {recording ? (
          <>
            <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden="true">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-60 motion-reduce:animate-none" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-red-500" />
            </span>
            <span dir="ltr" className="w-10 shrink-0 font-mono text-[14px] font-semibold tabular-nums text-ink" aria-live="off">{fmt(seconds)}</span>
            <span dir="ltr" className="flex h-6 min-w-0 flex-1 items-center justify-end gap-[2px] overflow-hidden" aria-hidden="true">
              {levels.map((l, i) => (
                <span
                  key={i}
                  className="w-[3px] shrink-0 rounded-full bg-ink-3 transition-[height] duration-75"
                  style={{ height: `${Math.round(l * 100)}%` }}
                />
              ))}
            </span>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={toggle}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-ink"
              aria-label={playing ? t('composer.pauseVoice') : t('composer.playVoice')}
            >
              {playing ? <Pause className="h-[18px] w-[18px]" fill="currentColor" /> : <Play className="h-[18px] w-[18px] icon-mirror" fill="currentColor" />}
            </button>
            <input
              type="range"
              dir="ltr"
              min={0}
              max={Math.max(total, 0.1)}
              step={0.05}
              value={Math.min(pos, total)}
              onChange={(e) => { const el = audioRef.current; if (el) { el.currentTime = Number(e.target.value); setPos(Number(e.target.value)); } }}
              className="h-1 min-w-0 flex-1 cursor-pointer accent-[rgb(var(--wa-badge))]"
              aria-label={t('composer.voicePosition')}
            />
            <span dir="ltr" className="shrink-0 font-mono text-[13px] tabular-nums text-ink-3">{fmt(playing || pos > 0 ? pos : total)}</span>
            {url && (
              <audio
                ref={audioRef}
                src={url}
                preload="metadata"
                onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
                onTimeUpdate={(e) => setPos(e.currentTarget.currentTime)}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onEnded={() => { setPlaying(false); setPos(0); }}
                className="hidden"
              />
            )}
          </>
        )}
      </div>

      {recording && (
        <button
          type="button"
          onClick={onStop}
          className={`${circle} text-red-500 hover:bg-red-500/10`}
          aria-label={t('composer.stopRecording')}
          title={t('composer.stopRecording')}
        >
          <Square className="h-[15px] w-[15px]" fill="currentColor" />
        </button>
      )}

      <button
        type="button"
        onClick={onSend}
        disabled={sending}
        className={`${circle} bg-brand text-brand-fg hover:bg-brand-strong disabled:opacity-70`}
        aria-label={t('composer.sendVoice')}
        title={t('composer.sendVoice')}
      >
        {sending ? <Loader2 className="h-[18px] w-[18px] animate-spin" /> : <Send className="h-[19px] w-[19px] icon-mirror" fill="currentColor" />}
      </button>
    </div>
  );
}
