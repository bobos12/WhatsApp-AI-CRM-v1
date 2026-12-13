'use client';

import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion, useReducedMotion, type PanInfo } from 'motion/react';
import { X, CheckCircle2, AlertCircle, Info, AlertTriangle } from 'lucide-react';
import { useToastStore, type Toast } from '../../hooks/useToast';
import { useIsMobile } from '../../hooks/useMediaQuery';
import { cn } from '../../lib/utils';

/**
 * Toasts as a glass stack, the way phone notifications behave:
 * - newest in front, up to three visible; older ones tuck behind it
 * - hover (desktop) fans the stack out and pauses every countdown
 * - swipe the front card away — up on a phone, sideways on desktop
 * - the countdown runs only while a toast is actually visible and unpaused,
 *   so nothing disappears while you are reading it
 */

const ICONS = { success: CheckCircle2, error: AlertCircle, info: Info, warning: AlertTriangle, message: null } as const;
const TONE: Record<Toast['type'], string> = {
  success: 'text-brand',
  message: 'text-brand',
  error: 'text-red-500 dark:text-red-400',
  info: 'text-blue-500 dark:text-blue-400',
  warning: 'text-amber-500 dark:text-amber-400',
};
const BAR: Record<Toast['type'], string> = {
  success: 'bg-brand',
  message: 'bg-brand',
  error: 'bg-red-500',
  info: 'bg-blue-500',
  warning: 'bg-amber-500',
};

const VISIBLE = 3;
const GAP = 8;
const PEEK = 9;

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?';
}

function ToastCard({
  toast,
  index,
  offset,
  expanded,
  paused,
  fromTop,
  frontHeight,
  onHeight,
  onRemove,
}: {
  toast: Toast;
  index: number;
  offset: number;
  expanded: boolean;
  paused: boolean;
  fromTop: boolean;
  frontHeight: number;
  onHeight: (id: string, h: number) => void;
  onRemove: (id: string) => void;
}) {
  const { t } = useTranslation('common');
  const router = useRouter();
  const reduce = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const duration = toast.duration ?? 4500;
  const Icon = ICONS[toast.type];
  const front = index === 0;
  const isError = toast.type === 'error';
  const stopped = paused || dragging;

  // Countdown that survives pauses: remember what's left, resume from there.
  const remaining = useRef(duration);
  const startedAt = useRef(0);
  useEffect(() => { remaining.current = duration; }, [toast.rev, duration]);
  useEffect(() => {
    if (stopped) return;
    startedAt.current = Date.now();
    const t = setTimeout(() => onRemove(toast.id), remaining.current);
    return () => {
      clearTimeout(t);
      remaining.current = Math.max(400, remaining.current - (Date.now() - startedAt.current));
    };
  }, [stopped, toast.id, toast.rev, onRemove]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const report = () => onHeight(toast.id, el.offsetHeight);
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [toast.id, onHeight]);

  const collapsedBehind = !expanded && !front;
  const scale = collapsedBehind ? 1 - index * 0.045 : 1;
  const dir = fromTop ? 1 : -1;

  const onDragEnd = (_: unknown, info: PanInfo) => {
    setDragging(false);
    if (fromTop ? info.offset.y < -36 || info.velocity.y < -400 : Math.abs(info.offset.x) > 90 || Math.abs(info.velocity.x) > 600) {
      onRemove(toast.id);
    }
  };

  // The motion element *is* the glass: an ancestor with opacity < 1 would make
  // the blur sample nothing during the fade, and the material would pop in.
  return (
    <motion.div
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      data-paused={stopped ? 'true' : 'false'}
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: fromTop ? -24 : 24, scale: 0.96 }}
      animate={{ opacity: index < VISIBLE ? 1 : 0, y: offset * dir, scale }}
      exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.94, transition: { duration: 0.18, ease: [0.4, 0, 1, 1] } }}
      transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 36, mass: 0.8 }}
      drag={front ? (fromTop ? 'y' : 'x') : false}
      dragConstraints={{ top: 0, bottom: 0, left: 0, right: 0 }}
      dragElastic={fromTop ? { top: 0.9, bottom: 0.1 } : 0.7}
      dragSnapToOrigin
      onDragStart={() => setDragging(true)}
      onDragEnd={onDragEnd}
      onClick={toast.href && !dragging ? () => { router.push(toast.href!); onRemove(toast.id); } : undefined}
      style={{
        zIndex: VISIBLE + 1 - index,
        transformOrigin: fromTop ? 'top center' : 'bottom center',
        height: collapsedBehind && frontHeight ? frontHeight : undefined,
        '--tf-dur': `${duration}ms`,
      } as React.CSSProperties}
      className={cn(
        'lg lg-strong pointer-events-auto absolute inset-x-0 touch-none select-none overflow-hidden rounded-float',
        fromTop ? 'top-0' : 'bottom-0',
        toast.href && 'cursor-pointer',
      )}
    >
      <div ref={ref} className={cn('flex w-full items-start gap-3 px-3.5 py-3 transition-opacity duration-base', collapsedBehind && 'opacity-0')}>
        {toast.type === 'message' && toast.title ? (
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand text-[12px] font-bold text-brand-fg">
            {initials(toast.title)}
          </span>
        ) : Icon ? (
          <Icon className={cn('mt-px h-5 w-5 shrink-0', TONE[toast.type])} aria-hidden="true" />
        ) : null}
        <div className="min-w-0 flex-1 pt-px">
          {toast.title && (
            <p dir="auto" className="truncate text-[13px] font-semibold leading-5 text-ink">{toast.title}</p>
          )}
          <p dir="auto" className={cn('line-clamp-3 text-[13px] leading-5', toast.title ? 'text-ink-2' : 'font-medium text-ink')}>
            {toast.message}
          </p>
        </div>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onRemove(toast.id); }}
          aria-label={t('overlay.dismiss')}
          className="press-icon -me-1 -mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-ink/[0.07] hover:text-ink"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      {front && (
        <span key={toast.rev} className="absolute inset-x-3 bottom-0 h-[2px] overflow-hidden rounded-full opacity-60" aria-hidden="true">
          <span className={cn('tf-countdown block h-full w-full', BAR[toast.type])} />
        </span>
      )}
    </motion.div>
  );
}

