import { InlineKeyboard } from 'grammy';
import { config, isAdmin } from '../config.js';
import {
  getOrCreateTgUser,
  linkWebsiteCode,
  setUserVipByTgId,
  addUploadCredit,
  consumeUploadCredit,
  listModules,
  getModule,
  saveModule,
  updateModuleQuestions,
  removeModule,
  createPaymentRequest,
  createErrorReport,
  resolveErrorReport,
} from '../firebase.js';
import { SETTINGS, autoScan, parse, isValid } from '../parser.js';
import { extractTextFromBuffer } from '../fileReader.js';
import { mainMenuKeyboard, vipMenuKeyboard, scanResultKeyboard } from '../keyboards.js';
import { activeGroupQuizzes, sendVipQuestionToUser, escapeHtml } from './group.js';
import { adminSessions } from './admin.js';

// Foydalanuvchi holatlari (private chat)
const sessions = new Map(); // tgId -> { step, ... }
const soloQuizzes = new Map(); // tgId -> { mod, items, idx, right, answers }

const shuffle = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

async function notifyAdmins(api, text, replyMarkup, media = null) {
  for (const adminId of config.adminIds) {
    try {
      if (media?.type === 'photo') {
        await api.sendPhoto(adminId, media.fileId, { caption: text, parse_mode: 'HTML', reply_markup: replyMarkup });
      } else if (media?.type === 'document') {
        await api.sendDocument(adminId, media.fileId, { caption: text, parse_mode: 'HTML', reply_markup: replyMarkup });
      } else {
        await api.sendMessage(adminId, text, { parse_mode: 'HTML', reply_markup: replyMarkup });
      }
    } catch {
      // ignore unreachable admin
    }
  }
}

function renderProQuestion(items, idx, editModuleId = null) {
  const q = items[idx];
  const opts = ['A', 'B', 'C', 'D']
    .map((l, i) => `${i === q.correct ? '✅' : '▫️'} <b>${l})</b> ${escapeHtml(q.options[i] || '—')}`)
    .join('\n');
  const status = isValid(q) ? '✅ Tayyor' : '⚠️ To‘liq emas';
  const text =
    `✏️ <b>Pro-tahrirlash</b> · Savol <b>${idx + 1}/${items.length}</b> (${status})\n\n` +
    `<b>Savol:</b> ${escapeHtml(q.q || '—')}\n\n${opts}`;

  const kb = new InlineKeyboard();
  if (idx > 0) kb.text('⬅️ Oldingi', `pro:go:${idx - 1}`);
  if (idx < items.length - 1) kb.text('Keyingi ➡️', `pro:go:${idx + 1}`);
  kb.row()
    .text('📝 Savol matni', `pro:edq:${idx}`)
    .text("➕ Yangi savol", `pro:add`)
    .row()
    .text('A', `pro:edo:${idx}:0`)
    .text('B', `pro:edo:${idx}:1`)
    .text('C', `pro:edo:${idx}:2`)
    .text('D', `pro:edo:${idx}:3`)
    .row()
    .text('🎯 To‘g‘ri: A', `pro:cor:${idx}:0`)
    .text('B', `pro:cor:${idx}:1`)
    .text('C', `pro:cor:${idx}:2`)
    .text('D', `pro:cor:${idx}:3`)
    .row()
    .text('🗑 O‘chirish', `pro:del:${idx}`)
    .text(`💾 Saqlash (${items.filter(isValid).length})`, editModuleId ? `pro:save_edit` : `up:save_pro`);
  return { text, kb };
}

async function sendSoloQuestion(ctx, state) {
  const it = state.items[state.idx];
  const kb = new InlineKeyboard();
  it.opts.forEach((_, k) => kb.text('ABCD'[k], `sq:ans:${state.idx}:${k}`));
  kb.row().text('🆘 Xato haqida xabar', `report:mod:${state.mod.id}`);

  const optsText = it.opts.map((o, k) => `<b>${'ABCD'[k]})</b> ${escapeHtml(o.t)}`).join('\n');
  await ctx.reply(
    `📚 <b>${escapeHtml(state.mod.title)}</b> · ${state.idx + 1}/${state.items.length}\n\n` +
      `<b>${state.idx + 1}. ${escapeHtml(it.q)}</b>\n\n${optsText}`,
    { parse_mode: 'HTML', reply_markup: kb }
  );
}

