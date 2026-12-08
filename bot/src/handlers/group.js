import { InlineKeyboard } from 'grammy';
import { config, isAdmin } from '../config.js';
import {
  getGroupSettings,
  updateGroupSettings,
  incrementGroupFreeUsed,
  getOrCreateTgUser,
  listModules,
  getModule,
} from '../firebase.js';

// Aktiv guruh o'yinlari: chatId -> session
export const activeGroupQuizzes = new Map();

const shuffle = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

async function isGroupAdmin(ctx) {
  if (isAdmin(ctx.from?.id)) return true;
  if (!ctx.chat || ctx.chat.type === 'private') return false;
  try {
    const m = await ctx.getChatMember(ctx.from.id);
    return ['creator', 'administrator'].includes(m.status);
  } catch {
    return false;
  }
}

function formatLeaderboard(scoresMap, totalRounds) {
  const rows = [...scoresMap.values()]
    .sort((a, b) => b.score - a.score || b.correct - a.correct || a.lastAnsAt - b.lastAnsAt)
    .slice(0, 10);

  if (!rows.length) {
    return "🏁 <b>Quiz yakunlandi!</b>\n\nHech kim javob bermadi.";
  }

  const medals = ['🥇', '🥈', '🥉'];
  const lines = rows.map((r, idx) => {
    const rank = medals[idx] || `${idx + 1}.`;
    return `${rank} <b>${escapeHtml(r.name)}</b> — <b>${r.score}</b> ball (${r.correct}/${totalRounds})`;
  });

  return `🏆 <b>ENG YAXSHI TOP 10 ISHTIROKCHI</b>\n\n${lines.join('\n')}`;
}

export function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildSettingsKb(settings) {
  const times = [20, 25, 30, 40, 45, 50, 60];
  const limits = [1, 3, 5, 10, 0];
  const counts = [5, 10, 15, 20, 0];
  const kb = new InlineKeyboard();
  times.forEach((t, i) => {
    kb.text(`${settings.timerSec === t ? '✅ ' : ''}${t}s`, `gset:time:${t}`);
    if (i === 3) kb.row();
  });
  kb.row();
  limits.forEach((l) => {
    const label = l === 0 ? 'Cheksiz' : `${l} ta`;
    kb.text(`${settings.freeQuizLimit === l ? '✅ ' : ''}${label}`, `gset:free:${l}`);
  });
  kb.row();
  counts.forEach((c) => {
    const label = c === 0 ? 'Max' : `${c} savol`;
    kb.text(`${settings.questionCount === c ? '✅ ' : ''}${label}`, `gset:cnt:${c}`);
  });
  kb.row().text('🚀 Test tanlash', 'gset:pick');
  return kb;
}

