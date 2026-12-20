import type {
  AiConfig,
  ArabicDialect,
  EmojiUsage,
  ResponseLength,
  SalesMode,
  Tone,
} from './ai-config.service';
import { pt, type PromptKey } from './bot-platform';

// ─────────────────────────────────────────────────────────────────────────────
// Pure prompt-generation layer. Turns a structured AiConfig into a single
// system prompt, in the order defined by the spec (section 11):
//   Role/Identity → Personality → Company Knowledge → Business Rules →
//   Sales → Conversation Rules → Safety → Handoff
// Every subsection is only emitted when it has content, so the prompt stays
// tight. No side effects, no I/O — safe to call on every send and from preview.
// ─────────────────────────────────────────────────────────────────────────────

export interface PromptContext {
  customerName?: string;
  companyName?: string;
  agentName?: string;
  language?: string;
  serviceName?: string;
  now?: Date;
  /**
   * Whether this is the customer's FIRST inbound message in the conversation.
   * - true  → include the welcome instruction (greet, then help).
   * - false → omit the welcome entirely so the persona drives the reply.
   * - undefined → caller doesn't know (preview/playground); describe the
   *   intended first-reply behavior so the admin can see it.
   */
  isFirstMessage?: boolean;
}

// ── Variable substitution ────────────────────────────────────────────────────

/** Replace {{variables}} (built-in + custom) throughout a string. */
export function substituteVariables(
  text: string,
  cfg: AiConfig,
  ctx: PromptContext = {},
): string {
  if (!text) return '';
  const now = ctx.now ?? new Date();
  const builtins: Record<string, string> = {
    customer_name: ctx.customerName || '',
    company_name: ctx.companyName || cfg.company.name || '',
    agent_name: ctx.agentName || cfg.personality.assistantName || '',
    service_name: ctx.serviceName || '',
    language: ctx.language || cfg.personality.language || '',
    today: now.toISOString().slice(0, 10),
    current_time: now.toTimeString().slice(0, 5),
  };
  const custom: Record<string, string> = {};
  for (const v of cfg.customVariables) {
    if (v.key?.trim()) custom[v.key.trim()] = v.value ?? '';
  }
  const all = { ...builtins, ...custom };
  return text.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (match, name: string) => {
    const key = name.trim();
    return key in all ? all[key] : match;
  });
}

// ── Phrasing helpers ─────────────────────────────────────────────────────────
// Every sentence comes from cfg.platform.prompt (pt): editable in settings.

const TONE_KEY: Record<Tone, PromptKey> = {
  professional: 'toneProfessional', friendly: 'toneFriendly', luxury: 'toneLuxury', formal: 'toneFormal', casual: 'toneCasual',
};
const EMOJI_KEY: Record<EmojiUsage, PromptKey> = { none: 'emojiNone', low: 'emojiLow', medium: 'emojiMedium', high: 'emojiHigh' };
const LENGTH_KEY: Record<ResponseLength, PromptKey> = { short: 'lengthShort', medium: 'lengthMedium', long: 'lengthLong' };
const DIALECT_KEY: Record<Exclude<ArabicDialect, 'msa'>, PromptKey> = {
  saudi: 'dialectSaudi', gulf: 'dialectGulf', egyptian: 'dialectEgyptian', levantine: 'dialectLevantine',
};
const SALES_KEY: Record<Exclude<SalesMode, 'off'>, PromptKey> = { soft: 'salesSoft', hard: 'salesHard', consultation: 'salesConsultation' };

function level(n: number): 'low' | 'moderate' | 'high' {
  if (n <= 0.33) return 'low';
  if (n <= 0.66) return 'moderate';
  return 'high';
}
const LEVEL_KEY: Record<'low' | 'moderate' | 'high', PromptKey> = { low: 'levelLow', moderate: 'levelModerate', high: 'levelHigh' };

function bullets(items: string[]): string {
  return items
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => `- ${s}`)
    .join('\n');
}

/** Lines → a section, or '' when it has no content. Cleared sentences are dropped. */
function section(header: string, lines: string[]): string {
  const body = lines.filter((l) => l && l.trim());
  if (!body.length) return '';
  return [header, ...body].filter(Boolean).join('\n');
}

// ── Section builders ─────────────────────────────────────────────────────────

