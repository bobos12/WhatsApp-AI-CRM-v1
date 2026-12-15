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
