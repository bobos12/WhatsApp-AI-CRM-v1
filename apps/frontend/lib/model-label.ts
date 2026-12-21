const LABELS: Record<string, string> = {
  'openai/gpt-oss-120b': 'Groq · GPT-OSS 120B',
  'openai/gpt-oss-20b': 'Groq · GPT-OSS 20B',
};
const GEMINI_KIND: Record<string, string> = { 'flash-lite': 'Flash-Lite', flash: 'Flash', pro: 'Pro' };

/** Friendly name for a model id. Gemini ids are discovered by the backend, so their labels come from the id. */
export function modelLabel(model: string): string {
  if (LABELS[model]) return LABELS[model];
  const gem = model.match(/^gemini-([\d.]+)-(flash-lite|flash|pro)$/);
  if (gem) return `Gemini · ${gem[1]} ${GEMINI_KIND[gem[2]]}`;
  const gemma = model.match(/^gemma-([\d.]+)-(\d+)b/);
  if (gemma) return `Gemma · ${gemma[1]} ${gemma[2]}B`;
  return /^(gemini|gemma)-/.test(model) ? model : `Groq · ${model.split('/').pop()}`;
}
