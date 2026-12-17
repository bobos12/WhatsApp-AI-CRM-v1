'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import Avatar from '../ui/Avatar';
import { rememberPlayed, useVoiceWave, wasPlayed } from '@/lib/voice-wave';

const SPEEDS = [1, 1.5, 2];
/** The chosen speed carries over to the next note, as on WhatsApp. */
let lastSpeed = 1;
/** Only one note plays at a time. */
let nowPlaying: HTMLAudioElement | null = null;

const BAR_PITCH = 4;
const WAVE_H = 26;

export function formatClock(s: number) {
  const n = Number.isFinite(s) ? Math.max(0, s) : 0;
  return `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, '0')}`;
}

export function MicGlyph({ className = '', outlined = false }: { className?: string; outlined?: boolean }) {
  const d = 'M12 14.5a3.25 3.25 0 0 0 3.25-3.25v-5a3.25 3.25 0 0 0-6.5 0v5A3.25 3.25 0 0 0 12 14.5zm5.6-3.25a.9.9 0 0 0-1.8 0 3.8 3.8 0 0 1-7.6 0 .9.9 0 0 0-1.8 0 5.6 5.6 0 0 0 4.7 5.52v2.08a.9.9 0 0 0 1.8 0v-2.08a5.6 5.6 0 0 0 4.7-5.52z';
  return (
    <svg viewBox="4 1 16 20.5" className={className} aria-hidden="true">
      {outlined && <path d={d} fill="var(--mic-ring)" stroke="var(--mic-ring)" strokeWidth="4" strokeLinejoin="round" />}
      <path d={d} fill="currentColor" />
    </svg>
  );
}

/** Bars as one path, resampled to whole-pixel spacing so they stay crisp at any width. */
function wavePath(peaks: number[] | null, width: number): string {
  const count = Math.max(1, Math.floor(width / BAR_PITCH));
  let d = '';
  for (let i = 0; i < count; i++) {
    const p = peaks?.length ? peaks[Math.min(peaks.length - 1, Math.floor((i / count) * peaks.length))] : 0;
    const half = Math.max(0.5, (p * (WAVE_H - 3)) / 2);
    d += `M${i * BAR_PITCH + 2} ${WAVE_H / 2 - half}v${half * 2}`;
  }
  return d;
}

/** When a note ends, carry on with the next one from the same sender. */
function playNext(from: HTMLElement | null, side: string) {
  const next = from?.closest('[data-mid]')?.nextElementSibling?.querySelector<HTMLButtonElement>('[data-voice-play]');
  if (next && next.dataset.voicePlay === side) next.click();
}

