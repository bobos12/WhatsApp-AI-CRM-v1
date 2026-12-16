// Safety net for "thinking" models that leak their reasoning into the reply text
// (e.g. Gemma returning `<thought>…</thought>` before — or instead of — the
// answer). Whatever is left after stripping is what may be sent to a customer.

const CLOSED_BLOCK = /<(thought|think|thinking)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
// An opening tag with no closing tag: the model was cut off mid-thought, so
// everything from the tag to the end is reasoning, not answer.
const UNCLOSED_TAIL = /<(thought|think|thinking)\b[^>]*>[\s\S]*$/i;
// A stray closing tag with no opener (the opener was dropped upstream): the
// text before it is reasoning.
const ORPHAN_CLOSE = /^[\s\S]*<\/(thought|think|thinking)\s*>/i;

export function stripThoughts(text: string | null | undefined): string {
  if (!text) return '';
  return text
    .replace(CLOSED_BLOCK, '')
    .replace(UNCLOSED_TAIL, '')
    .replace(ORPHAN_CLOSE, '')
    .trim();
}

// Never something a business would write to its own customer, in any language.
const REASONING = [
  /\b(the|this) user('s)?\b/i,
  /\bthe customer('s message)? (is asking|is greeting|asked|said|says|wants|greeted|wrote)\b/i,
  /\bI (should|need to|must) (reply|respond|answer|greet|follow)\b/i,
  /\b(my|the) (system prompt|instructions)\b/i,
  /^\s*(\*+\s*)?(draft|constraints?|reasoning|persona|final answer)(\s*\d+)?\s*\**\s*:/im,
];
// Eight English words in a row are not a product name inside an Arabic reply.
const ENGLISH_RUN = /(?:\b[A-Za-z][A-Za-z'’-]*\b[ ,;:]+){7,}[A-Za-z]+/;

/** True when a reply reads like the model thinking out loud, untagged, instead of talking to the customer. */
export function looksLikeReasoning(text: string, expectArabic: boolean): boolean {
  const clean = text.replace(/https?:\/\/\S+/g, '');
  return REASONING.some((re) => re.test(clean)) || (expectArabic && ENGLISH_RUN.test(clean));
}
