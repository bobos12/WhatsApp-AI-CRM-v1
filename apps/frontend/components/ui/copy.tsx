'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, Copy } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { haptic } from '@/lib/haptics';
import { useToastStore } from '@/hooks/useToast';

/** Clipboard write that also works where the async API is refused (http, old WebViews). */
async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through to the legacy path */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/**
 * One-tap copy with feedback: a haptic tick, the icon morphs to a check, and a
 * quiet toast names what was copied. Returns `copied` for the morph.
 */
export function useCopy() {
  const { t } = useTranslation('common');
  const add = useToastStore((s) => s.add);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = useCallback(async (value: string, label?: string) => {
    const ok = await writeClipboard(value);
    if (ok) {
      haptic('light');
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1600);
      add(label ? t('copy.copiedValue', { label }) : t('copy.copied'), 'success', { duration: 1800 });
    } else {
      add(t('copy.failed'), 'error');
    }
    return ok;
  }, [add, t]);

  return { copy, copied };
}

/** Icon button that copies `value`. */
export function CopyButton({
  value,
  label,
  className,
  size = 'sm',
}: {
  value: string;
  /** What is being copied ("Phone", "Email") — used in the label and toast. */
  label?: string;
  className?: string;
  size?: 'xs' | 'sm';
}) {
  const { t } = useTranslation('common');
  const { copy, copied } = useCopy();
  const name = label ? t('copy.copyValue', { label }) : t('copy.copy');
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); e.preventDefault(); void copy(value, label); }}
      aria-label={name}
      title={name}
      className={cn(
        'press-icon relative inline-flex shrink-0 items-center justify-center rounded-md text-ink-4 transition-colors hover:bg-raised hover:text-ink',
        size === 'xs' ? 'h-6 w-6' : 'h-7 w-7',
        copied && 'text-brand hover:text-brand',
        className,
      )}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={copied ? 'ok' : 'copy'}
          initial={{ opacity: 0, scale: 0.5 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.5 }}
          transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          className="flex"
        >
          {copied
            ? <Check className={size === 'xs' ? 'h-3.5 w-3.5' : 'h-4 w-4'} strokeWidth={2.5} aria-hidden="true" />
            : <Copy className={size === 'xs' ? 'h-3 w-3' : 'h-3.5 w-3.5'} aria-hidden="true" />}
        </motion.span>
      </AnimatePresence>
    </button>
  );
}

/**
 * A value with its copy control beside it. The control shows on hover with a
 * mouse and stays visible on touch screens, where there is no hover.
 */
export function Copyable({
  value,
  label,
  children,
  className,
  mono,
}: {
  value: string | null | undefined;
  label?: string;
  children?: React.ReactNode;
  className?: string;
  /** Digits and IDs: left-to-right and tabular even in Arabic. */
  mono?: boolean;
}) {
  if (!value) return <span className={cn('text-ink-4', className)}>—</span>;
  return (
    <span className={cn('group/copy inline-flex min-w-0 max-w-full items-center gap-1', className)}>
      <span className={cn('min-w-0 truncate select-text', mono && 'tabular-nums')} dir={mono ? 'ltr' : undefined}>
        {children ?? value}
      </span>
      <CopyButton
        value={value}
        label={label}
        size="xs"
        className="opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:focus-visible:opacity-100 [@media(hover:hover)]:group-hover/copy:opacity-100"
      />
    </span>
  );
}