async function sendRound(api, chatId) {
  const quiz = activeGroupQuizzes.get(chatId);
  if (!quiz || quiz.stopped) return;

  if (quiz.round >= quiz.questions.length) {
    activeGroupQuizzes.delete(chatId);
    const board = formatLeaderboard(quiz.scores, quiz.questions.length);
    await api.sendMessage(chatId, `${board}\n\n📌 Mavzu: <b>${escapeHtml(quiz.title)}</b>`, {
      parse_mode: 'HTML',
    });
    return;
  }

  const q = quiz.questions[quiz.round];
  const perm = shuffle([0, 1, 2, 3].filter((i) => q.options[i]?.trim()));
  const correctPos = perm.indexOf(q.correct);
  quiz.currentPerm = perm;
  quiz.currentCorrectPos = correctPos;
  quiz.roundAnswers = new Map();
  quiz.roundStartedAt = Date.now();

  const roundNum = quiz.round + 1;
  const total = quiz.questions.length;

  let text;
  let kb;

  if (quiz.isVip) {
    text =
      `👑 <b>VIP QUIZ</b> · Savol <b>${roundNum}/${total}</b> · ⏱ <b>${quiz.timerSec}s</b>\n` +
      `📚 ${escapeHtml(quiz.subject)} — ${escapeHtml(quiz.title)}\n\n` +
      `🔒 <i>Bu savol faqat VIP foydalanuvchilar uchun.</i>`;
    kb = new InlineKeyboard()
      .text("👁 Savolni ko'rish & Javob berish (VIP)", `gq:vipview:${chatId}:${quiz.round}`)
      .row()
      .url('⭐ VIP sotib olish (50 ⭐)', `https://t.me/${quiz.botUsername}?start=vip`);
  } else {
    const optsText = perm.map((origIdx, k) => `<b>${'ABCD'[k]})</b> ${escapeHtml(q.options[origIdx])}`).join('\n');
    text =
      `⏱ <b>${quiz.timerSec}s</b> · Savol <b>${roundNum}/${total}</b>\n` +
      `📚 <i>${escapeHtml(quiz.subject)} — ${escapeHtml(quiz.title)}</i>\n\n` +
      `<b>${roundNum}. ${escapeHtml(q.q)}</b>\n\n${optsText}`;
    kb = new InlineKeyboard();
    perm.forEach((_, k) => {
      kb.text('ABCD'[k], `gq:ans:${chatId}:${quiz.round}:${k}`);
    });
  }

  const msg = await api.sendMessage(chatId, text, { parse_mode: 'HTML', reply_markup: kb });
  quiz.lastMsgId = msg.message_id;

  quiz.timer = setTimeout(async () => {
    const cur = activeGroupQuizzes.get(chatId);
    if (!cur || cur.stopped || cur.round !== roundNum - 1) return;

    const correctLetter = 'ABCD'[cur.currentCorrectPos];
    const correctText = q.options[cur.currentPerm[cur.currentCorrectPos]];
    const winners = [];
    for (const [uid, ans] of cur.roundAnswers.entries()) {
      if (ans.pos === cur.currentCorrectPos) {
        const entry = cur.scores.get(uid);
        if (entry) winners.push(entry.name);
      }
    }

    const summary = cur.isVip
      ? `⏰ Vaqt tugadi! (Savol ${roundNum}/${total})\n✅ To'g'ri javoblar soni: <b>${winners.length}</b> kishi`
      : `⏰ Vaqt tugadi!\n✅ To'g'ri javob: <b>${correctLetter}) ${escapeHtml(correctText)}</b>\n👥 To'g'ri topganlar (${winners.length}): ${winners.slice(0, 5).map(escapeHtml).join(', ') || '—'}`;

    await api.editMessageReplyMarkup(chatId, cur.lastMsgId, { reply_markup: undefined }).catch(() => {});
    await api.sendMessage(chatId, summary, { parse_mode: 'HTML' }).catch(() => {});

    cur.round += 1;
    setTimeout(() => sendRound(api, chatId), 2000);
  }, quiz.timerSec * 1000);
}

export async function sendVipQuestionToUser(api, userId, chatId, quiz) {
  const q = quiz.questions[quiz.round];
  if (!q) return false;
  const roundNum = quiz.round + 1;
  const total = quiz.questions.length;
  const left = Math.max(1, Math.ceil((quiz.roundStartedAt + quiz.timerSec * 1000 - Date.now()) / 1000));
  const optsText = quiz.currentPerm
    .map((origIdx, k) => `<b>${'ABCD'[k]})</b> ${escapeHtml(q.options[origIdx])}`)
    .join('\n');

  const kb = new InlineKeyboard();
  quiz.currentPerm.forEach((_, k) => {
    kb.text('ABCD'[k], `gqa:${chatId}:${quiz.round}:${k}`);
  });

  await api.sendMessage(
    userId,
    `👑 <b>VIP Guruh Quizi</b> · Savol <b>${roundNum}/${total}</b> (⏱ ~${left}s)\n\n` +
      `<b>${roundNum}. ${escapeHtml(q.q)}</b>\n\n${optsText}`,
    { parse_mode: 'HTML', reply_markup: kb }
  );
  return true;
}

