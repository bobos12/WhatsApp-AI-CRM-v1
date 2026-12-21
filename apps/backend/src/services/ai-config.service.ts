import path from 'path';
import fs from 'fs';
import { logger } from '../lib/logger';
import { prisma } from '../lib/prisma';
import { getTenantId, runAsPlatform } from '../lib/tenant-context';
import { DEFAULT_GROQ_MAIN } from '../lib/groq-fallback';
import { DEFAULT_PLATFORM, mergePlatform, type AiPlatformConfig } from './bot-platform';

// ─────────────────────────────────────────────────────────────────────────────
// Structured, fully-editable AI configuration for the customer-facing WhatsApp
// bot. This is the SINGLE SOURCE OF TRUTH for the customer bot: behavior
// (personality, company knowledge, rules → generated prompt), gating (WHEN the
// bot answers), and targeting (WHICH customers it answers). The final system
// prompt is GENERATED from this config (see ai-prompt-builder.ts) rather than
// authored as a single blob of text.
//
// Storage: one `Setting` row per tenant (key = 'ai_config') in Postgres, cached
// in memory. It used to be a JSON file on local disk, which the host wipes on
// every deploy/restart — that is what reset the settings to defaults.
// Provider + API key live in chatbot-settings.service.ts (single source of
// credentials, shared with the CRM assistant + lead qualification); everything
// else about the customer bot lives here, with no overlapping fields.
// ─────────────────────────────────────────────────────────────────────────────

export type ResponseLength = 'short' | 'medium' | 'long';
export type ResponseSpeed = 'fast' | 'balanced' | 'thorough';
export type Tone = 'professional' | 'friendly' | 'luxury' | 'formal' | 'casual';
export type EmojiUsage = 'none' | 'low' | 'medium' | 'high';
export type ConfigLanguage = 'ar' | 'en' | 'auto';
/** Arabic dialect the bot uses when it replies in Arabic. */
export type ArabicDialect = 'saudi' | 'gulf' | 'egyptian' | 'levantine' | 'msa';
export type SalesMode = 'off' | 'soft' | 'hard' | 'consultation';

export interface AiGeneralSettings {
  model: string;
  temperature: number;       // 0–1
  maxTokens: number;
  responseLength: ResponseLength;
  creativityLevel: number;   // 0–1
  responseSpeed: ResponseSpeed;
}

export interface AiPersonality {
  assistantName: string;
  tone: Tone;
  formality: number;         // 0–1
  emojiUsage: EmojiUsage;
  humorLevel: number;        // 0–1
  language: ConfigLanguage;
  /** Arabic dialect used for Arabic replies (Saudi by default). */
  dialect: ArabicDialect;
  /** Free-text character/persona the bot must embody (e.g. "a calm, expert Saudi sales advisor named Sara"). */
  persona: string;
  writingStyle: string;      // free text
}

export interface AiCompanyKnowledge {
  name: string;
  about: string;
  services: string;
  pricing: string;
  faqs: string;
  policies: string;
  workingHours: string;
  locations: string;
  contact: string;
  notes: string;
}

// ── Products: WHAT the business sells (bilingual catalog) ────────────────────
export interface AiProductOption {
  nameEn: string;
  nameAr: string;
  price: string;   // free text, e.g. "+20 SAR" or "199"
}

export interface AiProduct {
  id: string;
  nameEn: string;
  nameAr: string;
  descriptionEn: string;
  descriptionAr: string;
  price: string;          // free text, e.g. "199 SAR" or "from 99"
  available: boolean;
  options: AiProductOption[];
}

export interface AiProductsConfig {
  /** Include the catalog in the generated prompt. */
  enabled: boolean;
  /** Default currency label (e.g. "SAR"), shown to the bot. Optional. */
  currency: string;
  items: AiProduct[];
}

export interface AiSalesConfig {
  mode: SalesMode;
  leadQualificationQuestions: string[];
  bookingFlow: string;
  cta: string;
  upsell: string;
  crossSell: string;
  closing: string;
}

