import { onRequest } from 'firebase-functions/v2/https';
import { Bot, webhookCallback } from 'grammy';
import { registerAdminHandlers } from '../bot/src/handlers/admin.js';
import { registerGroupHandlers } from '../bot/src/handlers/group.js';
import { registerPrivateHandlers } from '../bot/src/handlers/private.js';

let botInstance = null;

function getBot() {
  if (botInstance) return botInstance;
  const token = process.env.BOT_TOKEN || '';
  if (!token) throw new Error('BOT_TOKEN environment variable is missing');
  const bot = new Bot(token);
  bot.catch((err) => console.error('Webhook bot error:', err.error || err));
  registerAdminHandlers(bot);
  registerGroupHandlers(bot);
  registerPrivateHandlers(bot);
  botInstance = bot;
  return botInstance;
}

export const telegramWebhook = onRequest(
  {
    region: 'asia-southeast1',
    timeoutSeconds: 300,
    memory: '512MiB',
  },
  async (req, res) => {
    const bot = getBot();
    const handler = webhookCallback(bot, 'https');
    return handler(req, res);
  }
);
