'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useTranslation } from 'react-i18next';
import { haptic } from '@/lib/haptics';
import { isManager } from '@/lib/roles';
import { useOverlay } from '@/lib/overlay';
import { useLiveCounts } from '@/hooks/useLiveCounts';
import { useOperatorAccess } from '@/hooks/useOperatorAccess';
import { useChatOpen } from '@/stores/chat-open-store';
import { Glass } from '@/components/neon/glass';
import { Icon, Badge, TINT, FILL_ON, FILL_OFF, type Tint } from '@/components/neon/primitives';
import AccountMenu from './AccountMenu';
import { navBadge } from './Sidebar';

type Tab = { key: string; label: string; href?: string; d: string };


/**
 * The phone tab bar: a floating glass pill with five tabs. The current tab is
 * a green pill that widens to show its name. "More" opens a sheet with every
 * page that isn't a tab or a home quick link.
 */
export default function BottomNav() {
  const pathname = usePathname();
  const { t } = useTranslation('sidebar');
  const { unreadChats } = useLiveCounts();
  const chatWindowOpen = useChatOpen((s) => s.isOpen);
  const selectingChats = useChatOpen((s) => s.selecting);
  const [more, setMore] = useState(false);
  const closeMore = useCallback(() => setMore(false), []);

  const tabs: Tab[] = [
    { key: 'home', label: t('neon.mobile.home'), href: '/dashboard', d: 'home' },
    { key: 'chats', label: t('neon.mobile.conversations'), href: '/conversations', d: 'forum' },
    { key: 'cast', label: t('neon.mobile.broadcasts'), href: '/broadcasts', d: 'campaign' },
    { key: 'tpl', label: t('neon.mobile.templates'), href: '/templates', d: 'article' },
    { key: 'more', label: t('neon.mobile.more'), d: 'apps' },
  ];
  const onTab = tabs.findIndex((x) => x.href && (pathname === x.href || pathname?.startsWith(`${x.href}/`)));
  const current = more ? 4 : onTab >= 0 ? onTab : 4;

  // A chat owns the whole screen on a phone; selection mode has its own bar.
  if (chatWindowOpen || selectingChats) return null;

  const unread = navBadge(unreadChats);

  return (
    <>
      <Glass
        as="nav"
        glass="nav"
        aria-label={t('common:a11y.primaryNav')}
        className="flex sm:hidden"
        style={{
          zIndex: 30, lineHeight: 'normal', position: 'fixed', left: 16, right: 16, bottom: 'var(--island-bottom)', gap: 4, padding: 6, borderRadius: 999,
          background: 'var(--glass2)', border: '1px solid var(--line)', boxShadow: '0 20px 44px -14px rgba(0,0,0,.8), inset 0 1px 0 var(--line)',
        }}
      >
        {tabs.map((tab, i) => {
          const on = current === i;
          const style: React.CSSProperties = {
            position: 'relative', flex: on ? '2.4' : '1', height: 52, border: 0, borderRadius: 999,
            background: on ? '#3DF5A6' : 'transparent', color: on ? '#062417' : 'var(--muted)',
            boxShadow: on ? '0 6px 22px -4px rgba(61,245,166,.6)' : 'none',
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, font: 'inherit', fontSize: 13, fontWeight: 600,
            cursor: 'pointer', whiteSpace: 'nowrap', overflow: 'hidden', textDecoration: 'none', minWidth: 0,
          };
          const body = (
            <>
              <Icon name={tab.d} size={24} fv={on ? FILL_ON : FILL_OFF} />
              {on && <span>{tab.label}</span>}
              {tab.key === 'chats' && !on && unread && <Badge value={unread} edge={-22} />}
            </>
          );
          return tab.href ? (
            <Link
              key={tab.key}
              href={tab.href}
              aria-label={tab.label}
              aria-current={on ? 'page' : undefined}
              className="neo-tab"
              style={style}
              onClick={() => { setMore(false); if (!on) haptic('selection'); }}
            >
              {body}
            </Link>
          ) : (
            <button
              key={tab.key}
              type="button"
              aria-label={tab.label}
              aria-expanded={more}
              aria-haspopup="dialog"
              className="neo-tab"
              style={style}
              onClick={() => { haptic('selection'); setMore(true); }}
            >
              {body}
            </button>
          );
        })}
      </Glass>
      {more && <MoreSheet onClose={closeMore} />}
    </>
  );
}

type SheetItem = { key: string; label: string; href: string; d: string; c: Tint };

