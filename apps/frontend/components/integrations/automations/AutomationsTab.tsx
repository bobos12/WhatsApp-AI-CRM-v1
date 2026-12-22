'use client';

import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { api, errorMessage } from '@/lib/api';
import { peek, remember } from '@/lib/api-cache';
import { useToast } from '@/hooks/useToast';
import { useLiveData } from '@/hooks/useLiveData';
import { Glass } from '@/components/neon/glass';
import { Icon } from '@/components/neon/primitives';
import { usePhone } from '@/components/neon/NeonShell';
import { relativeTime } from '@/components/pages';
import { AutomationBuilder } from './AutomationBuilder';
import { ACTION_ICON, actionSentence, triggerSentence } from './describe';
import { blankAction, blankTrigger, type Automation, type AutomationFeed, type Draft, type Options } from './model';
import { RECIPE_KEYS, recipeDraft, type RecipeKey } from './recipes';

const SECTION_LABEL: CSSProperties = { fontSize: 11, fontWeight: 600, letterSpacing: '.08em', color: 'var(--dim)', marginTop: 6 };
const CHIP: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 8, height: 38, padding: '0 14px', borderRadius: 12, fontSize: 12, maxWidth: '100%', boxSizing: 'border-box' };

const toDraft = (a: Automation): Draft => ({
  id: a.id, name: a.name, isActive: a.isActive, stopOnReply: a.stopOnReply, recipeKey: a.recipeKey ?? undefined,
  trigger: a.trigger, conditions: a.conditions ?? [], actions: a.actions,
});

