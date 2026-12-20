'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RotateCcw, Copy, Check, RefreshCw } from 'lucide-react';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { MoreOptions, TextArea, Field, TextInput } from './primitives';
import type { AiConfig, AiPlatformConfig } from '@/app/(dashboard)/admin/ai-config/types';

/** Arabic or English label, by the page language. */
function useL() {
  const { i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar');
  return (en: string, arText: string) => (ar ? arText : en);
}

/**
 * A list kept as one text box: items separated by commas (، or ,) or new lines.
 * Edited as free text, turned into the list when the box loses focus.
 */
export function ListTextArea({ items, onChange, rows = 2, placeholder }: {
  items: string[]; onChange: (v: string[]) => void; rows?: number; placeholder?: string;
}) {
  const joined = items.join('، ');
  const [text, setText] = useState(joined);
  useEffect(() => { setText(joined); }, [joined]);
  const commit = () => {
    const next = text.split(/[،,\n]/).map((s) => s.trim()).filter(Boolean);
    if (JSON.stringify(next) !== JSON.stringify(items)) onChange(next);
    else setText(joined);
  };
  return (
    <textarea
      value={text}
      rows={rows}
      placeholder={placeholder}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      className="field min-h-0 resize-y py-2 leading-6"
    />
  );
}

// ── Every sentence the platform adds, grouped as they appear in the prompt ──

type Label = [en: string, ar: string];
const GROUPS: Array<{ id: string; title: Label; hint: Label; keys: Array<[key: string, label: Label]> }> = [
  { id: 'identity', title: ['Identity', 'الهوية'], hint: ['The opening lines of the prompt.', 'أول سطور في التعليمات.'], keys: [
    ['identity', ['Who the bot is', 'من هو البوت']],
    ['identitySaudi', ['Who the bot is (Saudi dialect)', 'من هو البوت (لهجة سعودية)']],
    ['whoNamed', ['"You are…" with a name', '"أنت…" مع اسم']],
    ['whoUnnamed', ['"You are…" without a name', '"أنت…" بدون اسم']],
    ['forCompanyNamed', ['"for…" with a company name', '"لـ…" مع اسم الشركة']],
    ['forCompanyUnnamed', ['"for…" without a company name', '"لـ…" بدون اسم الشركة']],
    ['persona', ['Persona wrapper', 'صيغة الشخصية']],
  ] },
  { id: 'formatting', title: ['WhatsApp formatting', 'تنسيق واتساب'], hint: ['How replies look: bold, emojis, lists.', 'شكل الرد: الخط العريض والإيموجي والقوائم.'], keys: [
    ['formattingHeader', ['Heading', 'العنوان']],
    ['formatting', ['Formatting and emoji rules', 'قواعد التنسيق والإيموجي']],
    ['formattingShort', ['Extra rules for short replies', 'قواعد إضافية للردود القصيرة']],
    ['formattingRich', ['Extra rules for medium and long replies', 'قواعد إضافية للردود المتوسطة والطويلة']],
    ['saudiStyle', ['Saudi style', 'الأسلوب السعودي']],
    ['saudiExample', ['Saudi example (medium/long replies)', 'مثال سعودي (للردود المتوسطة والطويلة)']],
  ] },
  { id: 'personality', title: ['Personality', 'الشخصية'], hint: ['What each choice in Identity & voice tells the bot.', 'ما تقوله كل خيارات الهوية والأسلوب للبوت.'], keys: [
    ['personalityHeader', ['Heading', 'العنوان']],
    ['toneLine', ['Tone line', 'سطر النبرة']],
    ['toneProfessional', ['Tone: professional', 'النبرة: احترافية']],
    ['toneFriendly', ['Tone: friendly', 'النبرة: ودودة']],
    ['toneLuxury', ['Tone: luxury', 'النبرة: فاخرة']],
    ['toneFormal', ['Tone: formal', 'النبرة: رسمية']],
    ['toneCasual', ['Tone: casual', 'النبرة: عفوية']],
    ['formalityLine', ['Formality line', 'سطر الرسمية']],
    ['humorLine', ['Humor line', 'سطر المرح']],
    ['levelLow', ['Level: low', 'المستوى: منخفض']],
    ['levelModerate', ['Level: moderate', 'المستوى: متوسط']],
    ['levelHigh', ['Level: high', 'المستوى: عالٍ']],
    ['emojiNone', ['Emojis: none', 'الإيموجي: بدون']],
    ['emojiLow', ['Emojis: low', 'الإيموجي: قليل']],
    ['emojiMedium', ['Emojis: medium', 'الإيموجي: متوسط']],
    ['emojiHigh', ['Emojis: high', 'الإيموجي: كثير']],
    ['alwaysArabic', ['Language: Arabic', 'اللغة: عربي']],
    ['alwaysEnglish', ['Language: English', 'اللغة: إنجليزي']],
    ['sameLanguage', ['Language: auto', 'اللغة: تلقائي']],
    ['dialectMsa', ['Dialect: Modern Standard Arabic', 'اللهجة: فصحى']],
    ['dialectLine', ['Dialect line', 'سطر اللهجة']],
    ['dialectSaudi', ['Dialect name: Saudi', 'اسم اللهجة: سعودية']],
    ['dialectGulf', ['Dialect name: Gulf', 'اسم اللهجة: خليجية']],
    ['dialectEgyptian', ['Dialect name: Egyptian', 'اسم اللهجة: مصرية']],
    ['dialectLevantine', ['Dialect name: Levantine', 'اسم اللهجة: شامية']],
    ['writingStyleLine', ['Writing style line', 'سطر أسلوب الكتابة']],
    ['creativityLow', ['Creativity: low', 'الإبداع: منخفض']],
    ['creativityHigh', ['Creativity: high', 'الإبداع: عالٍ']],
  ] },
  { id: 'knowledge', title: ['Knowledge headings', 'عناوين المعلومات'], hint: ['Around your company info, products and rules.', 'حول معلومات الشركة والمنتجات والقواعد.'], keys: [
    ['companyHeader', ['Company info heading', 'عنوان معلومات الشركة']],
    ['productsHeader', ['Products heading', 'عنوان المنتجات']],
    ['productUnavailable', ['Unavailable product note', 'ملاحظة المنتج غير المتوفر']],
    ['productCurrency', ['Currency line', 'سطر العملة']],
    ['businessRulesHeader', ['Business rules heading', 'عنوان قواعد العمل']],
  ] },
  { id: 'sales', title: ['Sales', 'المبيعات'], hint: ['What each sales mode and sales field tells the bot.', 'ما يقوله كل وضع وحقل مبيعات للبوت.'], keys: [
    ['salesHeader', ['Heading', 'العنوان']],
    ['salesSoft', ['Mode: soft', 'الوضع: لطيف']],
    ['salesHard', ['Mode: assertive', 'الوضع: حازم']],
    ['salesConsultation', ['Mode: consultation', 'الوضع: استشاري']],
    ['salesQuestions', ['Qualification questions line', 'سطر أسئلة التأهيل']],
    ['salesBooking', ['Booking flow line', 'سطر خطوات الحجز']],
    ['salesCta', ['Call to action line', 'سطر الدعوة للإجراء']],
    ['salesUpsell', ['Upsell line', 'سطر البيع الإضافي']],
    ['salesCrossSell', ['Cross-sell line', 'سطر البيع المتقاطع']],
    ['salesClosing', ['Closing line', 'سطر الإغلاق']],
  ] },
  { id: 'conversation', title: ['Conversation', 'المحادثة'], hint: ['Reply length, welcome and conversation toggles.', 'طول الرد والترحيب وخيارات المحادثة.'], keys: [
    ['conversationHeader', ['Heading', 'العنوان']],
    ['lengthShort', ['Length: short', 'الطول: قصير']],
    ['lengthMedium', ['Length: medium', 'الطول: متوسط']],
    ['lengthLong', ['Length: long', 'الطول: طويل']],
    ['salamRule', ['Return the salam', 'رد السلام']],
    ['welcomeFirstExact', ['Welcome, first message, exact', 'الترحيب، أول رسالة، حرفيًا']],
    ['welcomeFirst', ['Welcome, first message', 'الترحيب، أول رسالة']],
    ['welcomePreviewExact', ['Welcome, unknown if first, exact', 'الترحيب، غير معروف إن كانت الأولى، حرفيًا']],
    ['welcomePreview', ['Welcome, unknown if first', 'الترحيب، غير معروف إن كانت الأولى']],
    ['maxSentences', ['Sentence limit', 'حد الجمل']],
    ['maxChars', ['Character limit', 'حد الأحرف']],
    ['bulletsOn', ['Bullet points: on', 'النقاط: مفعّلة']],
    ['bulletsOff', ['Bullet points: off', 'النقاط: متوقفة']],
    ['alwaysGreet', ['Always greet', 'الترحيب دائمًا']],
    ['useName', ['Use the customer\'s name', 'استخدام اسم العميل']],
    ['followUp', ['End with a question', 'إنهاء الرد بسؤال']],
    ['endWithCta', ['End with a call to action', 'إنهاء الرد بدعوة للإجراء']],
    ['typingStyle', ['Typing style line', 'سطر أسلوب الكتابة']],
  ] },
  { id: 'safety', title: ['Safety', 'الأمان'], hint: ['What each safety switch tells the bot.', 'ما يقوله كل مفتاح أمان للبوت.'], keys: [
    ['safetyHeader', ['Heading', 'العنوان']],
    ['businessOnly', ['Business only', 'العمل فقط']],
    ['refusePolitical', ['No politics', 'بدون سياسة']],
    ['refuseReligious', ['No religion', 'بدون دين']],
    ['refuseMedical', ['No medical advice', 'بدون نصائح طبية']],
    ['refuseLegal', ['No legal advice', 'بدون نصائح قانونية']],
    ['forbiddenTopics', ['Forbidden topics line', 'سطر المواضيع الممنوعة']],
    ['safeMode', ['Safe mode', 'الوضع الآمن']],
  ] },
  { id: 'handoff', title: ['Handoff (in the prompt)', 'التحويل (في التعليمات)'], hint: ['How the bot is told when to hand off.', 'كيف يُقال للبوت متى يحوّل.'], keys: [
    ['handoffHeader', ['Heading', 'العنوان']],
    ['handoffTriggers', ['When to hand off', 'متى يحوّل']],
    ['triggerComplaint', ['Name: complaint', 'الاسم: شكوى']],
    ['triggerRefund', ['Name: refund', 'الاسم: استرداد']],
    ['triggerManager', ['Name: manager', 'الاسم: مدير']],
    ['triggerHumanAgent', ['Name: human agent', 'الاسم: موظف']],
    ['triggerTechnicalSupport', ['Name: technical support', 'الاسم: دعم فني']],
    ['handoffWhenUnsure', ['Hand off when unsure', 'التحويل عند عدم التأكد']],
    ['handoffNoTransferText', ['Don\'t write the transfer message', 'لا تكتب رسالة التحويل']],
  ] },
  { id: 'turn', title: ['Every reply', 'مع كل رد'], hint: ['Added last, for the message being answered.', 'تُضاف في الأخير حسب الرسالة التي يرد عليها.'], keys: [
    ['turnHeader', ['Heading', 'العنوان']],
    ['welcomeAlreadySent', ['Welcome already sent', 'الترحيب أُرسل مسبقًا']],
    ['welcomeOnlyTranslated', ['Welcome only, translated', 'الترحيب فقط، مترجم']],
    ['welcomeOpenTranslated', ['Open with the welcome, translated', 'البدء بالترحيب، مترجم']],
    ['salamAlreadySent', ['Salam already returned', 'السلام مردود مسبقًا']],
    ['handoffMark', ['How to hand off', 'طريقة التحويل']],
    ['handoffMarkQualified', ['…after qualification questions', '…بعد أسئلة التأهيل']],
    ['priceException', ['Topic the bot may price and close', 'موضوع يسعّره البوت ويكمله']],
    ['noLinks', ['Can\'t open links', 'لا يفتح الروابط']],
    ['replyArabic', ['Reply in Arabic', 'الرد بالعربي']],
    ['replyEnglish', ['Reply in English', 'الرد بالإنجليزي']],
    ['lastMessageArabic', ['Last message is Arabic', 'آخر رسالة بالعربي']],
    ['lastMessageLatin', ['Last message is not Arabic', 'آخر رسالة ليست بالعربي']],
    ['lastMessageAny', ['Language unknown', 'اللغة غير معروفة']],
    ['leadInfo', ['What we know about the customer', 'ما نعرفه عن العميل']],
    ['teamTalked', ['A team member already talked', 'موظف تحدث مع العميل']],
    ['teamTalkedHandoff', ['…hand off if only the team can answer', '…التحويل إذا الفريق وحده يقدر يجاوب']],
    ['goal', ['Conversation goal', 'هدف المحادثة']],
    ['cannotSeeImage', ['Can\'t see the picture', 'لا يرى الصورة']],
  ] },
];

const SENT: Array<[key: string, label: Label]> = [
  ['salamReplyAr', ['Salam reply (Arabic)', 'رد السلام (عربي)']],
  ['salamReplyEn', ['Salam reply (English)', 'رد السلام (إنجليزي)']],
  ['transferAr', ['Built-in transfer message (Arabic)', 'رسالة التحويل الافتراضية (عربي)']],
  ['transferEn', ['Built-in transfer message (English)', 'رسالة التحويل الافتراضية (إنجليزي)']],
  ['offHoursAr', ['Built-in closed message (Arabic)', 'رسالة خارج الدوام الافتراضية (عربي)']],
  ['offHoursEn', ['Built-in closed message (English)', 'رسالة خارج الدوام الافتراضية (إنجليزي)']],
  ['unheardVoiceAr', ['Couldn\'t hear the voice note (Arabic)', 'لم يُسمع التسجيل الصوتي (عربي)']],
  ['unheardVoiceEn', ['Couldn\'t hear the voice note (English)', 'لم يُسمع التسجيل الصوتي (إنجليزي)']],
  ['soonAr', ['{next_time} while the team is open (Arabic)', '{next_time} أثناء الدوام (عربي)']],
  ['soonEn', ['{next_time} while the team is open (English)', '{next_time} أثناء الدوام (إنجليزي)']],
];

const placeholders = (text: string) => [...new Set(text.match(/(?<!\{)\{\w+\}(?!\})/g) ?? [])];

function TextRow({ label, value, initial, onChange }: { label: string; value: string; initial?: string; onChange: (v: string) => void }) {
  const L = useL();
  const changed = initial !== undefined && value !== initial;
  const vars = placeholders(initial ?? value);
  const rows = Math.min(10, Math.max(1, Math.ceil((value || '').length / 90) + (value.match(/\n/g)?.length ?? 0)));
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <span className="text-[13px] font-medium text-ink">{label}</span>
        {changed && <span className="chip chip-brand text-2xs">{L('Edited', 'معدّل')}</span>}
        <span className="flex-1" />
        {vars.map((v) => <code key={v} dir="ltr" className="rounded bg-raised px-1.5 py-0.5 font-mono text-2xs text-ink-3">{v}</code>)}
        {changed && (
          <button type="button" onClick={() => onChange(initial!)} className="flex items-center gap-1 text-2xs text-ink-3 hover:text-ink" title={L('Back to the default', 'رجوع للافتراضي')}>
            <RotateCcw className="h-3 w-3" aria-hidden="true" /> {L('Default', 'الافتراضي')}
          </button>
        )}
      </div>
      <TextArea value={value} rows={rows} onChange={onChange} placeholder={L('Empty: this sentence is not sent.', 'فارغ: هذه الجملة لا تُرسل.')} />
    </div>
  );
}