export function registerPrivateHandlers(bot) {
  // /start
  bot.command('start', async (ctx) => {
    if (ctx.chat.type !== 'private') {
      return ctx.reply('👋 Guruhda quiz boshlash uchun /quiz buyrug‘ini bosing.');
    }
    const user = await getOrCreateTgUser(ctx.from);
    const param = (ctx.match || '').trim();

    if (param === 'vip') {
      return ctx.reply(
        `⭐ <b>VIP Bo‘limi</b>\n\n` +
          `🆔 Sizning ID: <code>${user.code}</code>\n` +
          `Holat: ${user.vip ? '<b>★ VIP faol</b>' : 'Oddiy (FREE)'}\n\n` +
          `VIP narxi: <b>${config.vipStars} ⭐ Yulduzcha</b> yoki <b>${config.vipPriceUzs} UZS</b> (Pay/Karta).`,
        { parse_mode: 'HTML', reply_markup: vipMenuKeyboard(user) }
      );
    }

    if (param.startsWith('gq_')) {
      const chatId = param.slice(3);
      const quiz = activeGroupQuizzes.get(chatId);
      if (quiz && (user.vip || isAdmin(ctx.from.id))) {
        await sendVipQuestionToUser(ctx.api, ctx.from.id, chatId, quiz);
        return;
      }
    }

    const startKb = new InlineKeyboard()
      .text('🤖 Telegramda qolish', 'nav:stay');
    if (config.webappUrl) {
      startKb.webApp('🌐 Saytda ochish', `${config.webappUrl}?tgId=${ctx.from.id}`);
    }
    startKb.row().url('👥 Guruhga qo‘shish', `https://t.me/${ctx.me.username}?startgroup=true`);

    await ctx.reply(
      `👋 Assalomu alaykum, <b>${escapeHtml(user.nick)}</b>!\n\n` +
        `<b>TestMaker</b> — ham sayt, ham Telegram bot va guruhlar uchun jamoaviy test tizimi.\n\n` +
        `🆔 Sizning ID: <code>${user.code}</code>\n` +
        `⭐ Holat: ${user.vip || isAdmin(ctx.from.id) ? '<b>★ VIP faol</b>' : 'Oddiy'}\n\n` +
        `Qayerda davom etishni tanlang:`,
      { parse_mode: 'HTML', reply_markup: startKb }
    );
    await ctx.reply('👇 Asosiy menyu:', { reply_markup: mainMenuKeyboard(isAdmin(ctx.from.id)) });
  });

  bot.callbackQuery('nav:stay', async (ctx) => {
    await ctx.answerCallbackQuery('Telegram botda davom etmoqdasiz!');
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
  });

  // 🌐 Sayt / Mini App
  bot.hears('🌐 Sayt / Mini App', async (ctx) => {
    if (!config.webappUrl) return ctx.reply('Sayt manzili sozlanmagan.');
    const kb = new InlineKeyboard().webApp('🌐 TestMaker Saytini ochish', `${config.webappUrl}?tgId=${ctx.from.id}`);
    await ctx.reply('Saytni Telegram ichida ochish uchun tugmani bosing:', { reply_markup: kb });
  });

  // 📚 Testlar
  bot.hears('📚 Testlar', async (ctx) => {
    if (ctx.chat.type !== 'private') return;
    const mods = await listModules();
    if (!mods.length) return ctx.reply("Hozircha testlar yo'q.");
    const subjects = [...new Set(mods.map((m) => m.subject))].slice(0, 20);
    const kb = new InlineKeyboard();
    subjects.forEach((s, i) => {
      kb.text(`📚 ${s}`, `sub:${i}`);
      if (i % 2 === 1) kb.row();
    });
    await ctx.reply('📚 <b>Fanlarni tanlang:</b>', { parse_mode: 'HTML', reply_markup: kb });
  });

  bot.callbackQuery(/^sub:(\d+)$/, async (ctx) => {
    const mods = await listModules();
    const subjects = [...new Set(mods.map((m) => m.subject))].slice(0, 20);
    const subName = subjects[Number(ctx.match[1])];
    if (!subName) return ctx.answerCallbackQuery('Topilmadi');
    const user = await getOrCreateTgUser(ctx.from);
    const list = mods.filter((m) => m.subject === subName).slice(0, 20);
    const kb = new InlineKeyboard();
    list.forEach((m) => {
      const mine = m.ownerTgId === String(ctx.from.id);
      const badge = m.vip ? (mine ? '👤 VIP' : '👑 VIP') : '🆓 FREE';
      kb.text(`${badge} · ${m.title} (${m.testCount})`, `mod:${m.id}`).row();
    });
    await ctx.answerCallbackQuery();
    await ctx.editMessageText(`📚 <b>${escapeHtml(subName)}</b>\nTestni tanlang:`, {
      parse_mode: 'HTML',
      reply_markup: kb,
    });
  });

  bot.callbackQuery(/^mod:(.+)$/, async (ctx) => {
    const mod = await getModule(ctx.match[1]);
    if (!mod) return ctx.answerCallbackQuery('Test topilmadi');
    const user = await getOrCreateTgUser(ctx.from);
    const hasAccess = !mod.vip || user.vip || isAdmin(ctx.from.id) || mod.ownerTgId === String(ctx.from.id);
    if (!hasAccess) {
      await ctx.answerCallbackQuery({
        show_alert: true,
        text: '🔒 Savol ko‘rinishi uchun siz VIP sotib olishingiz kk!',
      });
      return ctx.reply(
        `🔒 <b>${escapeHtml(mod.title)}</b> — VIP test.\nOchish uchun VIP sotib oling (${config.vipStars} ⭐ yoki Pay orqali):`,
        { parse_mode: 'HTML', reply_markup: vipMenuKeyboard(user) }
      );
    }

    await ctx.answerCallbackQuery();
    const items = shuffle(mod.questions || []).map((q) => ({
      q: q.q,
      correct: q.correct,
      opts: shuffle(q.options.map((t, i) => ({ t, i })).filter((o) => o.t)),
    }));
    if (!items.length) return ctx.reply('Bu testda savollar yo‘q.');
    const state = { mod, items, idx: 0, right: 0 };
    soloQuizzes.set(String(ctx.from.id), state);
    await sendSoloQuestion(ctx, state);
  });

  bot.callbackQuery(/^sq:ans:(\d+):(\d+)$/, async (ctx) => {
    const uid = String(ctx.from.id);
    const state = soloQuizzes.get(uid);
    const qIdx = Number(ctx.match[1]);
    const optPos = Number(ctx.match[2]);
    if (!state || state.idx !== qIdx) {
      return ctx.answerCallbackQuery('Bu savol allaqachon yakunlangan.');
    }
    const it = state.items[qIdx];
    const picked = it.opts[optPos];
    const isCorrect = picked?.i === it.correct;
    if (isCorrect) state.right += 1;

    const correctOpt = it.opts.find((o) => o.i === it.correct);
    await ctx.answerCallbackQuery(isCorrect ? '✅ To‘g‘ri!' : '❌ Xato!');
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
    await ctx.reply(
      isCorrect
        ? `✅ <b>To‘g‘ri javob!</b>`
        : `❌ <b>Noto‘g‘ri.</b> To‘g‘ri javob: <b>${escapeHtml(correctOpt?.t || '')}</b>`,
      { parse_mode: 'HTML' }
    );

    state.idx += 1;
    if (state.idx < state.items.length) {
      await sendSoloQuestion(ctx, state);
    } else {
      soloQuizzes.delete(uid);
      const pct = Math.round((state.right / state.items.length) * 100);
      await ctx.reply(
        `🏁 <b>Test yakunlandi!</b>\n\n` +
          `📚 ${escapeHtml(state.mod.title)}\n` +
          `✅ To‘g‘ri: <b>${state.right} / ${state.items.length}</b> (${pct}%)`,
        { parse_mode: 'HTML' }
      );
    }
  });

  // ⭐ VIP olish
  bot.hears('⭐ VIP olish', async (ctx) => {
    if (ctx.chat.type !== 'private') return;
    const user = await getOrCreateTgUser(ctx.from);
    await ctx.reply(
      `⭐ <b>VIP Bo‘limi</b>\n\n` +
        `🆔 Sizning ID: <code>${user.code}</code>\n` +
        `Holat: ${user.vip || isAdmin(ctx.from.id) ? '<b>★ VIP faol</b>' : 'Oddiy (FREE)'}\n\n` +
        `VIP imkoniyatlari:\n` +
        `• Barcha VIP testlarni saytda va botda yechish\n` +
        `• Guruhlardagi VIP quiz savollarini ko‘rish va qatnashish\n\n` +
        `Narxi: <b>${config.vipStars} ⭐ Telegram Yulduzcha</b> yoki <b>${config.vipPriceUzs} UZS</b> (Pay/Karta).`,
      { parse_mode: 'HTML', reply_markup: vipMenuKeyboard(user) }
    );
  });

  bot.callbackQuery('vip:stars', async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.replyWithInvoice(
      'TestMaker ★ VIP obuna',
      'Barcha VIP testlar va guruh VIP quizlariga to‘liq kirish.',
      `buy_vip:${ctx.from.id}`,
      'XTR',
      [{ label: '★ VIP (50 Yulduzcha)', amount: config.vipStars }]
    );
  });

  bot.callbackQuery('vip:card', async (ctx) => {
    await ctx.answerCallbackQuery();
    const user = await getOrCreateTgUser(ctx.from);
    sessions.set(String(ctx.from.id), { step: 'await_pay_receipt' });
    await ctx.reply(
      `💳 <b>Pay / Karta orqali to‘lov</b>\n\n` +
        `💵 Summa: <b>${config.vipPriceUzs} UZS</b>\n` +
        `💳 Karta: <code>${config.cardNumber}</code>\n` +
        `🆔 Sizning ID: <code>${user.code}</code>\n\n` +
        `To‘lovni amalga oshirgach, <b>chek rasmi, fayli yoki xabar</b>ni shu yerga yuboring — adminga darhol yetkaziladi!`,
      { parse_mode: 'HTML' }
    );
  });

  bot.callbackQuery('vip:link', async (ctx) => {
    await ctx.answerCallbackQuery();
    sessions.set(String(ctx.from.id), { step: 'await_link_code' });
    await ctx.reply('🔗 Saytdagi VIP oynasidan olgan <b>12 xonali ID</b> raqamingizni yuboring:', { parse_mode: 'HTML' });
  });

  // 📝 Test yaratish (50 ⭐)
  bot.hears('📝 Test yaratish (50 ⭐)', async (ctx) => {
    if (ctx.chat.type !== 'private') return;
    const user = await getOrCreateTgUser(ctx.from);
    if (isAdmin(ctx.from.id) || (user.uploadCredits || 0) > 0) {
      sessions.set(String(ctx.from.id), { step: 'await_test_file' });
      return ctx.reply(
        `📝 <b>Test yaratish</b>\n` +
          `Test faylini yuboring (<code>.pdf</code>, <code>.docx</code> yoki <code>.txt</code>).\n\n` +
          `<i>Eslatma: Yuklagan testingiz VIP rejimiga o‘tadi va o‘zingizga doim ko‘rinadi!</i>`,
        { parse_mode: 'HTML' }
      );
    }

    await ctx.replyWithInvoice(
      'Test fayli yuklash (50 ⭐)',
      "PDF/DOCX/TXT fayldan avtomatik test tuzish. Yuklagan testingiz VIP rejimiga o'tadi va sizga doim ko'rinadi.",
      `upload_test:${ctx.from.id}`,
      'XTR',
      [{ label: 'Test yuklash (50 Yulduzcha)', amount: config.uploadStars }]
    );
  });

  // Telegram Stars to'lov tekshiruvi
  bot.on('pre_checkout_query', async (ctx) => {
    await ctx.answerPreCheckoutQuery(true);
  });

  bot.on('message:successful_payment', async (ctx) => {
    const payload = ctx.message.successful_payment.invoice_payload || '';
    const tgId = String(ctx.from.id);
    await getOrCreateTgUser(ctx.from);

    if (payload.startsWith('buy_vip:')) {
      await setUserVipByTgId(tgId, true);
      await ctx.reply('🎉 To‘lov qabul qilindi! <b>★ VIP</b> darhol faollashtirildi.', { parse_mode: 'HTML' });
    } else if (payload.startsWith('upload_test:')) {
      await addUploadCredit(tgId, 1);
      sessions.set(tgId, { step: 'await_test_file' });
      await ctx.reply(
        '🎉 50 ⭐ to‘lov qabul qilindi!\nEndi test faylini yuboring (<code>.pdf</code>, <code>.docx</code> yoki <code>.txt</code>):',
        { parse_mode: 'HTML' }
      );
    }
  });

  // 👤 Mening testlarim
  bot.hears('👤 Mening testlarim', async (ctx) => {
    if (ctx.chat.type !== 'private') return;
    const mods = await listModules();
    const mine = mods.filter((m) => m.ownerTgId === String(ctx.from.id));
    if (!mine.length) {
      return ctx.reply("Siz hali test yuklamagansiz. «📝 Test yaratish (50 ⭐)» orqali fayl yuklang.");
    }
    const kb = new InlineKeyboard();
    mine.forEach((m) => {
      kb.text(`▶️ ${m.title} (${m.testCount})`, `mod:${m.id}`)
        .text('✏️', `my:edit:${m.id}`)
        .text('🗑', `my:del:${m.id}`)
        .row();
    });
    await ctx.reply(`👤 <b>Siz yuklagan testlar (${mine.length} ta):</b>\n(Barcha yuklangan testlar VIP rejimida saqlanadi va sizga ko'rinadi)`, {
      parse_mode: 'HTML',
      reply_markup: kb,
    });
  });

  bot.callbackQuery(/^my:(edit|del):(.+)$/, async (ctx) => {
    const [, act, id] = ctx.match;
    const mod = await getModule(id);
    if (!mod || (mod.ownerTgId !== String(ctx.from.id) && !isAdmin(ctx.from.id))) {
      return ctx.answerCallbackQuery({ show_alert: true, text: 'Ruxsat yo‘q' });
    }
    if (act === 'del') {
      await removeModule(id);
      await ctx.answerCallbackQuery("O'chirildi!");
      return ctx.editMessageText("🗑 Test o'chirildi.");
    }
    const items = mod.questions?.length ? mod.questions : [{ q: '', options: ['', '', '', ''], correct: 0 }];
    sessions.set(String(ctx.from.id), { step: 'pro_edit', editModuleId: id, items, idx: 0 });
    await ctx.answerCallbackQuery();
    const { text, kb } = renderProQuestion(items, 0, id);
    await ctx.reply(text, { parse_mode: 'HTML', reply_markup: kb });
  });

  // 🆘 Adminga murojaat
  bot.hears('🆘 Adminga murojaat', async (ctx) => {
    if (ctx.chat.type !== 'private') return;
    sessions.set(String(ctx.from.id), { step: 'await_report', moduleId: null, moduleTitle: '' });
    await ctx.reply('🆘 Xato, muammo yoki taklifingizni yozing (rasm yoki fayl ham yuborishingiz mumkin):');
  });

  bot.callbackQuery('report:start', async (ctx) => {
    await ctx.answerCallbackQuery();
    sessions.set(String(ctx.from.id), { step: 'await_report', moduleId: null, moduleTitle: '' });
    await ctx.reply('🆘 Xato haqida xabar yoki murojaatingizni yozing:');
  });

  bot.callbackQuery(/^report:mod:(.+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const mod = await getModule(ctx.match[1]);
    sessions.set(String(ctx.from.id), {
      step: 'await_report',
      moduleId: mod?.id || null,
      moduleTitle: mod?.title || '',
    });
    await ctx.reply(`🆘 <b>${escapeHtml(mod?.title || 'Test')}</b> bo'yicha xato xabarini yozing:`, { parse_mode: 'HTML' });
  });

  // Upload workflow callbacks (up:*, pro:*)
  bot.callbackQuery(/^up:(save|save_pro|settings|raw|cancel)$/, async (ctx) => {
    const uid = String(ctx.from.id);
    const s = sessions.get(uid);
    if (!s) return ctx.answerCallbackQuery('Sessiya topilmadi');

    if (ctx.match[1] === 'cancel') {
      sessions.delete(uid);
      await ctx.answerCallbackQuery('Bekor qilindi');
      return ctx.editMessageText('❌ Test yaratish bekor qilindi.');
    }

    if (ctx.match[1] === 'raw') {
      await ctx.answerCallbackQuery();
      return ctx.reply(`<pre>${escapeHtml((s.rawText || '').slice(0, 3500))}</pre>`, { parse_mode: 'HTML' });
    }

    if (ctx.match[1] === 'settings') {
      await ctx.answerCallbackQuery();
      const kb = new InlineKeyboard();
      SETTINGS.forEach((st, i) => {
        const active = s.on.includes(st.id);
        kb.text(`${active ? '✅' : '➕'} ${st.label.slice(0, 34)}`, `upset:${st.id}`).row();
      });
      kb.text('🔄 Qayta skanerlash', 'upset:apply');
      return ctx.reply("⚙️ <b>Qo'lda sozlash (22 qoida)</b>\nKerakli qoidalarni yoqing/o'chiring:", {
        parse_mode: 'HTML',
        reply_markup: kb,
      });
    }

    // Save (either from scan or Pro-Editor)
    const questions = ctx.match[1] === 'save_pro' ? (s.items || []).filter(isValid) : (s.res?.questions || []).filter(isValid);
    if (!questions.length) {
      return ctx.answerCallbackQuery({ show_alert: true, text: 'Saqlash uchun kamida 1 ta to‘liq test kerak!' });
    }
    const user = await getOrCreateTgUser(ctx.from);
    if (!isAdmin(uid)) {
      await consumeUploadCredit(uid);
    }
    const modId = await saveModule({
      subject: s.subject,
      title: s.title,
      questions,
      vip: true,
      ownerTgId: uid,
      ownerName: user.nick,
      fileName: s.fileName,
      rawText: s.rawText || '',
    });
    sessions.delete(uid);
    await ctx.answerCallbackQuery('Saqlandi!');
    await ctx.reply(
      `✅ <b>Test saqlandi!</b>\n\n` +
        `📚 Fan: ${escapeHtml(s.subject)}\n` +
        `📝 Nomi: ${escapeHtml(s.title)}\n` +
        `❓ Savollar: <b>${questions.length} ta</b>\n` +
        `👑 Rejim: <b>VIP</b> (sizga doim ko'rinadi!)\n\n` +
        `Endi «👤 Mening testlarim» yoki guruhda /quiz orqali ishlatishingiz mumkin.`,
      { parse_mode: 'HTML' }
    );
  });

  bot.callbackQuery(/^upset:(.+)$/, async (ctx) => {
    const uid = String(ctx.from.id);
    const s = sessions.get(uid);
    if (!s) return ctx.answerCallbackQuery('Sessiya topilmadi');
    const rule = ctx.match[1];
    if (rule === 'apply') {
      s.res = { ...parse(s.rawText, s.on), on: s.on };
      await ctx.answerCallbackQuery('Qo‘llandi!');
      return ctx.reply(
        `📊 <b>Qayta skanerlash natijasi:</b> ${s.res.percent}% (${s.res.ok}/${s.res.total} ta tayyor)`,
        { parse_mode: 'HTML', reply_markup: scanResultKeyboard(s.res.ok, uid) }
      );
    }
    if (s.on.includes(rule)) s.on = s.on.filter((x) => x !== rule);
    else s.on.push(rule);
    await ctx.answerCallbackQuery('Yangilandi');
    const kb = new InlineKeyboard();
    SETTINGS.forEach((st) => {
      const active = s.on.includes(st.id);
      kb.text(`${active ? '✅' : '➕'} ${st.label.slice(0, 34)}`, `upset:${st.id}`).row();
    });
    kb.text('🔄 Qayta skanerlash', 'upset:apply');
    await ctx.editMessageReplyMarkup({ reply_markup: kb }).catch(() => {});
  });

  // Pro-tahrirlash callbacks
  bot.callbackQuery(/^up:pro:(\d+)$/, async (ctx) => {
    const uid = String(ctx.from.id);
    const s = sessions.get(uid);
    if (!s) return ctx.answerCallbackQuery('Sessiya topilmadi');
    s.items = s.res?.questions?.length ? s.res.questions.map((x) => ({ ...x, options: [...x.options] })) : [{ q: '', options: ['', '', '', ''], correct: 0 }];
    s.idx = Number(ctx.match[1]);
    await ctx.answerCallbackQuery();
    const { text, kb } = renderProQuestion(s.items, s.idx, null);
    await ctx.reply(text, { parse_mode: 'HTML', reply_markup: kb });
  });

  bot.callbackQuery(/^pro:(go|edq|add|del|save_edit):?(\d*)$/, async (ctx) => {
    const uid = String(ctx.from.id);
    const s = sessions.get(uid);
    if (!s?.items) return ctx.answerCallbackQuery('Sessiya topilmadi');
    const [, act, idxStr] = ctx.match;

    if (act === 'go') {
      s.idx = Number(idxStr);
      await ctx.answerCallbackQuery();
      const { text, kb } = renderProQuestion(s.items, s.idx, s.editModuleId);
      return ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup: kb });
    }
    if (act === 'add') {
      s.items.push({ q: '', options: ['', '', '', ''], correct: 0 });
      s.idx = s.items.length - 1;
      await ctx.answerCallbackQuery('Yangi savol qo‘shildi');
      const { text, kb } = renderProQuestion(s.items, s.idx, s.editModuleId);
      return ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup: kb });
    }
    if (act === 'del') {
      const idx = Number(idxStr);
      s.items.splice(idx, 1);
      if (!s.items.length) s.items.push({ q: '', options: ['', '', '', ''], correct: 0 });
      s.idx = Math.max(0, Math.min(idx, s.items.length - 1));
      await ctx.answerCallbackQuery("O'chirildi");
      const { text, kb } = renderProQuestion(s.items, s.idx, s.editModuleId);
      return ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup: kb });
    }
    if (act === 'edq') {
      s.awaitInput = { type: 'q', idx: Number(idxStr) };
      await ctx.answerCallbackQuery();
      return ctx.reply(`📝 ${Number(idxStr) + 1}-savolning yangi matnini yuboring:`);
    }
    if (act === 'save_edit') {
      const good = s.items.filter(isValid);
      if (!good.length) return ctx.answerCallbackQuery({ show_alert: true, text: 'Kamida 1 ta to‘liq savol kerak!' });
      await updateModuleQuestions(s.editModuleId, good);
      sessions.delete(uid);
      await ctx.answerCallbackQuery('Saqlandi!');
      return ctx.editMessageText(`✅ Tahrirlar saqlandi (${good.length} ta savol).`);
    }
  });

  bot.callbackQuery(/^pro:(edo|cor):(\d+):(\d+)$/, async (ctx) => {
    const uid = String(ctx.from.id);
    const s = sessions.get(uid);
    if (!s?.items) return ctx.answerCallbackQuery('Sessiya topilmadi');
    const [, act, idxStr, optStr] = ctx.match;
    const idx = Number(idxStr);
    const opt = Number(optStr);

    if (act === 'cor') {
      s.items[idx].correct = opt;
      await ctx.answerCallbackQuery(`To'g'ri javob: ${'ABCD'[opt]}`);
      const { text, kb } = renderProQuestion(s.items, idx, s.editModuleId);
      return ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup: kb });
    }
    if (act === 'edo') {
      s.awaitInput = { type: 'opt', idx, opt };
      await ctx.answerCallbackQuery();
      return ctx.reply(`📝 ${idx + 1}-savolning <b>${'ABCD'[opt]}</b> varianti uchun yangi matn yuboring:`, { parse_mode: 'HTML' });
    }
  });

  // Fayl yoki matn qabul qilish (Private chat)
  bot.on('message', async (ctx, next) => {
    if (ctx.chat.type !== 'private') return next();
    const uid = String(ctx.from.id);

    // Admin javob yozayotgan bo'lsa
    const admSess = adminSessions.get(uid);
    if (admSess?.action === 'reply_user' && ctx.message.text) {
      adminSessions.delete(uid);
      await ctx.api
        .sendMessage(admSess.targetTgId, `📩 <b>Admin javobi:</b>\n\n${escapeHtml(ctx.message.text)}`, { parse_mode: 'HTML' })
        .catch(() => {});
      await resolveErrorReport(admSess.reportId).catch(() => {});
      return ctx.reply('✅ Javob foydalanuvchiga yuborildi.');
    }

    const s = sessions.get(uid);
    if (!s) return next();

    // 1. Pro-editor text input
    if (s.awaitInput && ctx.message.text) {
      const { type, idx, opt } = s.awaitInput;
      s.awaitInput = null;
      if (type === 'q') s.items[idx].q = ctx.message.text.trim();
      if (type === 'opt') s.items[idx].options[opt] = ctx.message.text.trim();
      const { text, kb } = renderProQuestion(s.items, idx, s.editModuleId);
      return ctx.reply(text, { parse_mode: 'HTML', reply_markup: kb });
    }

    // 2. Link website 12-digit ID
    if (s.step === 'await_link_code' && ctx.message.text) {
      sessions.delete(uid);
      const res = await linkWebsiteCode(ctx.from, ctx.message.text);
      if (!res.ok) return ctx.reply(`❌ ${res.error}`);
      return ctx.reply(
        `✅ Sayt ID ulandi! Holat: ${res.user.vip ? '<b>★ VIP faol</b>' : 'Oddiy'}`,
        { parse_mode: 'HTML' }
      );
    }

    // 3. Pay / Karta chek yuborish
    if (s.step === 'await_pay_receipt') {
      sessions.delete(uid);
      const user = await getOrCreateTgUser(ctx.from);
      const note = ctx.message.caption || ctx.message.text || 'Chek fayli/rasmi ilova qilindi';
      const reqId = await createPaymentRequest({
        uid: user.id,
        code: user.code,
        nick: user.nick,
        tgId: uid,
        amount: `${config.vipPriceUzs} UZS`,
        note,
      });
      const kb = new InlineKeyboard()
        .text('✅ VIP berish', `adm:pay:ok:${reqId}:${uid}`)
        .text('❌ Rad etish', `adm:pay:no:${reqId}:${uid}`);
      const media = ctx.message.photo
        ? { type: 'photo', fileId: ctx.message.photo.at(-1).file_id }
        : ctx.message.document
          ? { type: 'document', fileId: ctx.message.document.file_id }
          : null;
      await notifyAdmins(
        ctx.api,
        `💳 <b>Yangi Pay/Karta to'lov cheki</b>\n` +
          `👤 ${escapeHtml(user.nick)} (@${escapeHtml(ctx.from.username || '—')})\n` +
          `🆔 ID: <code>${user.code}</code>\n` +
          `📝 Xabar: ${escapeHtml(note)}`,
        kb,
        media
      );
      return ctx.reply('✅ Chek va xabaringiz adminga yuborildi! Tasdiqlangach VIP avtomatik yoqiladi.');
    }

    // 4. Adminga murojaat / Xato xabar
    if (s.step === 'await_report') {
      sessions.delete(uid);
      const user = await getOrCreateTgUser(ctx.from);
      const msgText = ctx.message.caption || ctx.message.text || 'Media ilova qilindi';
      const repId = await createErrorReport({
        uid: user.id,
        code: user.code,
        nick: user.nick,
        tgId: uid,
        moduleId: s.moduleId,
        moduleTitle: s.moduleTitle,
        message: msgText,
      });
      const kb = new InlineKeyboard()
        .text('💬 Javob yozish', `adm:rep:reply:${repId}:${uid}`)
        .text('✅ Yopish', `adm:rep:close:${repId}`);
      const media = ctx.message.photo
        ? { type: 'photo', fileId: ctx.message.photo.at(-1).file_id }
        : ctx.message.document
          ? { type: 'document', fileId: ctx.message.document.file_id }
          : null;
      await notifyAdmins(
        ctx.api,
        `🆘 <b>Yangi murojaat</b>\n` +
          `👤 ${escapeHtml(user.nick)} (@${escapeHtml(ctx.from.username || '—')})\n` +
          `${s.moduleTitle ? `📚 Test: ${escapeHtml(s.moduleTitle)}\n` : ''}` +
          `💬 ${escapeHtml(msgText)}`,
        kb,
        media
      );
      return ctx.reply('✅ Murojaatingiz adminga yuborildi! Tez orada javob beriladi.');
    }

    // 5. Test fayl yuklash
    if (s.step === 'await_test_file') {
      const doc = ctx.message.document;
      if (!doc) return ctx.reply('Iltimos, .pdf, .docx yoki .txt fayl yuboring.');
      try {
        const file = await ctx.getFile();
        const url = `https://api.telegram.org/file/bot${config.botToken}/${file.file_path}`;
        const resp = await fetch(url);
        const buf = Buffer.from(await resp.arrayBuffer());
        const rawText = await extractTextFromBuffer(buf, doc.file_name || '');
        if (!rawText.trim()) return ctx.reply('❌ Fayldan matn o‘qib bo‘lmadi (skanerlangan rasm PDF bo‘lishi mumkin).');
        s.step = 'await_subject';
        s.rawText = rawText;
        s.fileName = doc.file_name || 'test.txt';
        return ctx.reply('📚 Endi <b>Fan nomi</b>ni kiriting (masalan: <i>Matematika</i>):', { parse_mode: 'HTML' });
      } catch (e) {
        return ctx.reply(`❌ Faylni o'qishda xato: ${e.message}`);
      }
    }

    if (s.step === 'await_subject' && ctx.message.text) {
      s.subject = ctx.message.text.trim();
      s.step = 'await_title';
      return ctx.reply('📝 Endi <b>Test nomi</b>ni kiriting (masalan: <i>Oraliq-1</i>):', { parse_mode: 'HTML' });
    }

    if (s.step === 'await_title' && ctx.message.text) {
      s.title = ctx.message.text.trim();
      s.step = 'scanned';
      const r = autoScan(s.rawText);
      s.res = r;
      s.on = [...(r?.on || [])];
      const preview = (r?.questions || [])
        .slice(0, 2)
        .map((q, i) => `<b>${i + 1}. ${escapeHtml(q.q)}</b>\n` + q.options.map((o, j) => o ? `${j === q.correct ? '✅' : '▫️'} ${'ABCD'[j]}) ${escapeHtml(o)}` : '').filter(Boolean).join('\n'))
        .join('\n\n');
      return ctx.reply(
        `📊 <b>Avto-skaner natijasi</b>\n` +
          `📚 ${escapeHtml(s.subject)} · ${escapeHtml(s.title)}\n` +
          `✅ Tayyor: <b>${r?.ok || 0}</b> ta (Jami: ${r?.total || 0}, ${r?.percent || 0}%)\n\n` +
          `${preview ? `${preview}\n\n` : ''}` +
          `Saqlashdan oldin xohlasangiz Qo'lda sozlash yoki Pro-tahrirlashdan foydalaning:`,
        { parse_mode: 'HTML', reply_markup: scanResultKeyboard(r?.ok || 0, uid) }
      );
    }

    return next();
  });
}
