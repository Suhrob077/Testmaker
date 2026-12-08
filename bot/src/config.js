import 'dotenv/config';

const adminIds = (process.env.ADMIN_TG_IDS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

export const config = {
  botToken: process.env.BOT_TOKEN || '',
  adminIds,
  adminUsername: (process.env.ADMIN_USERNAME || '').replace('@', ''),
  cardNumber: process.env.CARD_NUMBER || '8600 0000 0000 0000',
  vipPriceUzs: process.env.VIP_PRICE_UZS || '20 000',
  vipStars: Math.max(1, Number(process.env.VIP_STARS) || 50),
  uploadStars: Math.max(1, Number(process.env.UPLOAD_STARS) || 50),
  webappUrl: (process.env.WEBAPP_URL || '').replace(/\/+$/, ''),
  minQuizSec: 20,
  maxQuizSec: 60,
  defaultQuizSec: 30,
  defaultFreeGroupQuizzes: 3,
};

export function isAdmin(tgId) {
  return adminIds.includes(String(tgId));
}