export interface AiConversationRules {
  /** The greeting the bot opens a NEW conversation with. Blank = no scripted welcome. */
  welcomeMessage: string;
  /** Optional welcome for customers who don't write in the welcome's language (usually English). */
  welcomeMessageEn?: string;
  /** true = first reply is the welcome only; false = welcome, then an answer to the customer's message. */
  welcomeMessageExact: boolean;
  maxResponseChars: number;  // 0 = no limit
  maxSentences: number;      // 0 = no limit
  useBulletPoints: boolean;
  alwaysGreet: boolean;
  alwaysEndWithCta: boolean;
  useCustomerName: boolean;
  askFollowUp: boolean;
  typingStyle: string;       // free text
}

export interface AiSafetyConfig {
  businessOnlyMode: boolean;
  refusePolitical: boolean;
  refuseReligious: boolean;
  refuseMedical: boolean;
  refuseLegal: boolean;
  humanEscalation: boolean;
  safeMode: boolean;
  forbiddenTopics: string[];
}

export interface AiHandoffTriggers {
  complaint: boolean;
  refund: boolean;
  manager: boolean;
  humanAgent: boolean;
  technicalSupport: boolean;
}

export interface AiHandoffConfig {
  enabled: boolean;
  triggers: AiHandoffTriggers;
  customTriggers: string[];
  /** Sent on a handoff while the team is working. */
  transferMessage: string;
  /** Team working hours, in gating.timezone. */
  teamHoursStart: string;
  teamHoursEnd: string;
  /** Working days, 0 = Sunday. */
  teamDays: number[];
  /** Sent when the team is closed and back today or tomorrow. {next_time} is the next opening. */
  offHoursTransferMessage: string;
  /** Sent when the team is back later than tomorrow. Blank = same as offHoursTransferMessage. */
  dayOffTransferMessage: string;
  /** 'auto' = least busy agent, 'none' = leave unassigned, otherwise a user id. */
  assignTo: string;
  /** On: the bot answers again right after a team member replies. Off: a reply pauses it for gating.pauseDurationHours. */
  resumeOnHumanReply: boolean;
  /** Every team message restarts the pause, so it ends only after the team has been silent for all of it. */
  resetPauseOnHumanMessage: boolean;
  /** Which details the bot extracts for the team on a handoff (LEAD_FIELDS keys). */
  leadFields: string[];
  /** Off: only empty contact fields are filled. */
  overwriteLeadFields: boolean;
}

export interface AiMemoryConfig {
  contextLength: number;
  rememberName: boolean;
  rememberOrders: boolean;
  rememberPreferences: boolean;
  persistent: boolean;
  /** A customer silent for this long starts a new session. 0 = never. */
  sessionGapHours: number;
}

export interface AiCustomVariable {
  key: string;
  value: string;
}

// ── Gating: WHEN the bot is allowed to answer ────────────────────────────────
export interface AiGatingConfig {
  replySchedule: 'always' | 'team_hours'; // team hours are handoff.teamDays / teamHoursStart / teamHoursEnd
  offHoursMessage: string;        // with 'team_hours': sent when a message arrives outside them (blank = stay silent)
  maxResponsesPerHour: number;    // 0 = unlimited; rate-limit bot replies per conversation
  batchWindowSeconds: number;     // wait this long after the customer's last message before replying (groups a multi-message question into one answer)
  ignoreFirstMessage: boolean;    // skip the very first inbound message in a conversation
  typingDelayMs: number;          // ms to wait before sending (0-5000)
  fallbackMessage: string;        // sent when the AI returns null or errors (blank = stay silent)
  pauseDurationHours: number;     // how long the bot stays silent after a handoff or a team reply
  timezone: string;               // IANA zone for team hours
}

export type TargetingMode = 'all' | 'rules';
export type TargetingAudience = 'all' | 'new_only' | 'returning_only';

// ── Targeting: WHICH customers the bot answers ───────────────────────────────
export interface AiTargetingConfig {
  /** 'all' = every conversation; 'rules' = only contacts matching the filters below. */
  mode: TargetingMode;
  /** Tag names the contact MUST have (empty = any). */
  includeTags: string[];
  /** Tag names that exclude a contact (takes precedence over includeTags). */
  excludeTags: string[];
  /** Contact.lifecycleStage values to include (empty = any). */
  lifecycleStages: string[];
  /** New vs returning customers. */
  audience: TargetingAudience;
  /** When true, a per-conversation override (botOverride) wins over these rules. */
  respectPerChatOverride: boolean;
}

