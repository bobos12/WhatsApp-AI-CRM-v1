'use client';

import { useTranslation } from 'react-i18next';
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useDragControls, useReducedMotion, type DragControls, type PanInfo } from 'motion/react';
import { X, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useOverlay, useTapShield } from '@/lib/overlay';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { useDirection } from '@/hooks/useDirection';

type Size = 'sm' | 'md' | 'lg' | 'xl' | '2xl';
type Variant = 'dialog' | 'drawer';

interface ModalProps {
  /** Whether the modal is shown. */
  open: boolean;
  /** Called on Escape, Back, scrim press, the close button or a swipe down. */
  onClose: () => void;
  children: React.ReactNode;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  /**
   * Redesigned presentation. Passing `size` or `variant` opts in: a centred
   * dialog (or an end-edge drawer) on larger screens, a draggable bottom sheet
   * on phones, animated in and out. Without either, the modal renders exactly
   * as it always did from `className` / `overlayClassName` (legacy callers,
   * including the inbox's own dialogs, which are deliberately left untouched).
   */
  size?: Size;
  variant?: Variant;
  /** Panel classes (legacy), or extra panel classes (redesigned). */
  className?: string;
  /** Overlay classes — legacy presentation only. */
  overlayClassName?: string;
  /** Scrim press closes (default true). */
  closeOnBackdrop?: boolean;
  /** False while something irreversible is in flight: nothing dismisses it. */
  dismissible?: boolean;
}

const WIDTH: Record<Size, string> = {
  sm: 'sm:max-w-sm',
  md: 'sm:max-w-md',
  lg: 'sm:max-w-lg',
  xl: 'sm:max-w-xl',
  '2xl': 'sm:max-w-2xl',
};

const DRAWER_WIDTH: Record<Size, string> = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg',
  xl: 'max-w-xl',
  '2xl': 'max-w-2xl',
};

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface Ctx {
  close: () => void;
  titleId: string;
  descId: string;
  sheet: boolean;
  dragControls: DragControls | null;
}
const ModalCtx = createContext<Ctx | null>(null);
export const useModal = () => useContext(ModalCtx);

