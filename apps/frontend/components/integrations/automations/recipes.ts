import { blankAction, SHEET_SOURCE_TYPES, type Draft, type Options } from './model';

type T = (k: string, o?: Record<string, unknown>) => string;

/**
 * Ready-made automations. Picking one opens the builder already filled in;
 * nothing is saved until the person confirms (a template has to be chosen).
 * The first four are the spec's; the rest are the design's chips.
 */
export const RECIPE_KEYS = [
  'sheet_welcome', 'hot_lead', 'status_sync', 'no_reply',
  'meta_welcome', 'reply_interested', 'deal_thanks', 'lead_to_sheet', 'tag_assign',
] as const;
export type RecipeKey = (typeof RECIPE_KEYS)[number];

export function recipeDraft(key: RecipeKey, t: T, o: Options | null): Draft {
  const base = { name: t(`auto.recipes.${key}.name`), isActive: true, stopOnReply: true, recipeKey: key, conditions: [] };
  const template = () => blankAction('send_template', o);
  const firstSheet = o?.sources.find((s) => SHEET_SOURCE_TYPES.includes(s.type));
  switch (key) {
    case 'sheet_welcome':
      return {
        ...base,
        trigger: { type: 'lead.created', sourceIds: firstSheet ? [firstSheet.id] : [], sourceTypes: firstSheet ? [] : SHEET_SOURCE_TYPES },
        actions: [template(), { type: 'hand_to_ai' }, { type: 'assign', mode: 'round_robin' }],
      };
    case 'hot_lead':
      return {
        ...base,
        trigger: { type: 'lead.score_reached', min: 90 },
        actions: [
          { type: 'create_task', title: t('auto.recipes.hot_lead.task'), dueInHours: 2, assignTo: 'owner' },
          { type: 'notify', to: 'owner' },
        ],
      };
    case 'status_sync':
      return { ...base, trigger: { type: 'lead.status_changed', to: [] }, actions: [{ type: 'update_sheet_row' }] };
    case 'no_reply':
      return {
        ...base,
        trigger: { type: 'conversation.no_reply', hours: 24 },
        actions: [template(), { type: 'add_tag', tag: t('auto.recipes.no_reply.tag') }],
      };
    case 'meta_welcome':
      return {
        ...base,
        trigger: { type: 'lead.created', sourceIds: [], sourceTypes: ['META_LEAD_ADS'] },
        actions: [template(), { type: 'hand_to_ai' }],
      };
    case 'reply_interested':
      return {
        ...base,
        trigger: { type: 'message.received', firstOnly: true },
        conditions: [{ type: 'status_is', statuses: ['NEW_LEAD'] }],
        actions: [{ type: 'set_status', status: 'WARM' }],
      };
    case 'deal_thanks':
      return { ...base, trigger: { type: 'lead.status_changed', to: ['CUSTOMER'] }, actions: [template()] };
    case 'lead_to_sheet':
      return { ...base, trigger: { type: 'lead.created', sourceIds: [], sourceTypes: [] }, actions: [blankAction('append_sheet_row', o)] };
    case 'tag_assign':
      return {
        ...base,
        trigger: { type: 'tag.added', tag: 'VIP' },
        actions: [o?.teams[0] ? { type: 'assign', mode: 'team', teamId: o.teams[0].id } : { type: 'assign', mode: 'round_robin' }],
      };
  }
}