export interface AiConfig {
  /** Master switch for the customer-facing WhatsApp bot. */
  enabled: boolean;
  general: AiGeneralSettings;
  personality: AiPersonality;
  businessRules: string[];
  company: AiCompanyKnowledge;
  /** WHAT the business sells — bilingual catalog with options/prices. */
  products: AiProductsConfig;
  sales: AiSalesConfig;
  conversation: AiConversationRules;
  safety: AiSafetyConfig;
  handoff: AiHandoffConfig;
  memory: AiMemoryConfig;
  /** WHEN the bot answers (business hours, rate limits, pause, etc.). */
  gating: AiGatingConfig;
  /** WHICH customers the bot answers (tags, lifecycle, new vs returning). */
  targeting: AiTargetingConfig;
  customVariables: AiCustomVariable[];
  /** Every sentence, keyword list and limit the platform itself uses (see bot-platform.ts). */
  platform: AiPlatformConfig;
  /** Advanced escape hatch — if non-empty, used verbatim instead of the generated prompt. */
  rawPromptOverride: string;
  /** Internal: set once the one-time migration from legacy ChatbotSettings has run. */
  _migratedV2?: boolean;
  /** Internal: see upgradeStoredConfig. */
  _settingsRev?: number;
}

// Pre-database storage: per-tenant JSON files on local disk. Read once at boot
// to import any file that has no DB row yet; never written again.
const CONFIG_DIR = path.resolve(process.cwd(), 'config');
const SETTING_KEY = 'ai_config';
/** Cache/DB key for config saved with no tenant in scope. */
const NO_TENANT = '__default__';
const SETTINGS_REV = 1;
/** Copy of each record as it was before upgradeStoredConfig rewrote it. */
const BACKUP_KEY = `ai_config_before_rev${SETTINGS_REV}`;

/** Details the bot can extract for the team on a handoff. */
export const LEAD_FIELDS = ['name', 'business', 'service', 'situation', 'goal', 'timeline', 'city', 'price_questions', 'mood'] as const;

export const DEFAULT_AI_CONFIG: AiConfig = {
  enabled: false,
  general: {
    model: DEFAULT_GROQ_MAIN,
    temperature: 0.6,
    maxTokens: 400,
    responseLength: 'short',
    creativityLevel: 0.5,
    responseSpeed: 'balanced',
  },
  personality: {
    assistantName: '',
    tone: 'professional',
    formality: 0.5,
    emojiUsage: 'low',
    humorLevel: 0.2,
    language: 'auto',
    dialect: 'saudi',
    persona: '',
    writingStyle: '',
  },
  businessRules: [
    'Never invent prices, discounts, or fees you were not given.',
    'Never promise services, products, or delivery dates that are not confirmed available.',
    'Only answer questions within the business scope; politely decline anything else.',
    'Always answer based strictly on the company information provided.',
    'If information is missing, ask a clarifying question instead of guessing.',
    'Refuse unsupported or out-of-scope requests politely.',
  ],
  company: {
    name: '',
    about: '',
    services: '',
    pricing: '',
    faqs: '',
    policies: '',
    workingHours: '',
    locations: '',
    contact: '',
    notes: '',
  },
  products: {
    enabled: true,
    currency: '',
    items: [],
  },
  sales: {
    mode: 'soft',
    leadQualificationQuestions: [],
    bookingFlow: '',
    cta: '',
    upsell: '',
    crossSell: '',
    closing: '',
  },
  conversation: {
    welcomeMessage: '',
    welcomeMessageEn: '',
    welcomeMessageExact: false,
    maxResponseChars: 0,
    maxSentences: 4,
    useBulletPoints: false,
    alwaysGreet: false,
    alwaysEndWithCta: false,
    useCustomerName: true,
    askFollowUp: true,
    typingStyle: '',
  },
  safety: {
    businessOnlyMode: true,
    refusePolitical: true,
    refuseReligious: true,
    refuseMedical: false,
    refuseLegal: false,
    humanEscalation: true,
    safeMode: true,
    forbiddenTopics: [],
  },
  handoff: {
    enabled: true,
    triggers: {
      complaint: true,
      refund: true,
      manager: true,
      humanAgent: true,
      technicalSupport: false,
    },
    customTriggers: [],
    transferMessage: 'أبشر، بنرد عليك هنا بعد شوي بالتفاصيل 🙏',
    teamHoursStart: '09:00',
    teamHoursEnd: '18:00',
    teamDays: [0, 1, 2, 3, 4, 6],
    offHoursTransferMessage: 'أبشر، فريقنا يرد عليك {next_time} 🙏',
    dayOffTransferMessage: 'أبشر، فريقنا يرد عليك {next_time} 🙏',
    assignTo: 'auto',
    resumeOnHumanReply: false,
    resetPauseOnHumanMessage: true,
    leadFields: [...LEAD_FIELDS],
    overwriteLeadFields: false,
  },
  memory: {
    contextLength: 6,
    rememberName: true,
    rememberOrders: false,
    rememberPreferences: false,
    persistent: false,
    sessionGapHours: 24,
  },
  gating: {
    replySchedule: 'always',
    offHoursMessage: '',
    maxResponsesPerHour: 0,
    batchWindowSeconds: 8,
    ignoreFirstMessage: false,
    typingDelayMs: 0,
    fallbackMessage: '',
    pauseDurationHours: 24,
    timezone: 'Asia/Riyadh',
  },
  targeting: {
    mode: 'all',
    includeTags: [],
    excludeTags: [],
    lifecycleStages: [],
    audience: 'all',
    respectPerChatOverride: true,
  },
  customVariables: [],
  platform: DEFAULT_PLATFORM,
  rawPromptOverride: '',
  _migratedV2: false,
  _settingsRev: SETTINGS_REV,
};