/** Every sentence the platform writes into the prompt or sends itself, editable. */
export function PlatformTexts({ platform, onChange }: { platform: AiPlatformConfig; onChange: (p: Partial<AiPlatformConfig>) => void }) {
  const L = useL();
  const [defaults, setDefaults] = useState<AiPlatformConfig | null>(null);
  useEffect(() => { api.get('/api/chatbot/ai-config/platform-defaults').then(setDefaults).catch(() => {}); }, []);
  const edited = (keys: string[], cur: Record<string, string>, def?: Record<string, string>) =>
    def ? keys.filter((k) => cur[k] !== def[k]).length : 0;

  return (
    <div className="space-y-3">
      {GROUPS.map((g) => {
        const n = edited(g.keys.map(([k]) => k), platform.prompt, defaults?.prompt);
        return (
          <MoreOptions key={g.id} label={`${L(...g.title)}${n ? ` · ${L(`${n} edited`, `${n} معدّل`)}` : ''}`}>
            <p className="text-xs leading-5 text-ink-3">{L(...g.hint)}</p>
            {g.keys.map(([key, label]) => (
              <TextRow
                key={key}
                label={L(...label)}
                value={platform.prompt[key] ?? ''}
                initial={defaults?.prompt[key]}
                onChange={(v) => onChange({ prompt: { ...platform.prompt, [key]: v } })}
              />
            ))}
          </MoreOptions>
        );
      })}
      <MoreOptions label={L('Messages sent without the AI', 'رسائل تُرسل بدون الذكاء الاصطناعي')}>
        <p className="text-xs leading-5 text-ink-3">{L('Used when your own message for that case is blank, or is Arabic and the customer writes in English.', 'تُستخدم إذا كانت رسالتك لهذه الحالة فارغة، أو بالعربي والعميل يكتب بالإنجليزي.')}</p>
        {SENT.map(([key, label]) => (
          <TextRow key={key} label={L(...label)} value={platform.sent[key] ?? ''} initial={defaults?.sent[key]}
            onChange={(v) => onChange({ sent: { ...platform.sent, [key]: v } })} />
        ))}
      </MoreOptions>
      <MoreOptions label={L('Greetings and limits', 'التحيات والحدود')}>
        <Field label={L('Greeting words', 'كلمات التحية')} hint={L('A message made only of these is a greeting: the welcome goes out without asking the AI.', 'الرسالة المكوّنة منها فقط تُعتبر تحية: يُرسل الترحيب بدون سؤال الذكاء الاصطناعي.')}>
          <ListTextArea items={platform.greetingWords} rows={3} onChange={(v) => onChange({ greetingWords: v })} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={L('History length when memory is 0', 'عدد الرسائل السابقة إذا الذاكرة 0')}>
            <TextInput type="number" value={platform.limits.defaultContextLength} onChange={(v) => onChange({ limits: { ...platform.limits, defaultContextLength: Math.max(1, parseInt(v) || 1) } })} />
          </Field>
          <Field label={L('Goal: most characters', 'الهدف: أقصى عدد أحرف')}>
            <TextInput type="number" value={platform.limits.goalMaxChars} onChange={(v) => onChange({ limits: { ...platform.limits, goalMaxChars: Math.max(0, parseInt(v) || 0) } })} />
          </Field>
          <Field label={L('Team messages shown to the bot', 'رسائل الفريق التي يراها البوت')}>
            <TextInput type="number" value={platform.limits.teamMessagesShown} onChange={(v) => onChange({ limits: { ...platform.limits, teamMessagesShown: Math.max(0, parseInt(v) || 0) } })} />
          </Field>
          <Field label={L('Longest typing delay (ms)', 'أطول تأخير للكتابة (ms)')}>
            <TextInput type="number" value={platform.limits.typingDelayMaxMs} onChange={(v) => onChange({ limits: { ...platform.limits, typingDelayMaxMs: Math.max(0, parseInt(v) || 0) } })} />
          </Field>
        </div>
      </MoreOptions>
    </div>
  );
}

