'use client';

import { useLanguage } from '@/components/providers/I18nProvider';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useTranslation } from 'react-i18next';
import { useLiveCounts } from '../../hooks/useLiveCounts';
import { useLeadAlerts } from '../../hooks/useLeadAlerts';
import { useOperatorAccess } from '../../hooks/useOperatorAccess';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useGlobalBot } from '../../hooks/useGlobalBot';
import { isManager } from '../../lib/roles';
import { formatPhone } from '../../lib/phone';
import { useTheme } from '../providers/ThemeProvider';
import { useWhatsAppConnection } from '../whatsapp/WhatsAppConnectProvider';
import ConnectWhatsAppModal from '../whatsapp/ConnectWhatsAppModal';
import NotificationBell from '../notifications/NotificationBell';
import { Glass } from '../neon/glass';
import { Icon, LogoTile, BRAND, FILL_ON, FILL_OFF } from '../neon/primitives';
import { visibleGroups, isActive, SETTINGS_ITEM, type LiveKey, type NavItem } from './nav-config';

const STORE_KEY = 'neon-sidebar';
const EASE = 'cubic-bezier(.16,1,.3,1)';

/** "+99" past ninety-nine, as the design writes it. */
export const navBadge = (n: number | null | undefined): string | false =>
  typeof n === 'number' && n > 0 ? (n > 99 ? '+99' : n.toLocaleString('en-US')) : false;

/**
 * The Neon sidebar: a frosted glass panel on the storm, collapsible to an
 * 84px icon rail. Collapsed state is remembered; below 1024px it is always
 * the rail so the workspace keeps its width.
 */