/** Deep-merge a partial config onto a base, preserving nested defaults. */
export function mergeAiConfig(base: AiConfig, partial: Partial<AiConfig> | null | undefined): AiConfig {
  if (!partial || typeof partial !== 'object') return base;
  return {
    ...base,
    ...partial,
    general: { ...base.general, ...(partial.general ?? {}) },
    personality: { ...base.personality, ...(partial.personality ?? {}) },
    company: { ...base.company, ...(partial.company ?? {}) },
    products: {
      ...base.products,
      ...(partial.products ?? {}),
      // Array of products is replaced wholesale when provided.
      items: partial.products?.items ?? base.products.items,
    },
    sales: { ...base.sales, ...(partial.sales ?? {}) },
    conversation: { ...base.conversation, ...(partial.conversation ?? {}) },
    safety: { ...base.safety, ...(partial.safety ?? {}) },
    handoff: {
      ...base.handoff,
      ...(partial.handoff ?? {}),
      triggers: { ...base.handoff.triggers, ...(partial.handoff?.triggers ?? {}) },
    },
    memory: { ...base.memory, ...(partial.memory ?? {}) },
    gating: { ...base.gating, ...(partial.gating ?? {}) },
    targeting: {
      ...base.targeting,
      ...(partial.targeting ?? {}),
      // Arrays are replaced wholesale when provided.
      includeTags: partial.targeting?.includeTags ?? base.targeting.includeTags,
      excludeTags: partial.targeting?.excludeTags ?? base.targeting.excludeTags,
      lifecycleStages: partial.targeting?.lifecycleStages ?? base.targeting.lifecycleStages,
    },
    // Arrays are replaced wholesale when provided.
    businessRules: partial.businessRules ?? base.businessRules,
    customVariables: partial.customVariables ?? base.customVariables,
    platform: mergePlatform(base.platform, partial.platform),
  };
}

type Json = Record<string, any>;

/** Paths in `before` whose value is different (or gone) in `after`. */
export function changedPaths(before: unknown, after: unknown, path = ''): string[] {
  if (before && typeof before === 'object' && !Array.isArray(before)) {
    return Object.entries(before).flatMap(([k, v]) => changedPaths(v, (after as Json | null | undefined)?.[k], path ? `${path}.${k}` : k));
  }
  return JSON.stringify(before) === JSON.stringify(after) ? [] : [path];
}

