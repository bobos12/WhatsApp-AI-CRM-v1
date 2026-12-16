const LABELS: Record<string, string> = {
  'llama-3.3-70b-versatile': 'Groq · Llama 70B',
  'llama-3.1-8b-instant': 'Groq · Llama 8B',
  'gemma2-9b-it': 'Groq · Gemma 9B',
  'llama3-8b-8192': 'Groq · Llama3 8B',
};
const GEMINI_KIND: Record<string, string> = { 'flash-lite': 'Flash-Lite', flash: 'Flash', pro: 'Pro' };

/** Friendly name for a model id. Gemini ids are discovered by the backend, so their labels come from the id. */
export function modelLabel(model: string): string {
  if (LABELS[model]) return LABELS[model];
  const gem = model.match(/^gemini-([\d.]+)-(flash-lite|flash|pro)$/);
  if (gem) return `Gemini · ${gem[1]} ${GEMINI_KIND[gem[2]]}`;
  const gemma = model.match(/^gemma-([\d.]+)-(\d+)b/);
  if (gemma) return `Gemma · ${gemma[1]} ${gemma[2]}B`;
  return model;
}
