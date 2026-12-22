import { z } from 'zod';

/**
 * An automation is Trigger → optional Conditions → Actions, stored as JSON on
 * the Automation row. These schemas are the contract between the builder UI
 * and the engine; anything the engine reads is validated here first.
 */

const LEAD_STATUSES = ['NEW_LEAD', 'QUALIFIED', 'HOT', 'WARM', 'COLD', 'CUSTOMER', 'LOST', 'NOT_INTERESTED', 'SPAM'] as const;
export const leadStatus = z.enum(LEAD_STATUSES);

export const triggerSchema = z.discriminatedUnion('type', [
  // A lead arrived. Empty sourceIds / sourceTypes = from any source.
  z.object({
    type: z.literal('lead.created'),
    sourceIds: z.array(z.string()).max(50).default([]),
    sourceTypes: z.array(z.string()).max(20).default([]),
    // Skip people already in the CRM, so an edited or re-sorted sheet never re-sends.
    newOnly: z.boolean().default(true),
  }),
  z.object({
    type: z.literal('lead.status_changed'),
    to: z.array(leadStatus).default([]),
  }),
  z.object({
    type: z.literal('lead.score_reached'),
    min: z.number().int().min(1).max(100),
  }),
  // We wrote last and the customer has been silent for N hours.
  z.object({
    type: z.literal('conversation.no_reply'),
    hours: z.number().min(1).max(24 * 14),
  }),
  z.object({
    type: z.literal('tag.added'),
    tag: z.string().trim().min(1).max(80),
  }),
  z.object({
    type: z.literal('message.received'),
    keyword: z.string().trim().max(120).optional(),
    firstOnly: z.boolean().default(false),
  }),
]);

export const conditionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('has_tag'), tag: z.string().trim().min(1).max(80) }),
  z.object({ type: z.literal('not_tag'), tag: z.string().trim().min(1).max(80) }),
  z.object({ type: z.literal('status_is'), statuses: z.array(leadStatus).min(1) }),
  z.object({ type: z.literal('score_gte'), min: z.number().int().min(0).max(100) }),
  z.object({ type: z.literal('source_is'), sourceIds: z.array(z.string()).min(1).max(50) }),
  z.object({ type: z.literal('has_consent') }),
  z.object({
    type: z.literal('field'),
    /** Contact field (name, email, company) or custom-field key or lead field. */
    key: z.string().trim().min(1).max(80),
    op: z.enum(['equals', 'contains', 'exists', 'not_exists']),
    value: z.string().max(200).optional(),
  }),
]);

export const ASSIGN_MODES = ['round_robin', 'user', 'team'] as const;

export const actionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('send_template'),
    templateId: z.string().min(1),
    /** Template slot → text with {{tokens}} (e.g. "1" → "{{first_name}}"). */
    variables: z.record(z.string().max(300)).default({}),
    /** Only send to contacts with recorded consent. */
    requireConsent: z.boolean().default(false),
  }),
  z.object({
    type: z.literal('hand_to_ai'),
    goal: z.string().trim().max(600).optional(),
  }),
  z.object({
    type: z.literal('assign'),
    mode: z.enum(ASSIGN_MODES),
    userId: z.string().optional(),
    teamId: z.string().optional(),
  }),
  z.object({ type: z.literal('add_tag'), tag: z.string().trim().min(1).max(80) }),
  z.object({ type: z.literal('set_status'), status: leadStatus }),
  z.object({
    type: z.literal('create_task'),
    title: z.string().trim().min(1).max(200),
    dueInHours: z.number().min(0).max(24 * 60).optional(),
    /** owner = whoever the conversation is assigned to. */
    assignTo: z.enum(['owner', 'user']).default('owner'),
    userId: z.string().optional(),
  }),
  z.object({
    type: z.literal('notify'),
    to: z.enum(['owner', 'managers', 'user']).default('owner'),
    userId: z.string().optional(),
    message: z.string().trim().max(300).optional(),
  }),
  /** Write this lead's status/assignee into the sheet(s) it came from. */
  z.object({ type: z.literal('update_sheet_row') }),
  /** Add the lead as a new row in a connected sheet. */
  z.object({ type: z.literal('append_sheet_row'), sourceId: z.string().min(1) }),
  z.object({ type: z.literal('wait'), minutes: z.number().int().min(1).max(60 * 24 * 30) }),
]);

export const automationInput = z.object({
  name: z.string().trim().min(1).max(120),
  isActive: z.boolean().default(true),
  trigger: triggerSchema,
  conditions: z.array(conditionSchema).max(10).default([]),
  actions: z.array(actionSchema).min(1).max(12),
  /** Cancel a waiting run when the customer replies. */
  stopOnReply: z.boolean().default(true),
  recipeKey: z.string().max(60).optional(),
});

export type Trigger = z.infer<typeof triggerSchema>;
export type Condition = z.infer<typeof conditionSchema>;
export type Action = z.infer<typeof actionSchema>;
export type AutomationInput = z.infer<typeof automationInput>;
export type TriggerType = Trigger['type'];

/** Something that happened, as the engine sees it. */
export interface AutomationEvent {
  tenantId: string;
  type: TriggerType;
  /** Unique per occurrence: the same key never runs one automation twice. */
  key: string;
  contactId: string;
  conversationId?: string | null;
  data: {
    sourceId?: string;
    sourceType?: string;
    sourceName?: string;
    /** Mapped lead fields (from a source) for template variables. */
    fields?: Record<string, string>;
    status?: string;
    fromStatus?: string | null;
    score?: number;
    previousScore?: number;
    tag?: string;
    text?: string;
    isFirstMessage?: boolean;
    isNewContact?: boolean;
    silentHours?: number;
  };
  /** How many automations deep this event is (loop guard). */
  depth?: number;
  /** The automation whose action caused this event, if any. */
  originAutomationId?: string;
}

/** What a step reports back to the runner. */
export type StepResult =
  | { kind: 'ok'; note?: string; detail?: Record<string, unknown> }
  | { kind: 'skipped'; code: string; detail?: Record<string, unknown> }
  | { kind: 'wait'; ms: number }
  /** Try the same step later without counting it as a failure (throttle, pending template). */
  | { kind: 'defer'; ms: number; code: string }
  /** Failed but worth another attempt. */
  | { kind: 'retry'; code: string; detail?: Record<string, unknown> }
  | { kind: 'failed'; code: string; detail?: Record<string, unknown> };

export interface RunLogEntry {
  i: number;
  type: Action['type'];
  status: 'ok' | 'skipped' | 'failed' | 'sending' | 'deferred' | 'uncertain' | 'waiting';
  code?: string;
  note?: string;
  detail?: Record<string, unknown>;
  at: string;
}