export default function VoiceNotePlayer({ id, src, duration, isFromMe, footer, avatar }: {
  id: string;
  src: string;
  duration?: number | null;
  isFromMe: boolean;
  /** Time and ticks, drawn on the same line as the length. */
  footer?: ReactNode;
  avatar?: { src?: string | null; name?: string | null; contactId?: string | null };
}) {
  const { t } = useTranslation('chat');
  const rootRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const waveRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  const [inView, setInView] = useState(false);
  const [width, setWidth] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [fileLength, setFileLength] = useState(0);
  const [speed, setSpeed] = useState(lastSpeed);
  const [played, setPlayed] = useState(false);
  const [broken, setBroken] = useState(false);

  const wave = useVoiceWave(src, inView);
  const total = wave?.duration || fileLength || duration || 0;
  const started = playing || current > 0;

  useEffect(() => { setPlayed(wasPlayed(id)); }, [id]);

  // Read the file only once the note is about to be seen.
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { setInView(true); io.disconnect(); }
    }, { rootMargin: '300px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const el = waveRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = audioRef.current;
    return () => { el?.pause(); if (nowPlaying === el) nowPlaying = null; };
  }, []);

  const paint = useCallback((sec: number) => {
    const p = total ? Math.min(1, Math.max(0, sec / total)) : 0;
    waveRef.current?.style.setProperty('--vn-p', String(p));
  }, [total]);

  // While playing, the dot glides every frame without re-rendering the bubble.
  useEffect(() => {
    if (!playing) { paint(current); return; }
    let raf = 0;
    const tick = () => {
      if (audioRef.current && !dragging.current) paint(audioRef.current.currentTime);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, current, paint]);

  const toggle = async () => {
    const el = audioRef.current;
    if (!el) return;
    if (!el.paused) { el.pause(); return; }
    if (nowPlaying && nowPlaying !== el) nowPlaying.pause();
    nowPlaying = el;
    el.playbackRate = lastSpeed;
    setSpeed(lastSpeed);
    try {
      await el.play();
      setBroken(false);
      if (!isFromMe) { rememberPlayed(id); setPlayed(true); }
    } catch (err) {
      // Pausing straight after play rejects too; that isn't a broken file.
      if ((err as DOMException)?.name === 'NotSupportedError') setBroken(true);
    }
  };

  const cycleSpeed = () => {
    lastSpeed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    setSpeed(lastSpeed);
    if (audioRef.current) audioRef.current.playbackRate = lastSpeed;
  };

  const seek = (sec: number) => {
    const el = audioRef.current;
    if (!el || !total) return;
    const v = Math.min(total, Math.max(0, sec));
    el.currentTime = v;
    setCurrent(v);
    paint(v);
  };

  const isRtl = () => !!waveRef.current && getComputedStyle(waveRef.current).direction === 'rtl';
  const seekTo = (clientX: number) => {
    const r = waveRef.current?.getBoundingClientRect();
    if (!r?.width) return;
    const p = (clientX - r.left) / r.width;
    seek((isRtl() ? 1 - p : p) * total);
  };

  const path = useMemo(() => wavePath(wave?.peaks ?? null, width), [wave, width]);
  const bars = (cls: string, style?: CSSProperties) => (
    <svg width={width} height={WAVE_H} className={`absolute inset-y-0 left-0 ${cls}`} style={style} aria-hidden="true">
      <path d={path} stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" />
    </svg>
  );

  const heard = isFromMe || played;
  const accent = heard ? 'text-[#34B7F1] dark:text-[#53BDEB]' : 'text-[rgb(var(--wa-badge))]';
  const meta = isFromMe ? 'text-[rgb(var(--wa-meta-out))]' : 'text-[rgb(var(--wa-meta-in))]';

  const side = (
    <div className="relative flex h-[46px] w-[46px] shrink-0 items-center justify-center">
      {started ? (
        <button
          type="button"
          onClick={cycleSpeed}
          className="pop-enter press flex h-[26px] min-w-[42px] items-center justify-center rounded-full bg-black/35 px-2 text-[13px] font-semibold tabular-nums text-white before:absolute before:inset-0 dark:bg-white/20"
          aria-label={t('message.playbackSpeed', { speed })}
          title={t('message.playbackSpeed', { speed })}
        >
          <span dir="ltr">{speed}×</span>
        </button>
      ) : (
        <>
          <Avatar src={avatar?.src} name={avatar?.name} contactId={avatar?.src ? undefined : avatar?.contactId} size={46} silhouette />
          <span
            className={`absolute -bottom-0.5 ${isFromMe ? '-end-1' : '-start-1'} ${isFromMe ? meta : accent}`}
            style={{ '--mic-ring': `rgb(var(${isFromMe ? '--bubble-out' : '--bubble-in'}))` } as CSSProperties}
          >
            <MicGlyph outlined className="h-[19px] w-[15px] overflow-visible" />
          </span>
        </>
      )}
    </div>
  );

  return (
    <div ref={rootRef} className="flex w-[290px] max-w-full items-center gap-2.5 pt-0.5">
      <audio
        ref={audioRef}
        src={src}
        // The waveform read already caches the file; only ask again if it failed.
        preload={wave === null ? 'metadata' : 'none'}
        className="hidden"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={(e) => {
          setPlaying(false);
          setCurrent(0);
          e.currentTarget.currentTime = 0;
          playNext(rootRef.current, isFromMe ? 'out' : 'in');
        }}
        onTimeUpdate={(e) => { if (!dragging.current && !e.currentTarget.ended) setCurrent(e.currentTarget.currentTime); }}
        onLoadedMetadata={(e) => { if (Number.isFinite(e.currentTarget.duration)) setFileLength(e.currentTarget.duration); }}
        onError={() => { if (wave === null) setBroken(true); }}
      />
      {isFromMe && side}

      <button
        type="button"
        data-voice-play={isFromMe ? 'out' : 'in'}
        onClick={toggle}
        className={`press relative flex h-9 w-7 shrink-0 items-center justify-center before:absolute before:-inset-1 ${meta}`}
        aria-label={playing ? t('message.pauseAudio') : t('message.playAudio')}
      >
        {playing
          ? <svg viewBox="0 0 24 24" className="h-[30px] w-[30px] shrink-0 fill-current" aria-hidden="true"><rect x="5.5" y="4" width="4.6" height="16" rx="1.4" /><rect x="13.9" y="4" width="4.6" height="16" rx="1.4" /></svg>
          : <svg viewBox="0 0 24 24" className="h-[30px] w-[30px] shrink-0 fill-current rtl:-scale-x-100" aria-hidden="true"><path d="M6 5.3v13.4c0 1.2 1.3 1.9 2.3 1.3l10.8-6.7c.9-.6.9-2 0-2.6L8.3 4C7.3 3.4 6 4.1 6 5.3z" /></svg>}
      </button>

      <div className="min-w-0 flex-1">
        <div
          ref={waveRef}
          role="slider"
          tabIndex={0}
          aria-label={t('message.seekAudio')}
          aria-valuemin={0}
          aria-valuemax={Math.round(total)}
          aria-valuenow={Math.round(current)}
          aria-valuetext={formatClock(current)}
          className="relative mt-1.5 cursor-pointer touch-pan-y rounded-sm"
          style={{ height: WAVE_H }}
          onPointerDown={(e) => {
            // The bubble's own swipe-to-reply must not fight the scrubber.
            e.stopPropagation();
            if (e.button !== 0) return;
            dragging.current = true;
            try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* already released */ }
            seekTo(e.clientX);
          }}
          onPointerMove={(e) => { if (dragging.current) { e.stopPropagation(); seekTo(e.clientX); } }}
          onPointerUp={() => { dragging.current = false; }}
          onPointerCancel={() => { dragging.current = false; }}
          onKeyDown={(e) => {
            const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
            if (!step) return;
            e.preventDefault();
            seek(current + step * (isRtl() ? -3 : 3));
          }}
        >
          <div className="absolute inset-0 rtl:-scale-x-100">
            {bars(`${meta} opacity-50`)}
            {bars(isFromMe ? 'text-[rgb(var(--wa-meta-out))] brightness-75 dark:brightness-125' : 'text-ink-2', { clipPath: 'inset(0 calc(100% - var(--vn-p, 0) * 100%) 0 0)' })}
            <span
              className={`absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-current shadow-[0_0_1px_rgb(0_0_0/0.3)] ${accent}`}
              style={{ left: 'calc(6px + var(--vn-p, 0) * (100% - 12px))' }}
              aria-hidden="true"
            />
          </div>
        </div>
        <div className="mt-1 flex items-end justify-between gap-2">
          <span dir="auto" className={`truncate text-[12px] leading-none tabular-nums md:text-[11px] ${broken ? 'text-red-500' : meta}`}>
            {broken ? t('message.audioUnavailable') : formatClock(started ? current : total)}
          </span>
          {footer}
        </div>
      </div>

      {!isFromMe && side}
    </div>
  );
}