/** Focus trap + restore, shared by both presentations. */
function useFocusTrap(active: boolean, panelRef: React.RefObject<HTMLDivElement | null>, initial: 'first' | 'panel') {
  useEffect(() => {
    if (!active) return;
    const before = document.activeElement as HTMLElement | null;
    const getItems = () =>
      Array.from(panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter(
        (el) => el.offsetParent !== null || el === document.activeElement,
      );
    const frame = requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (!panel) return;
      const auto = panel.querySelector<HTMLElement>('[data-autofocus]');
      const target = auto ?? (initial === 'first' ? getItems()[0] : null) ?? panel;
      target.focus({ preventScroll: true });
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const items = getItems();
      if (!items.length) { e.preventDefault(); return; }
      const first = items[0];
      const last = items[items.length - 1];
      const cur = document.activeElement as HTMLElement;
      if (e.shiftKey && (cur === first || !panelRef.current?.contains(cur))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && cur === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', onKey);
      before?.focus?.({ preventScroll: true });
    };
  }, [active, panelRef, initial]);
}

export function Modal(props: ModalProps) {
  if (props.size || props.variant) return <DesignedModal {...props} />;
  return <LegacyModal {...props} />;
}

// ── Legacy presentation: pixel-identical to the previous Modal ───────────────
function LegacyModal({ open, onClose, children, className, overlayClassName, closeOnBackdrop = true, dismissible = true, ...aria }: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => { if (dismissible) onClose(); }, [dismissible, onClose]);
  useOverlay(open, close);
  useFocusTrap(open, panelRef, 'first');

  if (!open || typeof document === 'undefined') return null;
  return createPortal(
    <div
      className={cn(
        'fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] backdrop-blur-sm',
        overlayClassName,
      )}
      onClick={closeOnBackdrop ? close : undefined}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={aria['aria-label']}
        aria-labelledby={aria['aria-labelledby']}
        tabIndex={-1}
        className={cn('ui-legacy outline-none', className)}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

// ── Redesigned presentation ─────────────────────────────────────────────────
function DesignedModal({
  open,
  onClose,
  children,
  size = 'md',
  variant = 'dialog',
  className,
  closeOnBackdrop = true,
  dismissible = true,
  ...aria
}: ModalProps) {
  const mobile = useIsMobile();
  const { isRTL } = useDirection();
  const reduce = useReducedMotion();
  const dragControls = useDragControls();
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();
  const sheet = mobile; // phones: every dialog and drawer is a bottom sheet
  const drawer = !mobile && variant === 'drawer';

  const close = useCallback(() => { if (dismissible) onClose(); }, [dismissible, onClose]);
  useOverlay(open, close, { history: true });
  const shield = useTapShield(open);
  // Don't throw the keyboard up on a phone the moment a sheet opens.
  useFocusTrap(open, panelRef, mobile ? 'panel' : 'first');

  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;

  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.y > 120 || info.velocity.y > 700) close();
  };

  const spring = reduce ? { duration: 0 } : { type: 'spring' as const, stiffness: 420, damping: 40, mass: 0.9 };
  const panelMotion = sheet
    ? { initial: { y: '100%' }, animate: { y: 0 }, exit: { y: '100%' }, transition: spring }
    : drawer
      ? { initial: { x: isRTL ? '-100%' : '100%' }, animate: { x: 0 }, exit: { x: isRTL ? '-100%' : '100%' }, transition: spring }
      : {
          initial: { opacity: 0, scale: 0.96, y: 8 },
          animate: { opacity: 1, scale: 1, y: 0 },
          exit: { opacity: 0, scale: 0.97, y: 4, transition: { duration: 0.14, ease: [0.4, 0, 1, 1] as const } },
          transition: reduce ? { duration: 0 } : { duration: 0.26, ease: [0.16, 1, 0.3, 1] as const },
        };

  return createPortal(
    <AnimatePresence>
      {open && (
        // Sized to the visual viewport (ViewportFit), so a sheet rides up on the
        // keyboard instead of hiding its fields and buttons behind it.
        <div key="modal" onClickCapture={sheet ? shield : undefined} className={cn('fixed inset-x-0 top-[var(--app-top,0px)] z-[60] flex h-[var(--app-h,100dvh)]', sheet ? 'items-end' : drawer ? 'justify-end' : 'items-center justify-center p-6')}>
          <motion.div
            className="scrim absolute inset-0"
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduce ? 0 : 0.22 }}
            onClick={closeOnBackdrop ? close : undefined}
          />
          <ModalCtx.Provider value={{ close, titleId, descId, sheet, dragControls: sheet ? dragControls : null }}>
            <motion.div
              ref={panelRef}
              role="dialog"
              aria-modal="true"
              aria-label={aria['aria-label']}
              aria-labelledby={aria['aria-label'] ? undefined : aria['aria-labelledby'] ?? titleId}
              tabIndex={-1}
              {...panelMotion}
              drag={sheet && !reduce && dismissible ? 'y' : false}
              dragControls={dragControls}
              dragListener={false}
              dragConstraints={{ top: 0, bottom: 0 }}
              dragElastic={{ top: 0.04, bottom: 0.6 }}
              onDragEnd={onDragEnd}
              className={cn(
                'lg-rim relative flex flex-col bg-surface text-ink outline-none',
                sheet && 'sheet-pad max-h-[calc(100%-env(safe-area-inset-top)-12px)] w-full rounded-t-sheet pb-[env(safe-area-inset-bottom)]',
                sheet && variant === 'drawer' && 'h-[calc(100%-env(safe-area-inset-top)-12px)]',
                drawer && cn('h-full w-full rounded-s-sheet', DRAWER_WIDTH[size]),
                !sheet && !drawer && cn('max-h-[min(88dvh,860px)] w-full rounded-sheet', WIDTH[size]),
                className,
              )}
            >
              {sheet && (
                <div
                  className="flex shrink-0 cursor-grab touch-none justify-center pb-1 pt-2 active:cursor-grabbing"
                  onPointerDown={(e) => dismissible && dragControls.start(e)}
                  aria-hidden="true"
                >
                  <span className="h-[5px] w-9 rounded-full bg-ink/15" />
                </div>
              )}
              {children}
            </motion.div>
          </ModalCtx.Provider>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

/** Title row. On phones it doubles as the drag handle for the sheet. */
export function ModalHeader({
  title,
  description,
  icon: Icon,
  tone = 'neutral',
  actions,
  hideClose,
  className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  icon?: LucideIcon;
  tone?: 'neutral' | 'brand' | 'danger' | 'warn';
  actions?: React.ReactNode;
  hideClose?: boolean;
  className?: string;
}) {
  const { t } = useTranslation('common');
  const ctx = useModal();
  return (
    <div
      className={cn('flex shrink-0 items-start gap-3 px-5 pb-3 pt-4 sm:px-6 sm:pt-5', ctx?.sheet && 'touch-none pt-1', className)}
      onPointerDown={(e) => {
        // Drag from the header too, but never from its buttons.
        if (ctx?.dragControls && !(e.target as HTMLElement).closest('button, a, input, select, textarea')) ctx.dragControls.start(e);
      }}
    >
      {Icon && (
        <span className={cn(
          'mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px]',
          tone === 'brand' && 'bg-brand/10 text-brand',
          tone === 'danger' && 'bg-red-500/10 text-red-600 dark:text-red-400',
          tone === 'warn' && 'bg-amber-500/12 text-amber-700 dark:text-amber-400',
          tone === 'neutral' && 'bg-raised text-ink-2',
        )}>
          <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <h2 id={ctx?.titleId} className="text-[17px] font-semibold leading-6 tracking-[-0.01em] text-ink">{title}</h2>
        {description && <p id={ctx?.descId} className="mt-0.5 text-[13px] leading-5 text-ink-3">{description}</p>}
      </div>
      {actions}
      {!hideClose && ctx && (
        <button
          type="button"
          onClick={ctx.close}
          aria-label={t('actions.close')}
          className="press-icon -me-1.5 -mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-raised hover:text-ink"
        >
          <X className="h-[18px] w-[18px]" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/** The scrolling middle. Scroll never chains to the page behind. */
export function ModalBody({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn('min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5 sm:px-6', className)}>{children}</div>;
}

/** Actions. Primary last (end); on phones they fill the width, primary on top. */
export function ModalFooter({ className, children, start }: { className?: string; children: React.ReactNode; start?: React.ReactNode }) {
  return (
    <div className={cn(
      'flex shrink-0 flex-col-reverse gap-2 border-t border-line px-5 py-3.5 sm:flex-row sm:items-center sm:justify-end sm:px-6',
      '[&>.btn]:w-full sm:[&>.btn]:w-auto',
      className,
    )}>
      {start && <div className="me-auto hidden sm:block">{start}</div>}
      {children}
    </div>
  );
}
