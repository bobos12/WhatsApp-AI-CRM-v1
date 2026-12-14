import { splitMinutes, type Action, type ActionType, type Condition, type Draft, type Options, type Trigger } from './model';

type T = (k: string, o?: Record<string, unknown>) => string;

/** Material glyph per step, shared by the cards and the builder. */
export const ACTION_ICON: Record<ActionType, string> = {
  send_template: 'chat',
  hand_to_ai: 'smart_toy',
  assign: 'group',
  add_tag: 'sell',
  set_status: 'swap_vert',
  create_task: 'task_alt',
  notify: 'notifications',
  update_sheet_row: 'table_chart',
  append_sheet_row: 'post_add',
  wait: 'hourglass_top',
};

export const TRIGGER_ICON: Record<Trigger['type'], string> = {
  'lead.created': 'person_add',
  'lead.status_changed': 'swap_vert',
  'lead.score_reached': 'local_fire_department',
  'conversation.no_reply': 'schedule',
  'tag.added': 'sell',
  'message.received': 'forum',
};

const nameOf = (list: Array<{ id: string; name: string }> | undefined, id?: string) => list?.find((x) => x.id === id)?.name;

export function duration(t: T, minutes: number) {
  const { n, unit } = splitMinutes(minutes);
  return t(`auto.units.${unit}`, { count: n });
}

/** "A new row in LEADS OF FATEEN", "AI score 90 or higher"… */
export function triggerSentence(t: T, tr: Trigger, o: Options | null): string {
  const status = (s: string) => t(`leads:status.${s}`);
  switch (tr.type) {
    case 'lead.created': {
      if (tr.sourceIds.length === 1) {
        const src = o?.sources.find((s) => s.id === tr.sourceIds[0]);
        if (src) return t(['GOOGLE_SHEETS', 'GOOGLE_FORMS'].includes(src.type) ? 'auto.trigger.lead.created.row' : 'auto.trigger.lead.created.from', { source: src.name });
      }
      if (tr.sourceIds.length > 1) return t('auto.trigger.lead.created.fromMany', { count: tr.sourceIds.length });
      if (tr.sourceTypes.length) return t('auto.trigger.lead.created.from', { source: tr.sourceTypes.map((ty) => t(`catalog.${ty}.name`)).join(' / ') });
      return t('auto.trigger.lead.created.any');
    }
    case 'lead.status_changed':
      return tr.to.length ? t('auto.trigger.lead.status_changed.to', { status: tr.to.map(status).join(' / ') }) : t('auto.trigger.lead.status_changed.any');
    case 'lead.score_reached':
      return t('auto.trigger.lead.score_reached.sentence', { min: tr.min });
    case 'conversation.no_reply':
      return t('auto.trigger.conversation.no_reply.sentence', { hours: tr.hours });
    case 'tag.added':
      return t('auto.trigger.tag.added.sentence', { tag: tr.tag || '…' });
    case 'message.received':
      if (tr.keyword) return t('auto.trigger.message.received.keyword', { keyword: tr.keyword });
      return tr.firstOnly ? t('auto.trigger.message.received.first') : t('auto.trigger.message.received.any');
  }
}

export function actionSentence(t: T, a: Action, o: Options | null): string {
  switch (a.type) {
    case 'send_template': {
      const name = o?.templates.find((x) => x.id === a.templateId)?.name;
      return name ? t('auto.action.send_template.sentence', { name }) : t('auto.action.send_template.label');
    }
    case 'hand_to_ai': return t('auto.action.hand_to_ai.label');
    case 'assign': {
      if (a.mode === 'user') return t('auto.action.assign.user', { name: nameOf(o?.users, a.userId) ?? '…' });
      if (a.mode === 'team') return t('auto.action.assign.team', { name: nameOf(o?.teams, a.teamId) ?? '…' });
      return t('auto.action.assign.round_robin');
    }
    case 'add_tag': return t('auto.action.add_tag.sentence', { tag: a.tag || '…' });
    case 'set_status': return t('auto.action.set_status.sentence', { status: t(`leads:status.${a.status}`) });
    case 'create_task': return a.title ? t('auto.action.create_task.sentence', { title: a.title }) : t('auto.action.create_task.label');
    case 'notify': {
      if (a.to === 'user') return t('auto.action.notify.user', { name: nameOf(o?.users, a.userId) ?? '…' });
      return t(`auto.action.notify.${a.to}`);
    }
    case 'update_sheet_row': return t('auto.action.update_sheet_row.label');
    case 'append_sheet_row': {
      const name = nameOf(o?.sources, a.sourceId);
      return name ? t('auto.action.append_sheet_row.sentence', { name }) : t('auto.action.append_sheet_row.label');
    }
    case 'wait': return t('auto.action.wait.sentence', { d: duration(t, a.minutes) });
  }
}

export function conditionSentence(t: T, c: Condition, o: Options | null): string {
  switch (c.type) {
    case 'has_tag': case 'not_tag': return t(`auto.cond.${c.type}.sentence`, { tag: c.tag || '…' });
    case 'status_is': return t('auto.cond.status_is.sentence', { status: c.statuses.map((s) => t(`leads:status.${s}`)).join(' / ') });
    case 'score_gte': return t('auto.cond.score_gte.sentence', { min: c.min });
    case 'source_is': return t('auto.cond.source_is.sentence', { source: c.sourceIds.map((id) => nameOf(o?.sources, id) ?? '…').join(' / ') || '…' });
    case 'has_consent': return t('auto.cond.has_consent.label');
    case 'field': return t('auto.cond.field.sentence', { key: c.key, op: t(`auto.cond.field.ops.${c.op}`), value: c.value ?? '' }).trim();
  }
}

/** A name from what the automation does, for when the person leaves it blank. */
export function suggestName(t: T, d: Draft, o: Options | null) {
  const first = d.actions[0];
  const when = triggerSentence(t, d.trigger, o);
  return first ? `${when} ${t('auto.arrow')} ${actionSentence(t, first, o)}`.slice(0, 120) : when.slice(0, 120);
}