/**
 * Bring a saved record to the current settings: new fields get their defaults,
 * and values that were only ever the old default move to the new one. Anything
 * else the admin saved stays exactly as it was. Runs once per record.
 */
export function upgradeStoredConfig(stored: Partial<AiConfig>): { config: AiConfig; upgraded: boolean; adjusted: string[] } {
  if ((stored._settingsRev ?? 0) >= SETTINGS_REV) return { config: mergeAiConfig(DEFAULT_AI_CONFIG, stored), upgraded: false, adjusted: [] };
  const next = structuredClone(stored) as Json;
  const h: Json = (next.handoff ??= {});
  const g: Json = (next.gating ??= {});
  delete h.resumeOnHumanReply;
  if (g.pauseDurationHours === 8) delete g.pauseDurationHours;
  if (JSON.stringify(h.teamDays) === '[0,1,2,3,4]') delete h.teamDays;
  for (const k of ['transferMessage', 'offHoursTransferMessage']) if (!h[k]?.trim()) delete h[k];
  // The bot used to have hours of its own, every day of the week.
  if (g.businessHoursEnabled) {
    g.replySchedule = 'team_hours';
    Object.assign(h, { teamHoursStart: g.businessHoursStart ?? '09:00', teamHoursEnd: g.businessHoursEnd ?? '18:00', teamDays: [0, 1, 2, 3, 4, 5, 6] });
  }
  next._settingsRev = SETTINGS_REV;
  const config = mergeAiConfig(DEFAULT_AI_CONFIG, next as Partial<AiConfig>);
  const adjusted = changedPaths(stored, config);
  if (g.businessHoursEnabled) adjusted.push('gating.replySchedule');
  return { config, upgraded: true, adjusted };
}

/** What the upgrade may touch. Any other difference means a bug, and the record is left alone. */
const MAY_ADJUST = new Set([
  'handoff.resumeOnHumanReply', 'gating.pauseDurationHours', 'handoff.teamDays', 'handoff.transferMessage', 'handoff.offHoursTransferMessage',
  'handoff.teamHoursStart', 'handoff.teamHoursEnd', 'gating.replySchedule', '_settingsRev',
]);

class AiConfigService {
  /** State of the saved records since boot. Setting names only, never their values: /health shows it. */
  storage: { state: 'not_loaded' | 'ok' | 'failed'; upgradedNow: boolean; adjusted: string[]; intact: boolean } =
    { state: 'not_loaded', upgradedNow: false, adjusted: [], intact: true };

  // One config per tenant. The bot persona/behavior differs per business.
  private cache = new Map<string, AiConfig>();

  /** The scope key for the current tenant (falls back to a shared bucket). */
  private key(): string {
    return getTenantId() ?? NO_TENANT;
  }

  private dbTenantId(key: string): string | null {
    return key === NO_TENANT ? null : key;
  }