function identitySection(cfg: AiConfig): string {
  const name    = cfg.personality.assistantName?.trim();
  const company = cfg.company.name?.trim();
  const persona = cfg.personality.persona?.trim();
  // "Arabic-capable" = the bot may reply in Arabic (explicit ar, or auto).
  const arabicCapable = cfg.personality.language === 'ar' || cfg.personality.language === 'auto';
  const isSaudi = arabicCapable && cfg.personality.dialect === 'saudi';
  const who = name ? pt(cfg, 'whoNamed', { name }) : pt(cfg, 'whoUnnamed');
  const forCompany = company ? pt(cfg, 'forCompanyNamed', { company }) : pt(cfg, 'forCompanyUnnamed');
  const lines = [pt(cfg, isSaudi ? 'identitySaudi' : 'identity', { who, forCompany })];
  // The persona is a hard instruction — it defines the character the bot plays.
  if (persona) lines.push(pt(cfg, 'persona', { persona }));
  return lines.filter((l) => l.trim()).join('\n\n');
}

function personalitySection(cfg: AiConfig): string {
  const p = cfg.personality;
  const lines: string[] = [
    pt(cfg, 'toneLine', { tone: pt(cfg, TONE_KEY[p.tone] ?? 'toneProfessional') }),
    pt(cfg, 'formalityLine', { level: pt(cfg, LEVEL_KEY[level(p.formality)]) }),
    pt(cfg, 'humorLine', { level: pt(cfg, LEVEL_KEY[level(p.humorLevel)]) }),
    pt(cfg, EMOJI_KEY[p.emojiUsage] ?? 'emojiLow'),
  ];
  if (p.language === 'ar') lines.push(pt(cfg, 'alwaysArabic'));
  else if (p.language === 'en') lines.push(pt(cfg, 'alwaysEnglish'));
  else lines.push(pt(cfg, 'sameLanguage'));
  // Dialect only matters for Arabic replies.
  if (p.language !== 'en') {
    lines.push(p.dialect === 'msa'
      ? pt(cfg, 'dialectMsa')
      : pt(cfg, 'dialectLine', { dialect: pt(cfg, DIALECT_KEY[p.dialect] ?? 'dialectSaudi') }));
  }
  if (p.writingStyle?.trim()) lines.push(pt(cfg, 'writingStyleLine', { text: p.writingStyle.trim() }));
  const creativity = level(cfg.general.creativityLevel);
  if (creativity === 'low') lines.push(pt(cfg, 'creativityLow'));
  else if (creativity === 'high') lines.push(pt(cfg, 'creativityHigh'));
  return section(pt(cfg, 'personalityHeader'), lines);
}

function companySection(cfg: AiConfig): string {
  const c = cfg.company;
  const fields: Array<[string, string]> = [
    ['Company name', c.name],
    ['About', c.about],
    ['Services', c.services],
    ['Pricing', c.pricing],
    ['FAQs', c.faqs],
    ['Policies', c.policies],
    ['Working hours', c.workingHours],
    ['Locations', c.locations],
    ['Contact', c.contact],
    ['Important notes', c.notes],
  ];
  const present = fields.filter(([, v]) => v?.trim());
  if (present.length === 0) return '';
  const body = present.map(([label, v]) => `## ${label}\n${v.trim()}`).join('\n\n');
  return [pt(cfg, 'companyHeader'), body].filter(Boolean).join('\n');
}

function productsSection(cfg: AiConfig): string {
  const pc = cfg.products;
  if (!pc?.enabled) return '';
  const items = (pc.items || []).filter((p) => p.nameEn?.trim() || p.nameAr?.trim());
  if (items.length === 0) return '';

  const blocks = items.map((p) => {
    const title = [p.nameEn?.trim(), p.nameAr?.trim()].filter(Boolean).join(' — ');
    const lines: string[] = [`## ${title}`];
    if (p.available === false) lines.push(pt(cfg, 'productUnavailable'));
    const desc = [p.descriptionEn?.trim(), p.descriptionAr?.trim()].filter(Boolean);
    if (desc.length) lines.push(desc.join(' / '));
    if (p.price?.trim()) lines.push(`Price: ${p.price.trim()}`);
    const opts = (p.options || []).filter((o) => o.nameEn?.trim() || o.nameAr?.trim());
    if (opts.length) {
      lines.push('Options:');
      for (const o of opts) {
        const oname = [o.nameEn?.trim(), o.nameAr?.trim()].filter(Boolean).join(' / ');
        const oprice = o.price?.trim() ? ` (${o.price.trim()})` : '';
        lines.push(`- ${oname}${oprice}`);
      }
    }
    return lines.filter((l) => l.trim()).join('\n');
  });

  const currency = pc.currency?.trim() ? pt(cfg, 'productCurrency', { currency: pc.currency.trim() }) : '';
  return [[pt(cfg, 'productsHeader'), currency].filter(Boolean).join('\n'), blocks.join('\n\n')].join('\n\n');
}

