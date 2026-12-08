import { InlineKeyboard } from 'grammy';
import { isAdmin } from '../config.js';
import {
  listPendingPayments,
  resolvePaymentRequest,
  listOpenReports,
  resolveErrorReport,
  listModules,
  setModuleVip,
  removeModule,
} from '../firebase.js';
import { escapeHtml } from './group.js';

export const adminSessions = new Map(); // adminTgId -> { action: 'reply_user', targetTgId, reportId }

export function registerAdminHandlers(bot) {
  const showAdminMenu = async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return;
    const kb = new InlineKeyboard()
      .text("💳 Kutilayotgan to'lovlar", 'adm:payments')
      .text('🆘 Ochiq murojaatlar', 'adm:reports')
      .row()
      .text('📚 Testlarni boshqarish', 'adm:mods:0');
    await ctx.reply('🛠 <b>Admin Panel</b>\nKerakli bo‘limni tanlang:', {
      parse_mode: 'HTML',
      reply_markup: kb,
    });
  };

  bot.command('admin', showAdminMenu);
  bot.hears('🛠 Admin panel', showAdminMenu);

  // Kutilayotgan to'lovlar
  bot.callbackQuery('adm:payments', async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.answerCallbackQuery('Ruxsat yo‘q');
    await ctx.answerCallbackQuery();
    const list = await listPendingPayments();
    if (!list.length) return ctx.reply('✅ Kutilayotgan to‘lov so‘rovlari yo‘q.');
    for (const p of list) {
      const kb = new InlineKeyboard()
        .text('✅ VIP berish', `adm:pay:ok:${p.id}:${p.tgId || ''}`)
        .text('❌ Rad etish', `adm:pay:no:${p.id}:${p.tgId || ''}`);
      await ctx.reply(
        `💳 <b>To'lov so'rovi</b>\n` +
          `👤 ${escapeHtml(p.nick)} (ID: <code>${escapeHtml(p.code || '—')}</code>)\n` +
          `💵 Summa: ${escapeHtml(p.amount)}\n` +
          `📝 Izoh: ${escapeHtml(p.note)}`,
        { parse_mode: 'HTML', reply_markup: kb }
      );
    }
  });

  // Pay tasdiqlash / rad etish
  bot.callbackQuery(/^adm:pay:(ok|no):([^:]+):(.*)$/, async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.answerCallbackQuery('Ruxsat yo‘q');
    const [, decision, reqId, tgId] = ctx.match;
    const approved = decision === 'ok';
    const data = await resolvePaymentRequest(reqId, approved);
    await ctx.answerCallbackQuery(approved ? '✅ VIP faollashtirildi!' : '❌ Rad etildi');
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
    await ctx.reply(approved ? `✅ ${data?.nick || 'User'} ga VIP berildi.` : `❌ ${data?.nick || 'User'} so'rovi rad etildi.`);

    const target = tgId || data?.tgId;
    if (target) {
      await ctx.api
        .sendMessage(
          target,
          approved
            ? '🎉 Tabriklaymiz! To‘lovingiz tasdiqlandi va <b>★ VIP</b> faollashtirildi!'
            : '❌ Kechirasiz, to‘lov so‘rovingiz tasdiqlanmadi. Tafsilot uchun adminga murojaat qiling.',
          { parse_mode: 'HTML' }
        )
        .catch(() => {});
    }
  });

  // Ochiq murojaatlar
  bot.callbackQuery('adm:reports', async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.answerCallbackQuery('Ruxsat yo‘q');
    await ctx.answerCallbackQuery();
    const list = await listOpenReports();
    if (!list.length) return ctx.reply('✅ Ochiq murojaatlar yo‘q.');
    for (const r of list) {
      const kb = new InlineKeyboard();
      if (r.tgId) kb.text('💬 Javob yozish', `adm:rep:reply:${r.id}:${r.tgId}`);
      kb.text('✅ Yopish', `adm:rep:close:${r.id}`);
      await ctx.reply(
        `🆘 <b>Murojaat</b>\n` +
          `👤 ${escapeHtml(r.nick)} ${r.moduleTitle ? `· 📚 ${escapeHtml(r.moduleTitle)}` : ''}\n` +
          `💬 ${escapeHtml(r.message)}`,
        { parse_mode: 'HTML', reply_markup: kb }
      );
    }
  });

  bot.callbackQuery(/^adm:rep:close:(.+)$/, async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.answerCallbackQuery('Ruxsat yo‘q');
    await resolveErrorReport(ctx.match[1]);
    await ctx.answerCallbackQuery('Yopildi!');
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
  });

  bot.callbackQuery(/^adm:rep:reply:([^:]+):(.+)$/, async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.answerCallbackQuery('Ruxsat yo‘q');
    const [, reportId, targetTgId] = ctx.match;
    adminSessions.set(String(ctx.from.id), { action: 'reply_user', reportId, targetTgId });
    await ctx.answerCallbackQuery();
    await ctx.reply(`💬 Foydalanuvchiga (TG: <code>${targetTgId}</code>) javob matnini yuboring:`, { parse_mode: 'HTML' });
  });

  // Testlarni boshqarish (FREE <-> VIP / Delete)
  bot.callbackQuery(/^adm:mods:(\d+)$/, async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.answerCallbackQuery('Ruxsat yo‘q');
    const page = Number(ctx.match[1]);
    const mods = await listModules();
    const slice = mods.slice(page * 8, page * 8 + 8);
    const kb = new InlineKeyboard();
    for (const m of slice) {
      kb.text(`${m.vip ? '👑' : '🆓'} ${m.title}`, `adm:mod:toggle:${m.id}:${page}`)
        .text('🗑', `adm:mod:del:${m.id}:${page}`)
        .row();
    }
    if (page > 0) kb.text('⬅️', `adm:mods:${page - 1}`);
    if ((page + 1) * 8 < mods.length) kb.text('➡️', `adm:mods:${page + 1}`);
    await ctx.answerCallbackQuery();
    await ctx.editMessageText(`📚 <b>Testlar (${mods.length} ta)</b>\nBosib FREE ↔ VIP almashtiring:`, {
      parse_mode: 'HTML',
      reply_markup: kb,
    }).catch(() =>
      ctx.reply(`📚 <b>Testlar (${mods.length} ta)</b>`, { parse_mode: 'HTML', reply_markup: kb })
    );
  });

  bot.callbackQuery(/^adm:mod:(toggle|del):([^:]+):(\d+)$/, async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.answerCallbackQuery('Ruxsat yo‘q');
    const [, act, id, page] = ctx.match;
    const mods = await listModules();
    const m = mods.find((x) => x.id === id);
    if (!m) return ctx.answerCallbackQuery('Topilmadi');
    if (act === 'toggle') {
      await setModuleVip(id, !m.vip);
      await ctx.answerCallbackQuery(`Endi ${!m.vip ? 'VIP' : 'FREE'}`);
    } else {
      await removeModule(id);
      await ctx.answerCallbackQuery("O'chirildi!");
    }
    const updated = await listModules();
    const p = Number(page);
    const slice = updated.slice(p * 8, p * 8 + 8);
    const kb = new InlineKeyboard();
    for (const x of slice) {
      kb.text(`${x.vip ? '👑' : '🆓'} ${x.title}`, `adm:mod:toggle:${x.id}:${p}`)
        .text('🗑', `adm:mod:del:${x.id}:${p}`)
        .row();
    }
    if (p > 0) kb.text('⬅️', `adm:mods:${p - 1}`);
    if ((p + 1) * 8 < updated.length) kb.text('➡️', `adm:mods:${p + 1}`);
    await ctx.editMessageReplyMarkup({ reply_markup: kb }).catch(() => {});
  });
}