  /**
   * Boot step: load every tenant's saved config into the cache, and import any
   * leftover on-disk config file that has no DB row yet. Never writes defaults.
   */
  async init(): Promise<void> {
    try {
      // `async` matters: a Prisma query runs when awaited, which must happen inside the scope.
      const rows = await runAsPlatform(async () =>
        prisma.setting.findMany({ where: { key: SETTING_KEY }, select: { id: true, tenantId: true, value: true } }),
      );
      const adjusted = new Set<string>();
      for (const row of rows) {
        const up = upgradeStoredConfig(row.value as Partial<AiConfig>);
        this.cache.set(row.tenantId ?? NO_TENANT, up.config);
        if (!up.upgraded) continue;
        up.adjusted.forEach((p) => adjusted.add(p));
        const unexpected = up.adjusted.filter((p) => !MAY_ADJUST.has(p));
        if (unexpected.length) {
          this.storage.intact = false;
          logger.error('ai_config.upgrade_refused', { tenantId: row.tenantId, unexpected });
          continue;
        }
        await runAsPlatform(async () => {
          await prisma.$transaction([
            prisma.setting.create({ data: { key: BACKUP_KEY, tenantId: row.tenantId, value: row.value as any } }),
            prisma.setting.update({ where: { id: row.id }, data: { value: up.config as any } }),
          ]);
        });
        this.storage.upgradedNow = true;
        logger.info('ai_config.upgraded', { tenantId: row.tenantId, adjusted: up.adjusted });
      }
      this.storage.state = 'ok';
      this.storage.adjusted = [...adjusted];
      logger.info('ai_config.loaded', { tenants: rows.length });
    } catch (err) {
      this.storage.state = 'failed';
      logger.error('ai_config.init_failed', { error: String(err) });
      return;
    }

    try {
      if (!fs.existsSync(CONFIG_DIR)) return;
      for (const name of fs.readdirSync(CONFIG_DIR)) {
        const m = name.match(/^ai-config\.([a-zA-Z0-9_-]+)\.json$/);
        if (!m || this.cache.has(m[1])) continue;
        const tenantId = m[1];
        const exists = await runAsPlatform(async () => prisma.tenant.findUnique({ where: { id: tenantId }, select: { id: true } }));
        if (!exists) continue;
        const cfg = upgradeStoredConfig(JSON.parse(fs.readFileSync(path.join(CONFIG_DIR, name), 'utf-8'))).config;
        // Create only: a file must never replace settings saved in the database.
        const created = await this.createIfMissing(tenantId, cfg);
        if (!created) continue;
        this.cache.set(tenantId, cfg);
        logger.info('ai_config.imported_from_file', { tenantId });
      }
    } catch (err) {
      logger.warn('ai_config.file_import_failed', { error: String(err) });
    }
  }

  /**
   * Synchronous read from the cache (filled at boot and on every load/save).
   * Prefer `load()` in async code: it falls back to the database on a miss.
   */
  get(): AiConfig {
    return this.cache.get(this.key()) ?? DEFAULT_AI_CONFIG;
  }

  /**
   * Current tenant's config, read from the database on a cache miss. Defaults
   * are returned (not saved) when the tenant has never saved one. Throws if the
   * database can't be read, so a caller never mistakes an outage for "defaults".
   */
  async load(): Promise<AiConfig> {
    const key = this.key();
    const cached = this.cache.get(key);
    if (cached) return cached;
    const row = await runAsPlatform(async () =>
      prisma.setting.findFirst({ where: { key: SETTING_KEY, tenantId: this.dbTenantId(key) }, select: { value: true } }),
    );
    if (!row) return DEFAULT_AI_CONFIG;
    const { config } = upgradeStoredConfig(row.value as Partial<AiConfig>);
    this.cache.set(key, config);
    return config;
  }

  /** The admin's Save action — the only path that writes a tenant's config. */
  async update(partial: Partial<AiConfig>): Promise<AiConfig> {
    const key = this.key();
    const next = mergeAiConfig(await this.load(), partial);
    await this.saveToDb(this.dbTenantId(key), next); // throws → the UI shows the save failed
    this.cache.set(key, next);
    logger.info('ai_config.updated', { key });
    return next;
  }

  private async createIfMissing(tenantId: string, cfg: AiConfig): Promise<boolean> {
    return runAsPlatform(async () => {
      const { count } = await prisma.setting.createMany({
        data: [{ key: SETTING_KEY, tenantId, value: cfg as any }],
        skipDuplicates: true,
      });
      return count === 1;
    });
  }

  private async saveToDb(tenantId: string | null, cfg: AiConfig): Promise<void> {
    // Find-then-write: the (tenantId, key) unique can't be addressed with a null tenantId.
    await runAsPlatform(async () => {
      const existing = await prisma.setting.findFirst({ where: { key: SETTING_KEY, tenantId }, select: { id: true } });
      if (existing) {
        await prisma.setting.update({ where: { id: existing.id }, data: { value: cfg as any } });
      } else {
        await prisma.setting.create({ data: { key: SETTING_KEY, tenantId, value: cfg as any } });
      }
    });
  }

  /** Forget a deleted tenant's config (its Setting rows are deleted with the tenant). */
  remove(tenantId: string): void {
    this.cache.delete(tenantId);
  }
}

export const aiConfigService = new AiConfigService();