export function AutomationsTab({ manager }: { manager: boolean }) {
  const { t, i18n } = useTranslation(['integrations', 'leads']);
  const { error: toastError, info } = useToast();
  const phone = usePhone();
  const rtl = i18n.dir() === 'rtl';

  const [list, setList] = useState<Automation[] | null>(() => peek<Automation[]>('lead-automations') ?? null);
  const [options, setOptions] = useState<Options | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const rows = await api.get<Automation[]>('/api/integrations/automations');
      setList(rows);
      remember('lead-automations', rows);
    } catch (err) {
      toastError(errorMessage(err));
      setList((l) => l ?? []);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const loadOptions = useCallback(async () => {
    try {
      setOptions(await api.get<Options>('/api/integrations/automations/options'));
    } catch {
      /* the builder still works with ids; names fill in on the next load */
    }
  }, []);
  useEffect(() => { void load(); void loadOptions(); }, [load, loadOptions]);
  useLiveData(['automations'], () => void load());
  useLiveData(['integrations', 'templates'], () => void loadOptions());
  useLiveData(['integrations'], () => void load());

  const edit = (d: Draft) => {
    setDraft(d);
    setOpen(true);
  };
  const startNew = () => {
    if (!manager) return info(t('auto.notManager'));
    edit({ name: '', isActive: true, stopOnReply: true, trigger: blankTrigger('lead.created'), conditions: [], actions: [blankAction('send_template', options)] });
  };
  const startRecipe = (key: RecipeKey) => {
    if (!manager) return info(t('auto.notManager'));
    edit(recipeDraft(key, t, options));
  };

  const toggle = async (a: Automation) => {
    if (!manager) return info(t('auto.notManager'));
    const isActive = !a.isActive;
    setList((l) => l?.map((x) => (x.id === a.id ? { ...x, isActive } : x)) ?? l);
    try {
      await api.post(`/api/integrations/automations/${a.id}/active`, { isActive });
    } catch (err) {
      setList((l) => l?.map((x) => (x.id === a.id ? { ...x, isActive: !isActive } : x)) ?? l);
      toastError(errorMessage(err));
    }
  };

  const usedRecipes = new Set((list ?? []).map((a) => a.recipeKey).filter(Boolean));
  const recipes = RECIPE_KEYS.filter((k) => !usedRecipes.has(k));
  const arrow = rtl ? 'arrow_back' : 'arrow_forward';

  return (
    <>
      <div className="neo-rise" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <span style={{ fontSize: 13, color: 'var(--muted)' }}>
          <Trans t={t} i18nKey="auto.intro" components={{ b: <b style={{ color: 'var(--text)', fontWeight: 600 }} /> }} />
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
        <button
          type="button"
          onClick={async () => { setRefreshing(true); await load(); setRefreshing(false); }}
          disabled={refreshing}
          className="neo-pill"
          aria-label={t('auto.live.refresh')}
          title={t('auto.live.refresh')}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 42, padding: '0 16px', borderRadius: 999, border: '1px solid var(--line2)', background: 'var(--card)', color: 'var(--text)', font: 'inherit', fontSize: 13, cursor: refreshing ? 'default' : 'pointer', whiteSpace: 'nowrap' }}
        >
          <Icon name="refresh" size={18} style={refreshing ? { animation: 'neo-spin 1s linear infinite' } : undefined} />
          {t('auto.live.refresh')}
        </button>
        {manager && (
          <button
            type="button"
            onClick={startNew}
            className="neo-pill"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 8, height: 42, padding: '0 18px', borderRadius: 999, font: 'inherit', fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap', background: '#3DF5A6', color: '#062417', border: 0, fontWeight: 600, boxShadow: '0 8px 24px -10px rgba(61,245,166,.7)' }}
          >
            <Icon name="add" size={18} fv="'FILL' 1, 'wght' 500" />
            {t('auto.new')}
          </button>
        )}
        </span>
      </div>

      <section style={{ display: 'flex', flexDirection: 'column', gap: phone ? 10 : 14 }}>
        {list === null ? (
          [0, 1].map((i) => <span key={i} className="skeleton neo-rise" style={{ height: 116, borderRadius: 22 }} />)
        ) : list.length === 0 ? (
          <div className="neo-rise" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '18px 20px', borderRadius: 22, border: '1px dashed var(--line2)', color: 'var(--muted)', fontSize: 13 }}>
            <Icon name="smart_toy" size={22} fv="'FILL' 0, 'wght' 400" />
            {t('auto.empty')}
          </div>
        ) : (
          list.map((a, n) => {
            const failing = a.failed7d > 0;
            const status = [
              a.isActive ? t('auto.running') : t('auto.paused'),
              a.runCount ? t('auto.runs', { count: a.runCount }) : null,
              a.lastRunAt ? t('auto.lastRun', { time: relativeTime(new Date(a.lastRunAt), i18n.language) }) : null,
              a.waiting ? t('auto.waiting', { count: a.waiting }) : null,
            ].filter(Boolean).join(' · ');
            return (
              <Glass
                as="article"
                key={a.id}
                glass={`au${n}`}
                className="neo-card neo-rise"
                style={{ position: 'relative', background: 'var(--card)', border: '1px solid var(--line)', animationDelay: `${(0.1 + Math.min(n, 8) * 0.06).toFixed(2)}s`, borderRadius: 22, padding: phone ? 14 : '18px 20px', display: 'flex', flexDirection: 'column', gap: 14 }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <button
                    type="button"
                    onClick={() => edit(toDraft(a))}
                    style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2, padding: 0, border: 0, background: 'transparent', color: 'inherit', font: 'inherit', textAlign: 'start', cursor: 'pointer' }}
                  >
                    <span style={{ fontSize: 15, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}><bdi>{a.name}</bdi></span>
                    <span style={{ fontSize: 12, color: 'var(--muted)' }}>{status}</span>
                    {failing && (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, color: 'var(--ambT)' }}>
                        <Icon name="error" size={14} fv="'FILL' 0, 'wght' 500" />
                        {t('auto.failed7d', { count: a.failed7d })}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => edit(toDraft(a))}
                    className="neo-pill"
                    aria-label={t('auto.edit')}
                    title={t('auto.edit')}
                    style={{ flex: 'none', width: 34, height: 34, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', background: 'var(--card2)', color: 'var(--text)', border: '1px solid var(--line)' }}
                  >
                    <Icon name={manager ? 'edit' : 'visibility'} size={17} fv="'FILL' 0, 'wght' 400" />
                  </button>
                  <Switch on={a.isActive} onChange={() => toggle(a)} label={t('auto.toggle')} disabled={!manager} />
                </div>
                <div style={{ display: 'flex', flexDirection: phone ? 'column' : 'row', flexWrap: phone ? 'nowrap' : 'wrap', alignItems: phone ? 'flex-start' : 'center', gap: phone ? 4 : 8, opacity: a.isActive ? 1 : 0.55, transition: 'opacity .3s' }}>
                  <span style={{ ...CHIP, background: 'rgba(255,181,71,.12)', color: 'var(--ambT)', fontWeight: 600 }}>
                    <Icon name="bolt" size={18} fv="'FILL' 1" />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t('auto.whenChip', { trigger: triggerSentence(t, a.trigger, options) })}</span>
                  </span>
                  {a.actions.map((s, i) => (
                    <span key={i} style={{ display: 'contents' }}>
                      <Icon name={phone ? 'arrow_downward' : arrow} size={phone ? 16 : 18} style={{ color: 'var(--dim)', marginInlineStart: phone ? 14 : 0 }} />
                      <span style={{ ...CHIP, background: 'var(--card2)', border: '1px solid var(--line)' }}>
                        <Icon name={ACTION_ICON[s.type]} size={18} style={{ color: 'var(--accT)' }} />
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}><bdi>{actionSentence(t, s, options)}</bdi></span>
                      </span>
                    </span>
                  ))}
                </div>
                {a.feed && <LiveFeed feed={a.feed} active={a.isActive} manager={manager} onSynced={load} />}
              </Glass>
            );
          })
        )}
      </section>

      {manager && recipes.length > 0 && (
        <>
          <span className="neo-rise" style={SECTION_LABEL}>{t('auto.recipesTitle')}</span>
          <div className="neo-rise" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {recipes.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => startRecipe(k)}
                className="neo-pill"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 36, padding: '0 14px', borderRadius: 999, border: '1px solid var(--line2)', background: 'var(--card)', color: 'var(--text)', font: 'inherit', fontSize: 12, cursor: 'pointer', backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)' }}
              >
                <Icon name="add" size={16} fv="'FILL' 0, 'wght' 400" />
                {t(`auto.recipes.${k}.chip`)}
              </button>
            ))}
          </div>
        </>
      )}

      <AutomationBuilder
        open={open}
        initial={draft}
        options={options}
        manager={manager}
        onClose={() => setOpen(false)}
        onSaved={(saved) => {
          setList((l) => {
            const rows = l ?? [];
            return rows.some((x) => x.id === saved.id) ? rows.map((x) => (x.id === saved.id ? { ...x, ...saved } : x)) : [...rows, saved];
          });
          setOpen(false);
          void load();
        }}
        onDeleted={(id) => {
          setList((l) => l?.filter((x) => x.id !== id) ?? l);
          setOpen(false);
        }}
      />
    </>
  );
}