function businessRulesSection(cfg: AiConfig): string {
  const rules = bullets(cfg.businessRules);
  if (!rules) return '';
  return [pt(cfg, 'businessRulesHeader'), rules].filter(Boolean).join('\n');
}

function salesSection(cfg: AiConfig): string {
  const s = cfg.sales;
  if (s.mode === 'off') return '';
  const lines: string[] = [pt(cfg, SALES_KEY[s.mode])];
  if (s.leadQualificationQuestions.filter((q) => q.trim()).length) {
    lines.push(pt(cfg, 'salesQuestions', { questions: bullets(s.leadQualificationQuestions) }));
  }
  if (s.bookingFlow?.trim()) lines.push(pt(cfg, 'salesBooking', { text: s.bookingFlow.trim() }));
  if (s.cta?.trim()) lines.push(pt(cfg, 'salesCta', { text: s.cta.trim() }));
  if (s.upsell?.trim()) lines.push(pt(cfg, 'salesUpsell', { text: s.upsell.trim() }));
  if (s.crossSell?.trim()) lines.push(pt(cfg, 'salesCrossSell', { text: s.crossSell.trim() }));
  if (s.closing?.trim()) lines.push(pt(cfg, 'salesClosing', { text: s.closing.trim() }));
  return section(pt(cfg, 'salesHeader'), lines);
}

function conversationSection(cfg: AiConfig, ctx: PromptContext = {}): string {
  const c = cfg.conversation;
  const lines: string[] = [pt(cfg, LENGTH_KEY[cfg.general.responseLength] ?? 'lengthShort'), pt(cfg, 'salamRule')];
  const welcome = c.welcomeMessage?.trim();
  // The welcome only belongs on the customer's FIRST message. When unknown (preview), describe intent.
  if (welcome && ctx.isFirstMessage !== false) {
    const key: PromptKey = ctx.isFirstMessage === true
      ? (c.welcomeMessageExact ? 'welcomeFirstExact' : 'welcomeFirst')
      : (c.welcomeMessageExact ? 'welcomePreviewExact' : 'welcomePreview');
    lines.push(pt(cfg, key, { welcome }));
  }
  // maxSentences is NOT applied when the length is "long", so "long" is never silently capped.
  if (c.maxSentences > 0 && cfg.general.responseLength !== 'long') lines.push(pt(cfg, 'maxSentences', { n: c.maxSentences }));
  if (c.maxResponseChars > 0) lines.push(pt(cfg, 'maxChars', { n: c.maxResponseChars }));
  lines.push(pt(cfg, c.useBulletPoints ? 'bulletsOn' : 'bulletsOff'));
  if (c.alwaysGreet && !welcome) lines.push(pt(cfg, 'alwaysGreet'));
  if (c.useCustomerName) lines.push(pt(cfg, 'useName'));
  if (c.askFollowUp) lines.push(pt(cfg, 'followUp'));
  if (c.alwaysEndWithCta) lines.push(pt(cfg, 'endWithCta'));
  if (c.typingStyle?.trim()) lines.push(pt(cfg, 'typingStyle', { text: c.typingStyle.trim() }));
  return section(pt(cfg, 'conversationHeader'), lines);
}

/** Normalize text for cross-section duplicate detection (whitespace + case). */
function norm(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, ' ');
}

function safetySection(cfg: AiConfig): string {
  const s = cfg.safety;
  const lines: string[] = [];
  if (s.businessOnlyMode) lines.push(pt(cfg, 'businessOnly'));
  if (s.refusePolitical) lines.push(pt(cfg, 'refusePolitical'));
  if (s.refuseReligious) lines.push(pt(cfg, 'refuseReligious'));
  if (s.refuseMedical) lines.push(pt(cfg, 'refuseMedical'));
  if (s.refuseLegal) lines.push(pt(cfg, 'refuseLegal'));
  // Drop any forbidden topic already stated verbatim as a business rule (paid for twice otherwise).
  const ruleSet = new Set(cfg.businessRules.map(norm));
  const topics = s.forbiddenTopics.filter((t) => t.trim() && !ruleSet.has(norm(t)));
  if (topics.length) lines.push(pt(cfg, 'forbiddenTopics', { topics: bullets(topics) }));
  if (s.safeMode) lines.push(pt(cfg, 'safeMode'));
  return section(pt(cfg, 'safetyHeader'), lines);
}