/** The exact system prompt the bot receives, built from the settings on screen (saved or not). */
export function PromptPreview({ config }: { config: AiConfig }) {
  const L = useL();
  const [message, setMessage] = useState('');
  const [firstReply, setFirstReply] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [tokens, setTokens] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const body = useMemo(() => JSON.stringify({ config, message, firstReply }), [config, message, firstReply]);

  useEffect(() => {
    const id = setTimeout(async () => {
      setLoading(true);
      try {
        const r = await api.post('/api/chatbot/ai-config/preview', JSON.parse(body));
        setPrompt(r.systemPrompt ?? ''); setTokens(r.estimatedTokens ?? 0); setError('');
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setLoading(false);
      }
    }, 600);
    return () => clearTimeout(id);
  }, [body]);

  const copy = async () => {
    await navigator.clipboard.writeText(prompt).catch(() => {});
    setCopied(true); setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <Field label={L('Sample customer message', 'رسالة عميل للتجربة')} hint={L('The last part of the prompt depends on the message.', 'آخر جزء من التعليمات يعتمد على الرسالة.')}>
          <TextInput value={message} placeholder="عندي سؤال" onChange={setMessage} />
        </Field>
        <label className="flex h-9 cursor-pointer items-center gap-2 text-[13px] text-ink-2">
          <input type="checkbox" checked={firstReply} onChange={(e) => setFirstReply(e.target.checked)} className="h-4 w-4 accent-[var(--brand)]" />
          {L('First message of the chat', 'أول رسالة في المحادثة')}
        </label>
      </div>
      <div className="flex items-center gap-3 text-xs text-ink-3">
        <span className="tabular-nums">{prompt.length.toLocaleString()} {L('characters', 'حرف')} · ~{tokens.toLocaleString()} tokens</span>
        {loading && <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-label={L('Updating', 'جارٍ التحديث')} />}
        <span className="flex-1" />
        <button type="button" onClick={copy} disabled={!prompt} className="btn btn-secondary h-8 px-2.5 text-xs">
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {copied ? L('Copied', 'تم النسخ') : L('Copy', 'نسخ')}
        </button>
      </div>
      {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      <pre
        dir="auto"
        className={cn('max-h-[560px] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-raised/40 p-3 font-mono text-[12px] leading-5 text-ink-2', loading && 'opacity-70')}
      >
        {prompt || ' '}
      </pre>
    </div>
  );
}