/** The design's 46×26 switch (knob right when on); slides with a transform, not layout. */
function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: () => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      title={label}
      onClick={onChange}
      disabled={disabled}
      style={{ flex: 'none', position: 'relative', width: 46, height: 26, borderRadius: 999, border: 0, padding: 0, cursor: disabled ? 'default' : 'pointer', background: on ? '#3DF5A6' : 'var(--card3)', transition: 'background .2s', opacity: disabled ? 0.6 : 1 }}
    >
      <span
        style={{
          position: 'absolute', top: 3, left: 3, width: 20, height: 20, borderRadius: '50%', background: '#FFFFFF', boxShadow: '0 1px 3px rgba(0,0,0,.35)',
          transform: on ? 'translateX(20px)' : 'none', transition: 'transform .25s cubic-bezier(.16,1,.3,1)',
        }}
      />
    </button>
  );
}

const RUN_TONE: Record<string, string> = { COMPLETED: 'var(--accT)', FAILED: 'var(--redT)', SKIPPED: 'var(--ambT)', WAITING: 'var(--ambT)', CANCELLED: 'var(--muted)', PENDING: 'var(--muted)', RUNNING: 'var(--muted)' };

/** Ticks so "checked 2m ago · next in 3m" stays true without refetching. */
function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

function LiveFeed({ feed, active, manager, onSynced }: { feed: AutomationFeed; active: boolean; manager: boolean; onSynced: () => void }) {
  const { t, i18n } = useTranslation('integrations');
  const { error: toastError, success } = useToast();
  const now = useNow(1_000);
  const [syncing, setSyncing] = useState<string | null>(null);
  const ago = (iso: string) => {
    const sec = Math.round((now - new Date(iso).getTime()) / 1000);
    if (sec >= 86_400) return relativeTime(new Date(iso), i18n.language);
    const rtf = new Intl.RelativeTimeFormat(i18n.language, { numeric: 'auto', style: 'short' });
    return sec < 60 ? rtf.format(0, 'second') : sec < 3600 ? rtf.format(-Math.floor(sec / 60), 'minute') : rtf.format(-Math.floor(sec / 3600), 'hour');
  };
  const mins = (ms: number) => Math.max(0, Math.ceil(ms / 60_000));

  const sync = async (id: string) => {
    setSyncing(id);
    try {
      const r = await api.post<{ recorded: number }>(`/api/integrations/${id}/sync`, {});
      success(r.recorded ? t('auto.live.found', { count: r.recorded }) : t('auto.live.nothingNew'));
      onSynced();
    } catch (err) {
      toastError(errorMessage(err));
    } finally {
      setSyncing(null);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 12, borderTop: '1px solid var(--line)', fontSize: 12 }}>
      {feed.sources.map((src) => {
        const next = src.polled && src.lastSyncAt ? new Date(src.lastSyncAt).getTime() + src.pollIntervalSec * 1000 - now : null;
        const healthy = src.status !== 'NEEDS_ATTENTION' && src.status !== 'DISCONNECTED';
        const parts = [
          src.polled && src.lastSyncAt ? t('auto.live.checked', { time: ago(src.lastSyncAt) }) : null,
          active && next !== null ? (next > 60_000 ? t('auto.live.nextIn', { count: mins(next) }) : next > 1_000 ? t('auto.live.nextInSec', { count: Math.ceil(next / 1000) }) : t('auto.live.nextSoon')) : null,
          src.lastRow ? t('auto.live.lastRow', { row: src.lastRow }) : null,
          src.lastLeadAt ? t('auto.live.lastLead', { time: ago(src.lastLeadAt) }) : null,
        ].filter(Boolean);
        return (
          <div key={src.id} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', color: 'var(--muted)' }}>
            <span
              aria-hidden
              style={{ flex: 'none', width: 8, height: 8, borderRadius: '50%', background: !healthy ? 'var(--redT)' : active ? '#3DF5A6' : 'var(--dim)', animation: healthy && active ? 'neo-blink 2s ease-in-out infinite' : undefined }}
            />
            <bdi style={{ color: 'var(--text)', fontWeight: 500 }}>{src.name}</bdi>
            {!healthy && <span style={{ color: 'var(--redT)' }}>{t('auto.live.attention')}</span>}
            {parts.length > 0 && <span className="neo-num" style={{ letterSpacing: 0 }}>{parts.join(' · ')}</span>}
            {manager && src.polled && (
              <button
                type="button"
                onClick={() => sync(src.id)}
                disabled={syncing === src.id}
                className="neo-pill"
                style={{ marginInlineStart: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6, height: 30, padding: '0 12px', borderRadius: 999, border: '1px solid var(--line2)', background: 'var(--card2)', color: 'var(--text)', font: 'inherit', fontSize: 12, cursor: syncing === src.id ? 'default' : 'pointer' }}
              >
                <Icon name="sync" size={16} style={syncing === src.id ? { animation: 'neo-spin 1s linear infinite' } : undefined} />
                {t('auto.live.checkNow')}
              </button>
            )}
          </div>
        );
      })}
      {feed.sources.flatMap((src) => src.pending ?? []).map((p) => {
        const left = Math.ceil((new Date(p.readyAt).getTime() - now) / 1000);
        return (
          <div key={p.row} className="neo-fade" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', borderRadius: 12, background: 'rgba(255,181,71,.08)', color: 'var(--ambT)' }}>
            <Icon name="hourglass_top" size={16} />
            <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {t('auto.live.pending', { row: p.row })} <bdi dir="auto" style={{ color: 'var(--text)' }}>{p.name}</bdi>
            </span>
            <span className="neo-num" style={{ marginInlineStart: 'auto', flex: 'none', letterSpacing: 0 }}>
              {left > 0 ? t('auto.live.pendingIn', { count: left }) : t('auto.live.nextSoon')}
            </span>
          </div>
        );
      })}
      {feed.recent.length > 0 && (
        <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
          {feed.recent.map((r) => {
            const code = r.errorCode ? t(`auto.codes.${r.errorCode}`) : '';
            const why = r.errorCode && code !== `auto.codes.${r.errorCode}` ? code : t(`auto.runStatus.${r.status}`);
            return (
              <li key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                <span aria-hidden style={{ flex: 'none', width: 6, height: 6, borderRadius: '50%', background: RUN_TONE[r.status] ?? 'var(--muted)' }} />
                <bdi dir="auto" style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text)' }}>{r.contact ? r.contact.name || r.contact.phone : '—'}</bdi>
                <span style={{ flex: 'none', color: RUN_TONE[r.status] ?? 'var(--muted)' }}>{why}</span>
                <span className="neo-num" style={{ flex: 'none', marginInlineStart: 'auto', color: 'var(--dim)', letterSpacing: 0 }}>{ago(r.startedAt)}</span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
