'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { WifiOff, CloudOff, Wifi, RefreshCw, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { API_UNREACHABLE_EVENT } from '@/lib/net-events';

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
const BACK_VISIBLE_MS = 6000;

type State = 'ok' | 'offline' | 'server' | 'back';

async function serverUp(): Promise<boolean> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const res = await fetch(`${API_BASE}/health`, { cache: 'no-store', signal: ctrl.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A quiet pill at the top of the screen whenever the connection is the
 * problem: no internet, or internet but no server. It retries by itself
 * (5s, 10s, 20s, then every 30s) and says so when things are back. A single
 * failed request only counts once the server's health check agrees, so a
 * blip never raises a false alarm.
 */
export default function ConnectionStatus() {
  const { t } = useTranslation('errors');
  const reduce = useReducedMotion();
  const [state, setState] = useState<State>('ok');
  const [checking, setChecking] = useState(false);
  const current = useRef<State>('ok');
  const retryRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    let probing = false;

    const set = (s: State) => {
      current.current = s;
      if (alive) setState(s);
    };

    const probe = async () => {
      clearTimeout(timer);
      if (!navigator.onLine) { set('offline'); return; }
      if (probing) return;
      probing = true;
      const up = await serverUp();
      probing = false;
      if (!alive) return;
      if (up) {
        attempt = 0;
        if (current.current !== 'ok') set('back');
      } else {
        set('server');
        timer = setTimeout(probe, Math.min(30_000, 5_000 * 2 ** attempt++));
      }
    };

    const onOffline = () => { clearTimeout(timer); set('offline'); };
    const onOnline = () => { void probe(); };
    const onUnreachable = () => {
      if (current.current === 'ok' || current.current === 'back') void probe();
    };

    if (!navigator.onLine) set('offline');
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    window.addEventListener(API_UNREACHABLE_EVENT, onUnreachable);
    retryRef.current = async () => {
      attempt = 0;
      setChecking(true);
      await probe();
      if (alive) setChecking(false);
    };

    return () => {
      alive = false;
      clearTimeout(timer);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      window.removeEventListener(API_UNREACHABLE_EVENT, onUnreachable);
    };
  }, []);

  // "Back online" says so briefly, then gets out of the way.
  useEffect(() => {
    if (state !== 'back') return;
    const timer = setTimeout(() => { current.current = 'ok'; setState('ok'); }, BACK_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [state]);

  const dismiss = () => { current.current = 'ok'; setState('ok'); };
  const Icon = state === 'offline' ? WifiOff : state === 'server' ? CloudOff : Wifi;
  const title = state === 'offline' ? t('connection.offline') : state === 'server' ? t('connection.server') : t('connection.back');
  const sub = state === 'offline' ? t('connection.offlineSub') : state === 'server' ? t('connection.serverSub') : t('connection.backSub');

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-[max(env(safe-area-inset-top),0.75rem)] z-[80] flex justify-center px-3"
    >
      <AnimatePresence>
        {state !== 'ok' && (
          <motion.div
            key={state === 'back' ? 'back' : 'down'}
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: -14, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: -10, scale: 0.98, transition: { duration: 0.16 } }}
            transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
            className="lg lg-strong pointer-events-auto flex w-full max-w-[460px] items-center gap-3 rounded-full py-1.5 pe-1.5 ps-2"
          >
            <span className={cn(
              'flex h-8 w-8 shrink-0 items-center justify-center rounded-full',
              state === 'back' ? 'bg-brand/15 text-brand' : 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
            )}>
              <Icon className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1 leading-tight">
              <p className="truncate text-[13px] font-semibold text-ink">{title}</p>
              <p className="truncate text-xs text-ink-3">{sub}</p>
            </div>
            {state === 'back' ? (
              <>
                <button type="button" onClick={() => window.location.reload()} className="btn btn-secondary h-8 rounded-full px-3">
                  {t('connection.refresh')}
                </button>
                <button
                  type="button"
                  onClick={dismiss}
                  aria-label={t('connection.dismiss')}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-ink/[0.06] hover:text-ink"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => void retryRef.current()}
                disabled={checking}
                className="btn btn-secondary h-8 rounded-full px-3"
              >
                <RefreshCw className={cn(checking && 'animate-spin')} aria-hidden="true" />
                {checking ? t('connection.checking') : t('connection.retry')}
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
