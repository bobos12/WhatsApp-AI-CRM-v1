'use client';

import { startTransition, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import { motion, useReducedMotion } from 'motion/react';
import { WifiOff, CloudOff, Sparkles, LifeBuoy, Compass, RefreshCw, Home, ArrowLeft, Copy, Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useCopy } from '@/components/ui/copy';

export type ErrorKind = 'offline' | 'server' | 'update' | 'generic' | 'notFound';

const CHUNK_RE = /ChunkLoadError|Loading chunk|Failed to load chunk|dynamically imported module|Importing a module script failed/i;

/** What went wrong, in terms a person can act on. */
export function errorKind(error?: unknown): ErrorKind {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'offline';
  const e = (error ?? {}) as { name?: string; message?: string; code?: string; status?: number };
  if (e.name === 'ChunkLoadError' || CHUNK_RE.test(e.message || '')) return 'update';
  if (e.code === 'NETWORK' || (typeof e.status === 'number' && e.status >= 500)) return 'server';
  return 'generic';
}

const RELOAD_KEY = 'nx-update-reload';

/** A deploy replaced the code this page was built from: reload once, never in a loop. */
function reloadOnce() {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) || 0);
    if (Date.now() - last < 60_000) return;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    return;
  }
  window.location.reload();
}

const ICONS = { offline: WifiOff, server: CloudOff, update: Sparkles, generic: LifeBuoy, notFound: Compass };

/**
 * The one screen anything that goes wrong ends on: it says what happened in
 * plain words and offers the way out — never a stack trace. Offline waits for
 * the connection and recovers by itself; a stale build after a deploy reloads
 * itself once.
 */
export default function ErrorScreen({
  error,
  reset,
  kind: forced,
  variant = 'page',
}: {
  error?: Error & { digest?: string };
  reset?: () => void;
  kind?: ErrorKind;
  /** `page` fills the window; `inline` fills the workspace beside the sidebar. */
  variant?: 'page' | 'inline';
}) {
  const { t } = useTranslation('errors');
  const reduce = useReducedMotion();
  const router = useRouter();
  const { copied, copy } = useCopy();
  const [kind, setKind] = useState<ErrorKind>(forced ?? 'generic');

  useEffect(() => {
    if (!forced) setKind(errorKind(error));
  }, [error, forced]);

  useEffect(() => {
    if (error) console.error('[nexus] page error', error);
  }, [error]);

  useEffect(() => {
    if (kind === 'update') reloadOnce();
  }, [kind]);

  const retry = () => {
    if (kind === 'update' || !reset) {
      window.location.reload();
      return;
    }
    startTransition(() => {
      router.refresh();
      reset();
    });
  };

  // Offline: recover on our own the moment the connection is back.
  useEffect(() => {
    if (kind !== 'offline') return;
    const onOnline = () => (reset ? startTransition(() => { router.refresh(); reset(); }) : window.location.reload());
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [kind, reset, router]);

  const goBack = () => {
    if (window.history.length > 1) router.back();
    else router.push('/dashboard');
  };

  const Icon = ICONS[kind];
  const warn = kind === 'offline' || kind === 'server';

  return (
    <div
      role="alert"
      className={cn(
        'flex w-full flex-1 items-center justify-center px-6',
        variant === 'page' ? 'min-h-[100dvh] bg-canvas py-16 text-ink' : 'min-h-[60vh] py-12',
      )}
    >
      <motion.div
        initial={reduce ? false : { opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
        className="flex w-full max-w-md flex-col items-center text-center"
      >
        <div className="relative mb-6">
          <span aria-hidden="true" className={cn('absolute -inset-4 rounded-full blur-2xl', warn ? 'bg-amber-400/15' : 'bg-brand/15')} />
          <span className="relative flex h-16 w-16 items-center justify-center rounded-[20px] bg-surface shadow-elev-2 ring-1 ring-line">
            <Icon className={cn('h-7 w-7', warn ? 'text-amber-500' : 'text-brand')} strokeWidth={1.8} aria-hidden="true" />
          </span>
        </div>

        {kind === 'notFound' && <p className="mb-1 text-xs font-semibold tracking-[0.2em] text-ink-4">404</p>}
        <h1 className="text-xl font-semibold tracking-[-0.01em] text-ink sm:text-2xl">{t(`screen.${kind}.title`)}</h1>
        <p className="mt-2 text-[15px] leading-relaxed text-ink-3">{t(`screen.${kind}.body`)}</p>

        {kind === 'offline' && (
          <p className="mt-4 inline-flex items-center gap-2 text-sm text-ink-3" aria-live="polite">
            <span className="h-2 w-2 animate-pulse rounded-full bg-amber-500" aria-hidden="true" />
            {t('screen.offline.waiting')}
          </p>
        )}

        <div className="mt-7 flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:justify-center">
          {kind === 'notFound' ? (
            <>
              <Link href="/dashboard" className="btn btn-primary h-10 px-5">
                <Home aria-hidden="true" />
                {t('screen.home')}
              </Link>
              <button type="button" onClick={goBack} className="btn btn-secondary h-10 px-5">
                <ArrowLeft className="icon-mirror" aria-hidden="true" />
                {t('screen.back')}
              </button>
            </>
          ) : (
            <>
              <button type="button" onClick={retry} className="btn btn-primary h-10 px-5">
                <RefreshCw aria-hidden="true" />
                {kind === 'update' ? t('screen.reload') : t('screen.tryAgain')}
              </button>
              {kind === 'generic' ? (
                <Link href="/dashboard" className="btn btn-secondary h-10 px-5">
                  <Home aria-hidden="true" />
                  {t('screen.home')}
                </Link>
              ) : kind !== 'update' ? (
                <button type="button" onClick={() => window.location.reload()} className="btn btn-secondary h-10 px-5">
                  {t('screen.reload')}
                </button>
              ) : null}
            </>
          )}
        </div>

        {kind === 'generic' && error?.digest && (
          <div className="mt-7 text-xs text-ink-4">
            <p>{t('screen.generic.hint')}</p>
            <button
              type="button"
              onClick={() => copy(error.digest!)}
              aria-label={t('screen.copy')}
              className="mt-1.5 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-mono transition-colors hover:bg-ink/[0.05] hover:text-ink-3"
            >
              <span dir="ltr">{t('screen.reference', { code: error.digest })}</span>
              {copied ? <Check className="h-3.5 w-3.5 text-brand" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
            </button>
          </div>
        )}
      </motion.div>
    </div>
  );
}