export default function Sidebar() {
  const pathname = usePathname();
  const { data: session } = useSession();
  const { t } = useTranslation('sidebar');
  const { isOperator } = useOperatorAccess();
  const { unreadChats } = useLiveCounts();
  const { needsAttention } = useLeadAlerts();
  const { theme, setTheme } = useTheme();
  const large = useMediaQuery('(min-width: 1024px)');
  const [side, setSide] = useState(false); // true = collapsed by choice
  const light = theme === 'light';

  useEffect(() => {
    try { setSide(localStorage.getItem(STORE_KEY) === 'collapsed'); } catch { /* storage blocked */ }
  }, []);
  const sideRef = useRef(side);
  useEffect(() => { sideRef.current = side; }, [side]);
  const toggleSide = useCallback(() => {
    const next = !sideRef.current;
    setSide(next);
    try { localStorage.setItem(STORE_KEY, next ? 'collapsed' : 'expanded'); } catch { /* storage blocked */ }
  }, []);

  // Ctrl/⌘ + B, as in most desktop apps.
  useEffect(() => {
    if (!large) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        toggleSide();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [large, toggleSide]);

  const collapsed = side || !large;
  const expanded = !collapsed;

  const role = (session?.user as { role?: string } | undefined)?.role;
  const groups = visibleGroups({ manager: isManager(role), operator: isOperator });
  const counts: Record<LiveKey, number | null> = { unreadChats, leadsNeedsAttention: needsAttention };
  const main = groups.find((g) => g.key === 'workspace')?.items ?? [];
  const rest: NavItem[] = [...groups.filter((g) => g.key !== 'workspace').flatMap((g) => g.items), SETTINGS_ITEM];

  const rtl = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
  const sideIcon = rtl
    ? (collapsed ? 'right_panel_open' : 'right_panel_close')
    : (collapsed ? 'left_panel_open' : 'left_panel_close');
  const sideLabel = collapsed ? t('expand') : t('collapse');
  const navJ = collapsed ? 'center' : 'flex-start';
  const navPad = collapsed ? '0' : '18px';

  return (
    <Glass
      as="aside"
      glass="side"
      className="hidden sm:flex"
      style={{
        position: 'relative', zIndex: 1, lineHeight: 'normal',
        flex: collapsed ? '0 0 84px' : '1 1 248px', maxWidth: collapsed ? 84 : 272,
        transition: `flex-basis .4s ${EASE}, max-width .4s ${EASE}`,
        boxSizing: 'border-box', padding: '20px 14px 14px', flexDirection: 'column', gap: 16, alignSelf: 'stretch',
        borderRadius: 32, background: 'var(--glass)', border: '1px solid var(--line)',
        boxShadow: '0 30px 60px -30px rgba(0,0,0,.7), inset 0 1px 0 var(--line)', color: 'var(--muted)',
        overflow: 'hidden',
      }}
    >
      <div style={{ display: 'flex', flexDirection: collapsed ? 'column' : 'row', alignItems: 'center', gap: 10, padding: `0 ${collapsed ? '0' : '6px'}` }}>
        <Link href="/dashboard" aria-label={t('neon.logoLabel')} style={{ display: 'flex', borderRadius: 12 }}>
          <LogoTile tile={38} glyph={28} radius={12} label={t('neon.logoLabel')} />
        </Link>
        {expanded && (
          <span className="neo-num" style={{ flex: 1, fontSize: 18, fontWeight: 500, color: 'var(--text)', letterSpacing: 'normal' }}>{BRAND}</span>
        )}
        <NotificationBell placement="neon" />
        <button
          type="button"
          onClick={toggleSide}
          aria-label={sideLabel}
          title={sideLabel}
          aria-expanded={expanded}
          aria-keyshortcuts="Control+B Meta+B"
          className="neo-thm"
          style={{ flex: 'none', position: 'relative', width: 38, height: 38, borderRadius: '50%', border: '1px solid var(--line)', background: 'var(--card2)', color: 'var(--text)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
        >
          <Icon name={sideIcon} size={20} fv="'FILL' 0, 'wght' 400" />
        </button>
      </div>

      {/* Everything below the header scrolls if the window is short. */}
      <div className="neo-noscroll" style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', margin: '0 -14px', padding: '0 14px', display: 'flex', flexDirection: 'column', gap: 14 }}>
        <nav aria-label={t('common:a11y.mainNav')} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          {main.map((item) => {
            const active = isActive(pathname, item);
            const label = t(`nav.${item.key}`);
            const badge = item.liveKey ? navBadge(counts[item.liveKey]) : false;
            return (
              <Link
                key={item.key}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className="neo-nav"
                title={label}
                style={{
                  position: 'relative', display: 'flex', alignItems: 'center', justifyContent: navJ, gap: 14, height: 42, padding: `0 ${navPad}`, borderRadius: 999,
                  color: active ? '#062417' : 'var(--muted)', background: active ? '#3DF5A6' : undefined,
                  boxShadow: active ? '0 8px 28px -6px rgba(61,245,166,.6)' : 'none', fontWeight: active ? 600 : 400, textDecoration: 'none',
                }}
              >
                <Icon name={item.symbol} size={21} fv={active ? FILL_ON : FILL_OFF} />
                {expanded && <span style={{ flex: 1, whiteSpace: 'nowrap' }}>{label}</span>}
                {expanded && badge && (
                  <span className="neo-num" style={{ fontSize: 11, padding: '1px 7px', borderRadius: 999, background: 'rgba(61,245,166,.14)', color: active ? '#062417' : 'var(--accT)', letterSpacing: 0 }}>{badge}</span>
                )}
              </Link>
            );
          })}
        </nav>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {expanded
            ? <span style={{ fontSize: 12, padding: '4px 18px 6px', color: 'var(--dim)', whiteSpace: 'nowrap' }}>{t('neon.section')}</span>
            : <span aria-hidden="true" style={{ height: 1, margin: '8px 14px', background: 'var(--line)' }} />}
          {rest.map((item) => {
            const active = isActive(pathname, item);
            const label = t(`nav.${item.key}`);
            return (
              <Link
                key={item.key}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className="neo-nav"
                title={label}
                style={{
                  display: 'flex', alignItems: 'center', justifyContent: navJ, gap: 14, height: 38, padding: `0 ${navPad}`, borderRadius: 999, textDecoration: 'none',
                  color: active ? '#062417' : 'var(--muted)', background: active ? '#3DF5A6' : undefined,
                  boxShadow: active ? '0 8px 28px -6px rgba(61,245,166,.6)' : undefined, fontWeight: active ? 600 : undefined,
                }}
              >
                <Icon name={item.symbol} size={21} fv={active ? FILL_ON : FILL_OFF} />
                {expanded && <span style={{ whiteSpace: 'nowrap' }}>{label}</span>}
              </Link>
            );
          })}
        </div>

        {collapsed ? (
          <button
            type="button"
            onClick={() => setTheme(light ? 'dark' : 'light')}
            className="neo-thm"
            aria-label={t('neon.toggleTheme')}
            title={t('neon.toggleTheme')}
            style={{ marginTop: 'auto', alignSelf: 'center', flex: 'none', width: 44, height: 44, borderRadius: '50%', border: '1px solid var(--line)', background: 'var(--card2)', color: 'var(--text)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
          >
            <Icon name={light ? 'dark_mode' : 'light_mode'} size={20} fv="'FILL' 1" />
          </button>
        ) : (
        <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'row', gap: 4, padding: 4, borderRadius: 999, background: 'var(--card2)', border: '1px solid var(--line)' }}>
          <button
            type="button"
            onClick={() => setTheme('light')}
            className="neo-thm"
            aria-label={t('neon.lightMode')}
            aria-pressed={light}
            style={{ flex: 1, height: 32, border: 0, borderRadius: 999, background: light ? 'var(--card)' : 'transparent', color: light ? 'var(--text)' : 'var(--muted)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, font: 'inherit', fontSize: 12, cursor: 'pointer' }}
          >
            <Icon name="light_mode" size={18} fv="'FILL' 1" />
            {expanded && <span>{t('neon.light')}</span>}
          </button>
          <button
            type="button"
            onClick={() => setTheme('dark')}
            className="neo-thm"
            aria-label={t('neon.darkMode')}
            aria-pressed={!light}
            style={{ flex: 1, height: 32, border: 0, borderRadius: 999, background: light ? 'transparent' : 'var(--card3)', color: light ? 'var(--muted)' : 'var(--text)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, font: 'inherit', fontSize: 12, cursor: 'pointer' }}
          >
            <Icon name="dark_mode" size={18} fv="'FILL' 1" />
            {expanded && <span>{t('neon.dark')}</span>}
          </button>
        </div>
        )}

        <LanguageButton expanded={expanded} />

        <WhatsAppBox expanded={expanded} />
      </div>
    </Glass>
  );
}

/** Connection status: the number, and whether the AI agent is answering. */
function WhatsAppBox({ expanded }: { expanded: boolean }) {
  const { t } = useTranslation('sidebar');
  const { status, connectedPhone, tenantless } = useWhatsAppConnection();
  const { enabled: botOn } = useGlobalBot();
  const [connectOpen, setConnectOpen] = useState(false);
  if (tenantless) return null;

  const connected = status === 'connected';
  const checking = status === null;
  const connecting = status === 'connecting';
  const broken = !connected && !checking;
  const dot = connected ? '#3DF5A6' : checking ? 'var(--dim)' : connecting ? 'var(--ambT)' : 'var(--redT)';
  const dotFg = connected ? 'var(--accT)' : dot;
  const label = connected ? t('neon.waConnected') : checking ? t('neon.waChecking') : connecting ? t('neon.waConnecting') : t('neon.waDisconnected');
  const open = broken ? () => setConnectOpen(true) : undefined;
  const Tag = broken ? 'button' : 'div';

  const box = expanded ? (
    <Tag
      {...(broken ? { type: 'button' as const, onClick: open } : {})}
      style={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 3, padding: '9px 14px', borderRadius: 16, background: 'var(--line)', border: '1px solid var(--line)', textAlign: 'start', font: 'inherit', color: 'inherit', cursor: broken ? 'pointer' : undefined }}
    >
      <span style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--text)', fontSize: 12.5 }}>
        <span className={connected ? 'neo-live' : undefined} style={{ flex: 'none', width: 7, height: 7, borderRadius: '50%', background: dot, color: dotFg }} />
        <span style={{ flex: 1, minWidth: 0 }}>{label}</span>
        {connected && connectedPhone && (
          <span className="neo-num" dir="ltr" style={{ fontSize: 11, color: 'var(--muted)', letterSpacing: 0, whiteSpace: 'nowrap' }}>{formatPhone(connectedPhone)}</span>
        )}
      </span>
      {broken && <span style={{ fontSize: 11, color: 'var(--muted)', paddingInlineStart: 15 }}>{t('neon.waReconnect')}</span>}
      {connected && botOn !== null && (
        <span style={{ fontSize: 11, color: 'var(--muted)', paddingInlineStart: 15 }}>{botOn ? t('neon.botOn') : t('neon.botOff')}</span>
      )}
    </Tag>
  ) : (
    <Tag
      {...(broken ? { type: 'button' as const, onClick: open } : {})}
      title={label}
      aria-label={label}
      style={{ alignSelf: 'center', flex: 'none', width: 44, height: 44, borderRadius: '50%', background: 'var(--line)', border: 0, padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: broken ? 'pointer' : undefined }}
    >
      <span className={connected ? 'neo-live' : undefined} style={{ width: 8, height: 8, borderRadius: '50%', background: dot, color: dotFg }} />
    </Tag>
  );

  return (
    <>
      {box}
      {broken && <ConnectWhatsAppModal open={connectOpen} onClose={() => setConnectOpen(false)} />}
    </>
  );
}

/** Switches between Arabic and English; shows the language it switches to. */
function LanguageButton({ expanded }: { expanded: boolean }) {
  const { t } = useTranslation('sidebar');
  const { language, setLanguage } = useLanguage();
  const next = language === 'ar' ? 'en' : 'ar';
  const label = next === 'ar' ? 'العربية' : 'English';
  return (
    <button
      type="button"
      onClick={() => setLanguage(next)}
      className="neo-thm"
      aria-label={t('neon.language', { lang: label })}
      title={t('neon.language', { lang: label })}
      lang={next}
      style={{
        marginTop: -8, alignSelf: expanded ? 'stretch' : 'center', flex: 'none', height: expanded ? 38 : 44, width: expanded ? 'auto' : 44,
        borderRadius: 999, border: '1px solid var(--line)', background: 'var(--card2)', color: 'var(--text)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, font: 'inherit', fontSize: 13, cursor: 'pointer',
      }}
    >
      {expanded ? (
        <><Icon name="translate" size={18} fv="'wght' 400" />{label}</>
      ) : (
        <span className="neo-num" style={{ fontSize: 13, fontWeight: 600, letterSpacing: 0 }}>{next === 'ar' ? 'ع' : 'EN'}</span>
      )}
    </button>
  );
}
