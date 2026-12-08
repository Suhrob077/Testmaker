import { InlineKeyboard, Keyboard } from 'grammy';
import { config } from './config.js';

export function mainMenuKeyboard(isAdminUser = false) {
  const kb = new Keyboard()
    .text('📚 Testlar')
    .text('📝 Test yaratish (50 ⭐)')
    .row()
    .text('👤 Mening testlarim')
    .text('⭐ VIP olish')
    .row()
    .text('🆘 Adminga murojaat');
  if (config.webappUrl) kb.text('🌐 Sayt / Mini App');
  if (isAdminUser) kb.row().text('🛠 Admin panel');
  return kb.resized();
}

export function vipMenuKeyboard(user) {
  const kb = new InlineKeyboard();
  if (!user?.vip) {
    kb.text(`⭐ ${config.vipStars} Yulduzcha bilan VIP`, 'vip:stars')
      .row()
      .text(`💳 Pay / Karta (${config.vipPriceUzs} UZS)`, 'vip:card')
      .row();
  }
  kb.text('🔗 Sayt ID ni ulash', 'vip:link');
  if (config.webappUrl) kb.row().webApp('🌐 Saytda ochish', `${config.webappUrl}?mode=vip&tgId=${user?.tgId || ''}`);
  return kb;
}

export function scanResultKeyboard(validCount, tgId = '') {
  const kb = new InlineKeyboard()
    .text(`✅ Saqlash (${validCount} ta · VIP)`, 'up:save')
    .row()
    .text("⚙ Qo'lda sozlash (22 qoida)", 'up:settings')
    .text('✏️ Pro-tahrirlash', 'up:pro:0')
    .row()
    .text('📄 Xom matn', 'up:raw')
    .text('🆘 Adminga murojaat', 'report:start')
    .row()
    .text('❌ Bekor qilish', 'up:cancel');
  if (config.webappUrl) {
    kb.row().webApp('🌐 Saytda Pro-tahrirlash', `${config.webappUrl}?mode=creator&tgId=${tgId}`);
  }
  return kb;
}