function MoreSheet({ onClose }: { onClose: () => void }) {
  const pathname = usePathname();
  const { t } = useTranslation('sidebar');
  const { data: session } = useSession();
  const { isOperator } = useOperatorAccess();
  const manager = isManager((session?.user as { role?: string } | undefined)?.role);
  useOverlay(true, onClose, { history: true });

  // Following a link closes the sheet.
  const first = useRef(pathname);
  useEffect(() => {
    if (first.current !== pathname) onClose();
  }, [pathname, onClose]);

  const groups: { title: string; items: SheetItem[] }[] = [
    {
      title: t('neon.mobile.groups.outreach'),
      items: [
        { key: 'savedReplies', label: t('nav.savedReplies'), href: '/saved-replies', d: 'quickreply', c: 'b' },
        { key: 'tags', label: t('nav.tags'), href: '/tags', d: 'sell', c: 'y' },
      ],
    },
    ...(manager ? [{
      title: t('neon.mobile.groups.ai'),
      items: [
        { key: 'customerAi', label: t('nav.customerAi'), href: '/admin/customer-ai', d: 'smart_toy', c: 'g' as Tint },
        { key: 'chatbot', label: t('neon.mobile.aiSettings'), href: '/admin/chatbot', d: 'auto_awesome', c: 'p' as Tint },
      ],
    }] : []),
    ...((manager || isOperator) ? [{
      title: t('neon.mobile.groups.admin'),
      items: [
        ...(manager ? [
          { key: 'users', label: t('nav.users'), href: '/admin/users', d: 'person_add', c: 'b' as Tint },
          { key: 'teams', label: t('nav.teams'), href: '/admin/teams', d: 'groups', c: 't' as Tint },
        ] : []),
        ...(isOperator ? [{ key: 'clients', label: t('nav.clients'), href: '/platform', d: 'apartment', c: 'r' as Tint }] : []),
      ],
    }] : []),
  ];

  return (
    <div role="dialog" aria-modal="true" aria-label={t('neon.mobile.allPages')} className="sm:hidden" style={{ position: 'fixed', inset: 0, zIndex: 50 }}>
      <button type="button" onClick={onClose} aria-label={t('neon.mobile.close')} className="neo-fade" style={{ position: 'absolute', inset: 0, border: 0, background: 'rgba(0,0,0,.55)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)', cursor: 'pointer' }} />
      <div
        className="neo-sheetup"
        style={{
          position: 'absolute', left: 0, right: 0, bottom: 0, lineHeight: 'normal', padding: '12px 16px max(34px, calc(env(safe-area-inset-bottom) + 12px))', borderRadius: '30px 30px 0 0',
          background: 'var(--card)', backdropFilter: 'blur(30px) saturate(1.6)', WebkitBackdropFilter: 'blur(30px) saturate(1.6)', borderTop: '1px solid var(--line)',
          display: 'flex', flexDirection: 'column', gap: 14, maxHeight: 'calc(100dvh - env(safe-area-inset-top) - 24px)', overflowY: 'auto', color: 'var(--text)',
        }}
      >
        <span aria-hidden="true" style={{ alignSelf: 'center', width: 40, height: 4, borderRadius: 4, background: 'var(--card3)', flex: 'none' }} />
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 18 }}>{t('neon.mobile.allPages')}</span>
          <button type="button" onClick={onClose} aria-label={t('neon.mobile.close')} style={{ width: 36, height: 36, borderRadius: '50%', border: 0, background: 'var(--card2)', color: 'var(--text)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
            <Icon name="close" size={20} fv="'wght' 500" />
          </button>
        </div>
        {groups.map((g) => (
          <div key={g.title} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ fontSize: 12, color: 'var(--dim)' }}>{g.title}</span>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 4 }}>
              {g.items.map((q) => (
                <Link
                  key={q.key}
                  href={q.href}
                  className="neo-tile"
                  aria-current={pathname?.startsWith(q.href) ? 'page' : undefined}
                  style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, padding: '8px 2px', borderRadius: 14, color: 'var(--text)', textDecoration: 'none', fontSize: 11, textAlign: 'center' }}
                >
                  <span style={{ width: 44, height: 44, borderRadius: '50%', background: TINT[q.c][0], color: TINT[q.c][1], display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name={q.d} size={23} fv={FILL_ON} />
                  </span>
                  {q.label}
                </Link>
              ))}
            </div>
          </div>
        ))}
        {/* Who is signed in: settings, language, sync and sign-out live here. */}
        <div style={{ borderTop: '1px solid var(--line)', paddingTop: 6 }}>
          <AccountMenu variant="bar" />
        </div>
      </div>
    </div>
  );
}
