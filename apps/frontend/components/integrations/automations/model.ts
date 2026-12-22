/**
 * The automation contract as the builder sees it. Mirrors
 * apps/backend/src/integrations/automations/types.ts (the server validates).
 */

export const LEAD_STATUSES = ['NEW_LEAD', 'QUALIFIED', 'HOT', 'WARM', 'COLD', 'CUSTOMER', 'LOST', 'NOT_INTERESTED', 'SPAM'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export type Trigger =
  | { type: 'lead.created'; sourceIds: string[]; sourceTypes: string[]; newOnly?: boolean }
  | { type: 'lead.status_changed'; to: LeadStatus[] }
  | { type: 'lead.score_reached'; min: number }
  | { type: 'conversation.no_reply'; hours: number }
  | { type: 'tag.added'; tag: string }
  | { type: 'message.received'; keyword?: string; firstOnly: boolean };
export type TriggerType = Trigger['type'];
export const TRIGGER_TYPES: TriggerType[] = ['lead.created', 'lead.status_changed', 'lead.score_reached', 'conversation.no_reply', 'tag.added', 'message.received'];

export type Condition =
  | { type: 'has_tag'; tag: string }
  | { type: 'not_tag'; tag: string }
  | { type: 'status_is'; statuses: LeadStatus[] }
  | { type: 'score_gte'; min: number }
  | { type: 'source_is'; sourceIds: string[] }
  | { type: 'has_consent' }
  | { type: 'field'; key: string; op: 'equals' | 'contains' | 'exists' | 'not_exists'; value?: string };
export type ConditionType = Condition['type'];
/** The builder offers these; `field` is kept if an automation already has one. */
export const CONDITION_TYPES: ConditionType[] = ['has_tag', 'not_tag', 'status_is', 'score_gte', 'source_is', 'has_consent'];

export type Action =
  | { type: 'send_template'; templateId: string; variables: Record<string, string>; requireConsent: boolean }
  | { type: 'hand_to_ai'; goal?: string }
  | { type: 'assign'; mode: 'round_robin' | 'user' | 'team'; userId?: string; teamId?: string }
  | { type: 'add_tag'; tag: string }
  | { type: 'set_status'; status: LeadStatus }
  | { type: 'create_task'; title: string; dueInHours?: number; assignTo: 'owner' | 'user'; userId?: string }
  | { type: 'notify'; to: 'owner' | 'managers' | 'user'; userId?: string; message?: string }
  | { type: 'update_sheet_row' }
  | { type: 'append_sheet_row'; sourceId: string }
  | { type: 'wait'; minutes: number };
export type ActionType = Action['type'];
export const ACTION_TYPES: ActionType[] = [
  'send_template', 'hand_to_ai', 'assign', 'add_tag', 'set_status', 'create_task', 'notify', 'update_sheet_row', 'append_sheet_row', 'wait',
];

export interface Automation {
  id: string;
  name: string;
  isActive: boolean;
  stopOnReply: boolean;
  recipeKey: string | null;
  trigger: Trigger;
  conditions: Condition[];
  actions: Action[];
  runCount: number;
  lastRunAt: string | null;
  createdAt: string;
  failed7d: number;
  waiting: number;
  feed?: AutomationFeed | null;
}

/** Live status for a "new lead" automation: its sources and latest runs. */
export interface AutomationFeed {
  sources: Array<{ id: string; name: string; status: string; polled: boolean; lastSyncAt: string | null; lastLeadAt: string | null; pollIntervalSec: number; lastRow: number | null; pending?: Array<{ row: number; name: string; readyAt: string }> }>;
  recent: Array<{ id: string; status: string; errorCode: string | null; startedAt: string; nextRunAt: string | null; contact: { name: string | null; phone: string } | null }>;
}

/** What the builder edits: an automation without its server-side counters. */
export interface Draft {
  id?: string;
  name: string;
  isActive: boolean;
  stopOnReply: boolean;
  recipeKey?: string;
  trigger: Trigger;
  conditions: Condition[];
  actions: Action[];
}

export interface TemplateOption {
  id: string;
  name: string;
  content: string;
  language: string;
  category: string;
  metaStatus: string | null;
  metaRejectedReason: string | null;
  variables: string[];
}

export interface Options {
  templates: TemplateOption[];
  users: Array<{ id: string; name: string; role: string; teamId: string | null }>;
  teams: Array<{ id: string; name: string }>;
  sources: Array<{ id: string; name: string; type: string }>;
  tags: Array<{ id: string; name: string }>;
  whatsappReady: boolean;
  aiEnabled: boolean;
}

export type RunStatus = 'PENDING' | 'RUNNING' | 'WAITING' | 'COMPLETED' | 'FAILED' | 'SKIPPED' | 'CANCELLED';

export interface Run {
  id: string;
  status: RunStatus;
  errorCode: string | null;
  startedAt: string;
  finishedAt: string | null;
  nextRunAt: string | null;
  contact: { id: string; name: string | null; phone: string } | null;
  log: Array<{ i: number; type: ActionType; status: 'ok' | 'skipped' | 'failed' | 'sending' | 'deferred' | 'uncertain' | 'waiting'; code?: string; note?: string; at: string }>;
}

export const SHEET_SOURCE_TYPES = ['GOOGLE_SHEETS', 'GOOGLE_FORMS'];

export const isApproved = (tpl?: TemplateOption) => (tpl?.metaStatus ?? '').toUpperCase() === 'APPROVED';

/** Blank of each kind, with defaults the person can press straight through. */
export function blankTrigger(type: TriggerType): Trigger {
  switch (type) {
    case 'lead.created': return { type, sourceIds: [], sourceTypes: [], newOnly: true };
    case 'lead.status_changed': return { type, to: [] };
    case 'lead.score_reached': return { type, min: 90 };
    case 'conversation.no_reply': return { type, hours: 24 };
    case 'tag.added': return { type, tag: '' };
    case 'message.received': return { type, firstOnly: false };
  }
}

export function blankCondition(type: ConditionType): Condition {
  switch (type) {
    case 'has_tag': case 'not_tag': return { type, tag: '' };
    case 'status_is': return { type, statuses: ['NEW_LEAD'] };
    case 'score_gte': return { type, min: 70 };
    case 'source_is': return { type, sourceIds: [] };
    case 'has_consent': return { type };
    case 'field': return { type, key: '', op: 'exists' };
  }
}

export function blankAction(type: ActionType, o: Options | null): Action {
  const firstTemplate = o?.templates.find(isApproved) ?? o?.templates[0];
  switch (type) {
    case 'send_template': return { type, templateId: firstTemplate?.id ?? '', variables: {}, requireConsent: false };
    case 'hand_to_ai': return { type };
    case 'assign': return { type, mode: 'round_robin' };
    case 'add_tag': return { type, tag: '' };
    case 'set_status': return { type, status: 'QUALIFIED' };
    case 'create_task': return { type, title: '', dueInHours: 4, assignTo: 'owner' };
    case 'notify': return { type, to: 'owner' };
    case 'update_sheet_row': return { type };
    case 'append_sheet_row': return { type, sourceId: o?.sources.find((s) => SHEET_SOURCE_TYPES.includes(s.type))?.id ?? '' };
    case 'wait': return { type, minutes: 60 };
  }
}

/** First thing that would make the server (or the engine) refuse the draft. */
export function draftProblem(d: Draft): string | null {
  if (d.trigger.type === 'tag.added' && !d.trigger.tag.trim()) return 'needTag';
  if (!d.actions.length) return 'needStep';
  for (const a of d.actions) {
    if (a.type === 'send_template' && !a.templateId) return 'needTemplate';
    if (a.type === 'add_tag' && !a.tag.trim()) return 'needTag';
    if (a.type === 'create_task' && !a.title.trim()) return 'needTaskTitle';
    if (a.type === 'append_sheet_row' && !a.sourceId) return 'needSheet';
    if (a.type === 'assign' && a.mode === 'user' && !a.userId) return 'needPerson';
    if (a.type === 'assign' && a.mode === 'team' && !a.teamId) return 'needTeam';
    if ((a.type === 'notify' && a.to === 'user') || (a.type === 'create_task' && a.assignTo === 'user')) {
      if (!a.userId) return 'needPerson';
    }
  }
  for (const c of d.conditions) {
    if ((c.type === 'has_tag' || c.type === 'not_tag') && !c.tag.trim()) return 'needTag';
    if (c.type === 'source_is' && !c.sourceIds.length) return 'needSource';
  }
  return null;
}

/** Wait length in the largest whole unit. */
export function splitMinutes(minutes: number): { n: number; unit: 'minutes' | 'hours' | 'days' } {
  if (minutes % 1440 === 0) return { n: minutes / 1440, unit: 'days' };
  if (minutes % 60 === 0) return { n: minutes / 60, unit: 'hours' };
  return { n: minutes, unit: 'minutes' };
}
export const UNIT_MINUTES = { minutes: 1, hours: 60, days: 1440 } as const;
