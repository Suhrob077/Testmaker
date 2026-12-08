import { Bot } from 'grammy';
import { config } from './config.js';
import { registerGroupHandlers } from './handlers/group.js';
import { registerAdminHandlers } from './handlers/admin.js';
import { registerPrivateHandlers } from './handlers/private.js';

if (!config.botToken || config.botToken.startsWith('YOUR_')) {
  console.error('❌ bot/.env faylida BOT_TOKEN kiritilmagan!');
  process.exit(1);
}

const bot = new Bot(config.botToken);

bot.catch((err) => {
  console.error('Bot xatosi:', err.error || err);
});

registerAdminHandlers(bot);
registerGroupHandlers(bot);
registerPrivateHandlers(bot);

bot.api.setMyCommands([
  { command: 'start', description: 'Botni ishga tushirish / Asosiy menyu' },
  { command: 'quiz', description: 'Guruhda jamoaviy vaqtli test boshlash' },
  { command: 'settings', description: 'Guruh vaqti (20-60s) va free limit sozlamalari' },
  { command: 'settime', description: 'Savol vaqtini belgilash (20-60 soniya)' },
  { command: 'setfreelimit', description: 'Guruhda bepul quizlar sonini belgilash' },
  { command: 'stopquiz', description: 'Joriy guruh quizini to‘xtatish' },
  { command: 'admin', description: 'Admin panel' },
]).catch(() => {});

bot.start({
  onStart: (info) => {
    console.log(`✅ TestMaker Bot ishga tushdi: @${info.username}`);
  },
});
