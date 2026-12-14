'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { useTranslation } from 'react-i18next';
import { Glass } from '@/components/neon/glass';
import { useSeconds, type TickerItem } from './data';

/**
 * The latest incoming message, in a pill that fits its content. Every five
 * seconds the next recent one fades in; a new message shows at once.
 */
export default function LiveStrip({ items }: { items: TickerItem[] }) {
  const { t } = useTranslation('dashboard');
  const sec = useSeconds();
  const [base, setBase] = useState(0);
  const head = items[0]?.key;
  const lastHead = useRef(head);
  useEffect(() => {
    if (lastHead.current !== head) { lastHead.current = head; setBase(sec); }
  }, [head, sec]);

  const step = Math.floor(Math.max(0, sec - base) / 5);
  const item = items.length ? items[step % items.length] : null;
  const cls = step % 2 ? 'neo-tka' : 'neo-tkb';

  return (
    <Glass
      glass="ticker"
      className="neo-rise"
      style={{
        position: 'relative', animationDelay: '.03s', alignSelf: 'flex-start', width: 'fit-content', maxWidth: '100%',
        interpolateSize: 'allow-keywords', transition: 'width .5s cubic-bezier(.16,1,.3,1)', boxSizing: 'border-box',
        display: 'flex', alignItems: 'center', gap: 12, height: 44, paddingInlineStart: 6, paddingInlineEnd: 16,
        borderRadius: 999, border: '1px solid var(--line)', background: 'var(--card)', overflow: 'hidden',
      } as CSSProperties}
    >
      <span style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 8, height: 30, padding: '0 12px', borderRadius: 999, background: 'rgba(61,245,166,.12)', color: 'var(--accT)', fontSize: 12 }}>
        <span className="neo-live" style={{ width: 6, height: 6, borderRadius: '50%', background: '#3DF5A6', color: 'var(--accT)' }} />
        {t('neon.live')}
      </span>
      <div style={{ flex: 1, minWidth: 0, height: 30, overflow: 'hidden', display: 'flex', alignItems: 'center' }}>
        {item ? (
          <Link key={`${item.key}-${step}`} href={item.href} className={cls} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', minWidth: 0, textDecoration: 'none' }}>
            <bdi style={{ color: 'var(--text)', flex: 'none' }}>{item.name}</bdi>
            <bdi style={{ color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.msg}</bdi>
          </Link>
        ) : (
          <span style={{ fontSize: 13, color: 'var(--muted)' }}>{t('neon.liveEmpty')}</span>
        )}
      </div>
    </Glass>
  );
}
