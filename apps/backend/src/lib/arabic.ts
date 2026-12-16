/** Fold spelling variants so "الأسعار" and "الاسعار" compare equal. For matching only, never for display. */
export function normalizeArabic(text: string): string {
  return (text ?? '')
    .normalize('NFKC')
    .replace(/[ؐ-ؚـً-ٰٟۖ-ۭ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** The first trigger word or phrase found in the text, or null. */
export function findTrigger(text: string, triggers: string[]): string | null {
  const haystack = normalizeArabic(text);
  return triggers.find((t) => {
    const needle = normalizeArabic(t);
    return needle !== '' && haystack.includes(needle);
  }) ?? null;
}
