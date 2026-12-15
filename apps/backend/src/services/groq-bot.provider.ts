import { logger } from '../lib/logger';
import { chatbotSettingsService } from './chatbot-settings.service';
import { aiConfigService } from './ai-config.service';
import { runBotTurn } from './bot-turn';
import type { AiBotProvider, ConversationContext } from './ai-bot.service';

export class GroqBotProvider implements AiBotProvider {
  readonly name = 'groq';

  async generateReply(ctx: ConversationContext): Promise<string | null> {
    const cfg = await aiConfigService.load();

    // Master switch lives on the unified AiConfig. isBotActive already gates
    // this, but keep the guard so direct calls behave correctly too.
    if (!cfg.enabled) return null;

    // Keys are held in chatbotSettings; the router picks the healthiest free
    // bucket (Gemini → Groq) so the bot doesn't burn a single quota.
    const s = chatbotSettingsService.get();
    if (!s.apiKey && !s.geminiApiKey && !process.env.GROQ_API_KEY && !process.env.GEMINI_API_KEY) {
      // Still run the turn: a first reply gets the welcome even without a model.
      logger.warn('groq_bot.missing_api_key', { hint: 'Set a Groq or Gemini key in AI settings' });
    }

    // Shared with the test panel: welcome, salam, language and model routing.
    const { text } = await runBotTurn({
      cfg,
      history: ctx.recentMessages.map((m) => ({ role: m.fromMe ? 'assistant' : 'user', content: m.body || '' })),
      inboundText: ctx.inboundText,
      isFirstReply: Boolean(ctx.isFirstMessage),
      customerName: ctx.contactName,
      goal: ctx.goal,
    });
    return text;
  }
}