const TRIGGER_KEY: Record<keyof AiConfig['handoff']['triggers'], PromptKey> = {
  complaint: 'triggerComplaint', refund: 'triggerRefund', manager: 'triggerManager',
  humanAgent: 'triggerHumanAgent', technicalSupport: 'triggerTechnicalSupport',
};

function handoffSection(cfg: AiConfig): string {
  const h = cfg.handoff;
  if (!h.enabled && !cfg.safety.humanEscalation) return '';
  const triggers: string[] = [];
  for (const [k, key] of Object.entries(TRIGGER_KEY)) {
    if (h.triggers[k as keyof typeof TRIGGER_KEY]) triggers.push(pt(cfg, key));
  }
  for (const t of h.customTriggers) if (t.trim()) triggers.push(t.trim());
  const lines: string[] = [];
  const used = triggers.filter((t) => t.trim());
  if (used.length) lines.push(pt(cfg, 'handoffTriggers', { triggers: used.join(', ') }));
  else if (cfg.safety.humanEscalation) lines.push(pt(cfg, 'handoffWhenUnsure'));
  if (lines.some((l) => l.trim())) lines.push(pt(cfg, 'handoffNoTransferText'));
  return section(pt(cfg, 'handoffHeader'), lines);
}

function whatsappFormattingSection(cfg: AiConfig): string {
  // The Saudi expression guide only applies when the bot speaks Saudi Arabic.
  const isSaudi =
    (cfg.personality.language === 'ar' || cfg.personality.language === 'auto') &&
    cfg.personality.dialect === 'saudi';
  const length = cfg.general.responseLength;
  const parts = [pt(cfg, 'formatting'), pt(cfg, length === 'short' ? 'formattingShort' : 'formattingRich')];
  if (isSaudi) {
    parts.push(pt(cfg, 'saudiStyle'));
    if (length !== 'short') parts.push(pt(cfg, 'saudiExample'));
  }
  const body = parts.filter((p) => p.trim()).join('\n\n');
  return body ? [pt(cfg, 'formattingHeader'), body].filter(Boolean).join('\n') : '';
}

// ── Public API ───────────────────────────────────────────────────────────────

/** Assemble the full system prompt from config, then substitute variables. */
export function buildSystemPrompt(cfg: AiConfig, ctx: PromptContext = {}): string {
  if (cfg.rawPromptOverride?.trim()) {
    return substituteVariables(cfg.rawPromptOverride, cfg, ctx);
  }
  const sections = [
    identitySection(cfg),
    whatsappFormattingSection(cfg),
    personalitySection(cfg),
    companySection(cfg),
    productsSection(cfg),
    businessRulesSection(cfg),
    salesSection(cfg),
    conversationSection(cfg, ctx),
    safetySection(cfg),
    handoffSection(cfg),
  ].filter((s) => s && s.trim());
  const prompt = sections.join('\n\n');
  return substituteVariables(prompt, cfg, ctx);
}

/** Rough token estimate (~4 chars/token) for the preview panel. */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

/** Short human-readable lines describing the active configuration. */
export function buildConfigSummary(cfg: AiConfig): string[] {
  const out: string[] = [];
  out.push(`Tone: ${cfg.personality.tone}`);
  out.push(`Language: ${cfg.personality.language}`);
  if (cfg.personality.language !== 'en') out.push(`Arabic dialect: ${cfg.personality.dialect}`);
  if (cfg.personality.persona?.trim()) out.push('Persona: custom');
  out.push(`Emoji usage: ${cfg.personality.emojiUsage}`);
  out.push(`Response length: ${cfg.general.responseLength}`);
  out.push(`Sales mode: ${cfg.sales.mode}`);
  out.push(`Business rules: ${cfg.businessRules.filter((r) => r.trim()).length}`);
  if (cfg.products?.enabled) {
    out.push(`Products: ${(cfg.products.items || []).filter((p) => p.nameEn?.trim() || p.nameAr?.trim()).length}`);
  }
  const safetyOn = [
    cfg.safety.businessOnlyMode && 'business-only',
    cfg.safety.refusePolitical && 'no-politics',
    cfg.safety.refuseReligious && 'no-religion',
    cfg.safety.refuseMedical && 'no-medical',
    cfg.safety.refuseLegal && 'no-legal',
    cfg.safety.safeMode && 'safe-mode',
  ].filter(Boolean);
  out.push(`Safety: ${safetyOn.length ? safetyOn.join(', ') : 'off'}`);
  out.push(`Handoff: ${cfg.handoff.enabled ? 'on' : 'off'}`);
  const knowledge = Object.values(cfg.company).filter((v) => v?.trim()).length;
  out.push(`Company fields filled: ${knowledge}/10`);
  return out;
}