export default function Toaster() {
  const { t } = useTranslation('common');
  const toasts = useToastStore((s) => s.toasts);
  const remove = useToastStore((s) => s.remove);
  const mobile = useIsMobile();
  const [hover, setHover] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [heights, setHeights] = useState<Record<string, number>>({});

  useEffect(() => {
    const onVis = () => setHidden(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);
  // Nothing left to fan out: collapse, so the next toast arrives stacked.
  useEffect(() => { if (!toasts.length) setHover(false); }, [toasts.length]);

  const onHeight = useCallback((id: string, h: number) => {
    setHeights((prev) => (prev[id] === h ? prev : { ...prev, [id]: h }));
  }, []);

  const ordered = [...toasts].reverse().slice(0, VISIBLE + 1); // newest first
  const expanded = hover;
  const fromTop = mobile;
  const frontHeight = heights[ordered[0]?.id] ?? 0;

  let acc = 0;
  const offsets = ordered.map((t, i) => {
    const o = expanded ? acc : i * PEEK;
    acc += (heights[t.id] ?? 64) + GAP;
    return o;
  });
  const stackHeight = expanded ? Math.max(0, acc - GAP) : frontHeight + Math.min(ordered.length - 1, VISIBLE - 1) * PEEK;

  return (
    <div
      aria-label={t('header.notifications')}
      className={cn(
        'pointer-events-none fixed z-[300]',
        fromTop
          ? 'inset-x-3 top-[calc(env(safe-area-inset-top)+8px)] mx-auto max-w-[440px]'
          : 'bottom-6 end-6 w-[360px]',
      )}
    >
      <div
        className="relative"
        style={{ height: ordered.length ? stackHeight : 0 }}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
      >
        <AnimatePresence initial={false}>
          {ordered.map((toast, i) => (
            <ToastCard
              key={toast.id}
              toast={toast}
              index={i}
              offset={offsets[i]}
              expanded={expanded}
              paused={hover || hidden || i >= VISIBLE}
              fromTop={fromTop}
              frontHeight={frontHeight}
              onHeight={onHeight}
              onRemove={remove}
            />
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}