export function registerGroupHandlers(bot) {
  // Guruhga qo'shilganda salomlashish
  bot.on('my_chat_member', async (ctx) => {
    const chat = ctx.chat;
    if (chat.type === 'private') return;
    const status = ctx.myChatMember.new_chat_member.status;
    if (['member', 'administrator'].includes(status)) {
      await ctx.reply(
        `👋 <b>TestMaker Jamoaviy Quiz Boti</b> guruhga qo'shildi!\n\n` +
          `📌 Buyruqlar:\n` +
          `• /quiz — Jamoaviy vaqtli testni boshlash\n` +
          `• /settings — Vaqt (20s–60s) va bepul quizlar limitini sozlash\n` +
          `• /settime 30 — Savol vaqtini belgilash (min 20s, max 60s)\n` +
          `• /setfreelimit 3 — Guruhda bepul quizlar sonini belgilash\n` +
          `• /stopquiz — Joriy testni to'xtatish\n\n` +
          `🏆 Har bir quiz oxirida <b>TOP 10</b> jadvali chiqariladi!`,
        { parse_mode: 'HTML' }
      ).catch(() => {});
    }
  });

  // /settime 20..60
  bot.command('settime', async (ctx) => {
    if (ctx.chat.type === 'private') return ctx.reply('Bu buyruq guruhlarda ishlaydi.');
    if (!(await isGroupAdmin(ctx))) return ctx.reply('❌ Faqat guruh adminlari sozlay oladi.');
    const sec = Number((ctx.match || '').trim());
    if (!Number.isInteger(sec) || sec < config.minQuizSec || sec > config.maxQuizSec) {
      return ctx.reply(`⏱ Vaqt ${config.minQuizSec} dan ${config.maxQuizSec} soniyagacha bo'lishi kerak. Masalan: /settime 30`);
    }
    await updateGroupSettings(ctx.chat.id, { timerSec: sec });
    await ctx.reply(`✅ Guruh quiz vaqti <b>${sec} soniya</b> qilib belgilandi.`, { parse_mode: 'HTML' });
  });

  // /setfreelimit N
  bot.command('setfreelimit', async (ctx) => {
    if (ctx.chat.type === 'private') return ctx.reply('Bu buyruq guruhlarda ishlaydi.');
    if (!(await isGroupAdmin(ctx))) return ctx.reply('❌ Faqat guruh adminlari sozlay oladi.');
    const lim = Number((ctx.match || '').trim());
    if (!Number.isInteger(lim) || lim < 0 || lim > 1000) {
      return ctx.reply('🆓 Bepul quizlar sonini kiriting (0 = cheksiz). Masalan: /setfreelimit 5');
    }
    await updateGroupSettings(ctx.chat.id, { freeQuizLimit: lim });
    await ctx.reply(
      `✅ Guruhda bepul quizlar limiti: <b>${lim === 0 ? 'Cheksiz' : `${lim} ta`}</b>.`,
      { parse_mode: 'HTML' }
    );
  });

  // /settings
  bot.command('settings', async (ctx) => {
    if (ctx.chat.type === 'private') return ctx.reply('Bu buyruq guruhlarda ishlaydi.');
    const settings = await getGroupSettings(ctx.chat.id);
    await ctx.reply(
      `⚙️ <b>Guruh Quiz Sozlamalari</b>\n\n` +
        `⏱ Savol vaqti: <b>${settings.timerSec}s</b> (min 20s – max 60s)\n` +
        `🆓 Bepul quizlar: <b>${settings.freeQuizzesUsed} / ${settings.freeQuizLimit === 0 ? '∞' : settings.freeQuizLimit}</b>\n` +
        `❓ Savollar soni: <b>${settings.questionCount === 0 ? 'Max' : settings.questionCount}</b>`,
      { parse_mode: 'HTML', reply_markup: buildSettingsKb(settings) }
    );
  });

  // /stopquiz
  bot.command('stopquiz', async (ctx) => {
    if (ctx.chat.type === 'private') return;
    if (!(await isGroupAdmin(ctx))) return ctx.reply('❌ Faqat guruh adminlari to‘xtata oladi.');
    const quiz = activeGroupQuizzes.get(String(ctx.chat.id));
    if (!quiz) return ctx.reply('Hozirda aktiv quiz yo‘q.');
    quiz.stopped = true;
    clearTimeout(quiz.timer);
    activeGroupQuizzes.delete(String(ctx.chat.id));
    const board = formatLeaderboard(quiz.scores, quiz.round);
    await ctx.reply(`🛑 Quiz to'xtatildi.\n\n${board}`, { parse_mode: 'HTML' });
  });

  // /quiz — Test tanlash
  bot.command('quiz', async (ctx) => {
    if (ctx.chat.type === 'private') return;
    const chatId = String(ctx.chat.id);
    if (activeGroupQuizzes.has(chatId)) {
      return ctx.reply('⚠️ Guruhda allaqachon quiz ketmoqda! Tugashini kuting yoki /stopquiz bosing.');
    }
    const mods = await listModules();
    if (!mods.length) return ctx.reply('Hozircha testlar mavjud emas.');

    const subjects = [...new Set(mods.map((m) => m.subject))].slice(0, 12);
    const kb = new InlineKeyboard();
    subjects.forEach((s, i) => {
      kb.text(`📚 ${s}`, `gpick:sub:${i}`);
      if (i % 2 === 1) kb.row();
    });
    const settings = await getGroupSettings(chatId);
    await ctx.reply(
      `🎯 <b>Jamoaviy Quiz boshlash</b>\n` +
        `⏱ Vaqt: <b>${settings.timerSec}s</b> · 🆓 Free: <b>${settings.freeQuizzesUsed}/${settings.freeQuizLimit === 0 ? '∞' : settings.freeQuizLimit}</b>\n\n` +
        `Fanni tanlang:`,
      { parse_mode: 'HTML', reply_markup: kb }
    );
  });

  // Callback: gset:*
  bot.callbackQuery(/^gset:(time|free|cnt|pick):?(.*)$/, async (ctx) => {
    if (!(await isGroupAdmin(ctx))) {
      return ctx.answerCallbackQuery({ show_alert: true, text: 'Faqat guruh adminlari sozlay oladi.' });
    }
    const [, action, val] = ctx.match;
    const chatId = ctx.chat.id;
    if (action === 'pick') {
      await ctx.answerCallbackQuery();
      const mods = await listModules();
      const subjects = [...new Set(mods.map((m) => m.subject))].slice(0, 12);
      const kb = new InlineKeyboard();
      subjects.forEach((s, i) => {
        kb.text(`📚 ${s}`, `gpick:sub:${i}`);
        if (i % 2 === 1) kb.row();
      });
      return ctx.editMessageText('🎯 Fanni tanlang:', { reply_markup: kb });
    }
    const num = Number(val);
    const patch =
      action === 'time'
        ? { timerSec: Math.min(60, Math.max(20, num)) }
        : action === 'free'
          ? { freeQuizLimit: num }
          : { questionCount: num };
    const settings = await updateGroupSettings(chatId, patch);
    await ctx.answerCallbackQuery('Saqlandi!');
    await ctx.editMessageText(
      `⚙️ <b>Guruh Quiz Sozlamalari</b>\n\n` +
        `⏱ Savol vaqti: <b>${settings.timerSec}s</b> (min 20s – max 60s)\n` +
        `🆓 Bepul quizlar: <b>${settings.freeQuizzesUsed} / ${settings.freeQuizLimit === 0 ? '∞' : settings.freeQuizLimit}</b>\n` +
        `❓ Savollar soni: <b>${settings.questionCount === 0 ? 'Max' : settings.questionCount}</b>`,
      { parse_mode: 'HTML', reply_markup: buildSettingsKb(settings) }
    );
  });

  // Callback: gpick:sub:<idx> | gpick:mod:<id>
  bot.callbackQuery(/^gpick:(sub|mod):(.+)$/, async (ctx) => {
    const [, kind, val] = ctx.match;
    const mods = await listModules();
    if (kind === 'sub') {
      const subjects = [...new Set(mods.map((m) => m.subject))].slice(0, 12);
      const subName = subjects[Number(val)];
      if (!subName) return ctx.answerCallbackQuery('Fan topilmadi');
      const list = mods.filter((m) => m.subject === subName).slice(0, 12);
      const kb = new InlineKeyboard();
      list.forEach((m) => {
        kb.text(`${m.vip ? '👑 VIP' : '🆓 FREE'} · ${m.title} (${m.testCount})`, `gpick:mod:${m.id}`).row();
      });
      await ctx.answerCallbackQuery();
      return ctx.editMessageText(`📚 <b>${escapeHtml(subName)}</b> — testni tanlang:`, {
        parse_mode: 'HTML',
        reply_markup: kb,
      });
    }

    // Start selected module in group
    const chatId = String(ctx.chat.id);
    if (activeGroupQuizzes.has(chatId)) {
      return ctx.answerCallbackQuery({ show_alert: true, text: 'Guruhda allaqachon quiz ketmoqda!' });
    }
    const mod = await getModule(val);
    if (!mod || !mod.questions?.length) {
      return ctx.answerCallbackQuery({ show_alert: true, text: 'Test topilmadi yoki savollar bo‘sh.' });
    }

    const user = await getOrCreateTgUser(ctx.from);
    const hasVip = Boolean(user.vip || isAdmin(ctx.from.id) || mod.ownerTgId === String(ctx.from.id));
    const settings = await getGroupSettings(chatId);

    if (mod.vip) {
      if (!hasVip) {
        return ctx.answerCallbackQuery({
          show_alert: true,
          text: '🔒 Savol ko‘rinishi uchun siz VIP sotib olishingiz kk! (50 ⭐ yoki Pay orqali)',
        });
      }
    } else {
      if (settings.freeQuizLimit > 0 && settings.freeQuizzesUsed >= settings.freeQuizLimit && !hasVip) {
        return ctx.answerCallbackQuery({
          show_alert: true,
          text: `⚠️ Bepul quizlar limiti tugagan (${settings.freeQuizzesUsed}/${settings.freeQuizLimit}). VIP oling yoki admin /setfreelimit oshirsin.`,
        });
      }
      await incrementGroupFreeUsed(chatId);
    }

    await ctx.answerCallbackQuery('Quiz boshlanmoqda!');
    const count = settings.questionCount > 0 ? Math.min(settings.questionCount, mod.questions.length) : mod.questions.length;
    const questions = shuffle(mod.questions).slice(0, count);

    activeGroupQuizzes.set(chatId, {
      chatId,
      moduleId: mod.id,
      subject: mod.subject,
      title: mod.title,
      isVip: Boolean(mod.vip),
      timerSec: settings.timerSec,
      questions,
      round: 0,
      scores: new Map(),
      roundAnswers: new Map(),
      stopped: false,
      botUsername: ctx.me.username,
    });

    await ctx.editMessageText(
      `🚀 <b>${escapeHtml(mod.title)}</b> boshlanmoqda!\n` +
        `${mod.vip ? '👑 Rejim: VIP (faqat VIP foydalanuvchilarga ko‘rinadi)' : '🆓 Rejim: FREE'}\n` +
        `❓ Savollar: <b>${questions.length} ta</b> · ⏱ Vaqt: <b>${settings.timerSec}s</b>`,
      { parse_mode: 'HTML' }
    );

    setTimeout(() => sendRound(ctx.api, chatId), 1200);
  });

  // Callback: gq:ans:<chatId>:<round>:<pos> (FREE guruh javobi)
  bot.callbackQuery(/^gq:ans:(-?\d+):(\d+):(\d+)$/, async (ctx) => {
    const [, chatId, rStr, pStr] = ctx.match;
    const quiz = activeGroupQuizzes.get(chatId);
    const round = Number(rStr);
    const pos = Number(pStr);
    if (!quiz || quiz.round !== round) {
      return ctx.answerCallbackQuery({ show_alert: false, text: '⏰ Bu savol vaqti tugagan.' });
    }
    const uid = String(ctx.from.id);
    if (quiz.roundAnswers.has(uid)) {
      return ctx.answerCallbackQuery({ show_alert: false, text: 'Siz bu savolga javob bergansiz!' });
    }

    const elapsed = (Date.now() - quiz.roundStartedAt) / 1000;
    const speedBonus = Math.max(0, Math.round(((quiz.timerSec - elapsed) / quiz.timerSec) * 50));
    const isCorrect = pos === quiz.currentCorrectPos;
    quiz.roundAnswers.set(uid, { pos, at: Date.now() });

    const name = [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ').trim() || ctx.from.username || 'User';
    const prev = quiz.scores.get(uid) || { name, score: 0, correct: 0, lastAnsAt: Date.now() };
    prev.name = name;
    prev.lastAnsAt = Date.now();
    if (isCorrect) {
      prev.correct += 1;
      prev.score += 100 + speedBonus;
    }
    quiz.scores.set(uid, prev);

    await ctx.answerCallbackQuery({
      show_alert: false,
      text: `✅ Javobingiz qabul qilindi: ${'ABCD'[pos]}`,
    });
  });

  // Callback: gq:vipview:<chatId>:<round> (VIP savolni ko'rish)
  bot.callbackQuery(/^gq:vipview:(-?\d+):(\d+)$/, async (ctx) => {
    const [, chatId, rStr] = ctx.match;
    const quiz = activeGroupQuizzes.get(chatId);
    const round = Number(rStr);
    if (!quiz || quiz.round !== round) {
      return ctx.answerCallbackQuery({ show_alert: true, text: '⏰ Bu savol vaqti tugagan.' });
    }
    const user = await getOrCreateTgUser(ctx.from);
    const hasVip = Boolean(user.vip || isAdmin(ctx.from.id));
    if (!hasVip) {
      return ctx.answerCallbackQuery({
        show_alert: true,
        text: '🔒 Savol ko‘rinishi uchun siz VIP sotib olishingiz kk! (50 ⭐ yoki Pay orqali)',
      });
    }

    try {
      await sendVipQuestionToUser(ctx.api, ctx.from.id, chatId, quiz);
      await ctx.answerCallbackQuery({
        show_alert: false,
        text: '📩 Savol sizning shaxsiy chat (DM) ga yuborildi!',
      });
    } catch {
      await ctx.answerCallbackQuery({
        show_alert: true,
        text: `📩 Savolni olish uchun avval botga /start bosing: t.me/${ctx.me.username}?start=gq_${chatId}`,
      });
    }
  });

  // Callback: gqa:<chatId>:<round>:<pos> (VIP foydalanuvchi DM orqali javob beradi)
  bot.callbackQuery(/^gqa:(-?\d+):(\d+):(\d+)$/, async (ctx) => {
    const [, chatId, rStr, pStr] = ctx.match;
    const quiz = activeGroupQuizzes.get(chatId);
    const round = Number(rStr);
    const pos = Number(pStr);
    if (!quiz || quiz.round !== round) {
      return ctx.answerCallbackQuery({ show_alert: true, text: '⏰ Bu savol vaqti tugagan.' });
    }
    const uid = String(ctx.from.id);
    if (quiz.roundAnswers.has(uid)) {
      return ctx.answerCallbackQuery({ show_alert: false, text: 'Siz bu savolga javob bergansiz!' });
    }

    const elapsed = (Date.now() - quiz.roundStartedAt) / 1000;
    const speedBonus = Math.max(0, Math.round(((quiz.timerSec - elapsed) / quiz.timerSec) * 50));
    const isCorrect = pos === quiz.currentCorrectPos;
    quiz.roundAnswers.set(uid, { pos, at: Date.now() });

    const name = [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ').trim() || ctx.from.username || 'User';
    const prev = quiz.scores.get(uid) || { name, score: 0, correct: 0, lastAnsAt: Date.now() };
    prev.name = name;
    prev.lastAnsAt = Date.now();
    if (isCorrect) {
      prev.correct += 1;
      prev.score += 100 + speedBonus;
    }
    quiz.scores.set(uid, prev);

    await ctx.answerCallbackQuery(`✅ ${'ABCD'[pos]} qabul qilindi!`);
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
  });
}
