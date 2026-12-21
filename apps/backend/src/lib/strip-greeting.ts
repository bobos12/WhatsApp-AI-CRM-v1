// Removes a salam/greeting the model wrote at the start of its reply, for when
// the system has already put one there. The phrases come from settings.

import { normalizeArabic } from './arabic';

const MARKS = '[\\u0610-\\u061A\\u0640\\u064B-\\u065F\\u0670]*';
const EMOJI = '\\p{Extended_Pictographic}\\u{FE0F}\\u{200D}\\u{1F3FB}-\\u{1F3FF}';
const VARIANTS: Record<string, string> = { ا: '[اأإآٱ]', ه: '[هة]', ي: '[يى]' };

/** Matches a phrase however it is spelled: hamza, taa marbuta, diacritics, spacing. */
function phrasePattern(phrase: string): string {
  return [...normalizeArabic(phrase)]
    .map((ch) => (ch === ' ' ? '\\s+' : (VARIANTS[ch] ?? ch.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')) + MARKS))
    .join('');
}

const isSalam = (phrase: string) => /سلام|salam|alaikum/i.test(normalizeArabic(phrase));

export interface StripGreetingOptions {
  phrases: string[];
  /** The welcome already sent: removed when the model repeats it word for word. */
  welcome?: string;
  customerName?: string;
  /** The model was asked to write the welcome itself: remove only a repeated salam. */
  salamOnly?: boolean;
}

export function stripLeadingGreeting(reply: string, opts: StripGreetingOptions): string {
  const phrases = opts.phrases.filter((p) => p.trim() && (!opts.salamOnly || isSalam(p)));
  const welcome = opts.salamOnly ? '' : opts.welcome?.trim() ?? '';
  const all = [...(welcome ? [welcome] : []), ...phrases].sort((a, b) => b.length - a.length);
  if (!all.length) return reply;

  // Who or what the greeting is addressed to: "أهلاً أستاذ محمد،" / "Welcome to X!"
  const name = opts.customerName?.trim().split(/\s+/)[0];
  const address = ['يا', 'أستاذ', 'أستاذة', 'أخي', 'أختي', 'أخوي', 'بك', 'بكم', 'فيك', 'فيكم', 'في', 'معنا', 'dear', 'there', 'to', ...(name ? [name] : [])]
    .map(phrasePattern).join('|');
  const clause = new RegExp(`^\\s+(?:${address})(?![\\p{L}\\p{N}])[^،,!.:؛؟?\\n${EMOJI}]{0,40}(?=[،,!:؛\\n${EMOJI}]|\\.(?:\\s|$)|$)`, 'iu');
  const separator = new RegExp(`^[*_]*[ \\t،,!.:؛…~—–${EMOJI}]*`, 'u');
  const endsHere = new RegExp(`^(?:[*_]|[ \\t]*(?:[،,!.:؛…~—–\\n${EMOJI}]|$))`, 'u');
  const patterns = all.map((p) => ({
    // A salam or the full welcome stands on its own; "أهلاً" may be part of a sentence.
    complete: p === welcome || isSalam(p),
    re: new RegExp(`^[\\s*_${EMOJI}]*${phrasePattern(p)}(?![\\p{L}\\p{N}])`, 'iu'),
  }));

  let rest = reply;
  for (let i = 0; i < 6; i += 1) {
    let next: string | null = null;
    for (const { re, complete } of patterns) {
      const m = re.exec(rest);
      if (!m) continue;
      let after = rest.slice(m[0].length);
      const addressed = clause.exec(after);
      if (addressed) after = after.slice(addressed[0].length);
      else if (!complete && !endsHere.test(after)) continue;
      next = after.replace(separator, '').trimStart();
      break;
    }
    if (next === null) break;
    rest = next;
  }
  return rest;
}
