'use client';

import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useTranslation } from 'react-i18next';
import { motion, useReducedMotion } from 'motion/react';
import { isManager } from '@/lib/roles';
import { Icon } from '@/components/neon/primitives';
import { PageFrame, PageHeader } from '@/components/pages';
import { AutomationsTab } from '@/components/integrations/automations/AutomationsTab';
import LegacyAutomations from '@/components/automations/LegacyAutomations';

type Tab = 'leads' | 'replies';

/**
 * Automations: lead automations (trigger → conditions → steps) first, the
 * older keyword auto-replies and message flows in their own tab.
 */
export default function AutomationsPage() {
  const { t } = useTranslation('integrations');
  const { data: session } = useSession();
  const manager = isManager((session?.user as { role?: string } | undefined)?.role);
  const router = useRouter();
  const params = useSearchParams();
  const reduce = useReducedMotion();
  const [tab, setTab] = useState<Tab>(() => (params.get('tab') === 'replies' ? 'replies' : 'leads'));

  const pick = (next: Tab) => {
    setTab(next);
    router.replace(next === 'replies' ? '/automations?tab=replies' : '/automations', { scroll: false });
  };

  const items: Array<{ key: Tab; label: string; icon: string }> = [
    { key: 'leads', label: t('auto.page.tabLeads'), icon: 'bolt' },
    { key: 'replies', label: t('auto.page.tabReplies'), icon: 'quickreply' },
  ];

  return (
    <PageFrame>
      <PageHeader title={t('auto.page.title')} subtitle={t('auto.page.subtitle')} />
      <div role="tablist" className="neo-rise" style={{ animationDelay: '.05s', display: 'flex', gap: 2, padding: 4, borderRadius: 999, background: 'var(--card2)', border: '1px solid var(--line)', width: 'fit-content', maxWidth: '100%', boxSizing: 'border-box' }}>
        {items.map((it) => {
          const on = it.key === tab;
          return (
            <button
              key={it.key}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => pick(it.key)}
              className="neo-pill"
              style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', gap: 8, height: 38, padding: '0 16px', borderRadius: 999, border: 0, font: 'inherit', fontSize: 13, cursor: 'pointer', background: 'transparent', color: on ? 'var(--text)' : 'var(--muted)', fontWeight: on ? 600 : 400, transition: 'color .2s' }}
            >
              {on && (
                <motion.span
                  layoutId="automations-tab"
                  transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 520, damping: 40 }}
                  style={{ position: 'absolute', inset: 0, borderRadius: 999, background: 'var(--card)', boxShadow: '0 1px 2px rgba(0,0,0,.12)', border: '1px solid var(--line)' }}
                />
              )}
              <Icon name={it.icon} size={18} fv={`'FILL' ${on ? 1 : 0}, 'wght' 500`} style={{ position: 'relative' }} />
              <span style={{ position: 'relative' }}>{it.label}</span>
            </button>
          );
        })}
      </div>
      {tab === 'leads' ? <AutomationsTab manager={manager} /> : <LegacyAutomations />}
    </PageFrame>
  );
}
