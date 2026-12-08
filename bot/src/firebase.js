import fs from 'node:fs';
import path from 'node:path';
import admin from 'firebase-admin';
import { config, isAdmin } from './config.js';

function initAdmin() {
  if (admin.apps.length) return admin.app();
  if (process.env.FIREBASE_CONFIG || process.env.K_SERVICE) {
    return admin.initializeApp();
  }
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const keyPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH || './serviceAccountKey.json';
  let cred;
  if (rawJson) {
    cred = admin.credential.cert(JSON.parse(rawJson));
  } else {
    const abs = path.resolve(process.cwd(), keyPath);
    if (!fs.existsSync(abs)) {
      throw new Error(`Firebase service account topilmadi: ${abs}`);
    }
    cred = admin.credential.cert(JSON.parse(fs.readFileSync(abs, 'utf8')));
  }
  return admin.initializeApp({ credential: cred });
}

initAdmin();
export const db = admin.firestore();
const FieldValue = admin.firestore.FieldValue;

const code12 = () => Array.from({ length: 12 }, () => Math.floor(Math.random() * 10)).join('');

export async function getUserByTgId(tgId) {
  const s = await db.collection('users').where('tgId', '==', String(tgId)).limit(1).get();
  if (s.empty) return null;
  const d = s.docs[0];
  return { id: d.id, ...d.data() };
}

export async function getOrCreateTgUser(tgUser) {
  const tgId = String(tgUser.id);
  const existing = await getUserByTgId(tgId);
  const nick = [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ').trim() || tgUser.username || 'Foydalanuvchi';
  if (existing) {
    if (existing.tgUsername !== (tgUser.username || '')) {
      await db.collection('users').doc(existing.id).update({ tgUsername: tgUser.username || '' }).catch(() => {});
    }
    return existing;
  }
  const docId = `tg_${tgId}`;
  const ref = db.collection('users').doc(docId);
  const data = {
    code: code12(),
    vip: isAdmin(tgId),
    nick: nick.slice(0, 20),
    tgId,
    tgUsername: tgUser.username || '',
    uploadCredits: 0,
    createdAt: FieldValue.serverTimestamp(),
  };
  await ref.set(data);
  return { id: docId, ...data };
}

export async function linkWebsiteCode(tgUser, code) {
  const tgId = String(tgUser.id);
  const snap = await db.collection('users').where('code', '==', code.trim()).limit(1).get();
  if (snap.empty) return { ok: false, error: "Bunday 12 xonali ID topilmadi." };
  const webDoc = snap.docs[0];
  const webData = webDoc.data();
  const tgDoc = await getUserByTgId(tgId);
  const mergedVip = Boolean(webData.vip || tgDoc?.vip || isAdmin(tgId));
  await webDoc.ref.update({
    tgId,
    tgUsername: tgUser.username || webData.tgUsername || '',
    vip: mergedVip,
    uploadCredits: (webData.uploadCredits || 0) + (tgDoc && tgDoc.id !== webDoc.id ? (tgDoc.uploadCredits || 0) : 0),
  });
  if (tgDoc && tgDoc.id !== webDoc.id) {
    await db.collection('users').doc(tgDoc.id).update({ vip: mergedVip, linkedTo: webDoc.id }).catch(() => {});
  }
  return { ok: true, user: { id: webDoc.id, ...webData, tgId, vip: mergedVip } };
}

export async function setUserVipByTgId(tgId, vip) {
  const u = await getUserByTgId(tgId);
  if (!u) return null;
  await db.collection('users').doc(u.id).update({ vip: !!vip });
  return { ...u, vip: !!vip };
}

export async function setUserVipByDocId(docId, vip) {
  await db.collection('users').doc(docId).update({ vip: !!vip });
}

export async function addUploadCredit(tgId, count = 1) {
  const u = await getUserByTgId(tgId);
  if (!u) return 0;
  const next = (u.uploadCredits || 0) + count;
  await db.collection('users').doc(u.id).update({ uploadCredits: next });
  return next;
}

export async function consumeUploadCredit(tgId) {
  const u = await getUserByTgId(tgId);
  if (!u || (u.uploadCredits || 0) <= 0) return false;
  await db.collection('users').doc(u.id).update({ uploadCredits: FieldValue.increment(-1) });
  return true;
}

export async function listModules() {
  const snap = await db.collection('modules').orderBy('createdAt', 'desc').get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function getModule(id) {
  const s = await db.collection('modules').doc(id).get();
  if (!s.exists) return null;
  const m = { id: s.id, ...s.data() };
  if (m.vip) {
    const v = await db.collection('vipQuestions').doc(id).get();
    m.questions = v.exists ? v.data().questions || [] : [];
  }
  return m;
}

export async function saveModule({ subject, title, questions, rawText = '', vip = true, ownerTgId = null, ownerName = null, fileName = null }) {
  const isUserUpload = Boolean(ownerTgId && !isAdmin(ownerTgId));
  const finalVip = isUserUpload ? true : !!vip;
  const ref = db.collection('modules').doc();
  const base = {
    subject: subject.trim(),
    title: title.trim(),
    testCount: questions.length,
    vip: finalVip,
    ownerUid: null,
    ownerTgId: ownerTgId ? String(ownerTgId) : null,
    ownerName: ownerName || null,
    fileName,
    fileUrl: null,
    createdAt: FieldValue.serverTimestamp(),
  };
  if (rawText && rawText.trim()) {
    await db.collection('moduleTexts').doc(ref.id).set({
      text: rawText.slice(0, 800000),
      fileName: fileName || null,
      ownerUid: null,
      ownerTgId: ownerTgId ? String(ownerTgId) : null,
      createdAt: FieldValue.serverTimestamp(),
    });
  }
  if (finalVip) {
    await db.collection('vipQuestions').doc(ref.id).set({ questions });
    await ref.set({ ...base, questions: [] });
  } else {
    await ref.set({ ...base, questions });
  }
  return ref.id;
}

export async function updateModuleQuestions(id, questions, meta = {}) {
  const ref = db.collection('modules').doc(id);
  const s = await ref.get();
  if (!s.exists) throw new Error('Test topilmadi');
  const m = s.data();
  const patch = {
    testCount: questions.length,
    updatedAt: FieldValue.serverTimestamp(),
    ...(meta.subject ? { subject: meta.subject.trim() } : {}),
    ...(meta.title ? { title: meta.title.trim() } : {}),
  };
  if (m.vip) {
    await db.collection('vipQuestions').doc(id).set({ questions });
    await ref.update({ ...patch, questions: [] });
  } else {
    await ref.update({ ...patch, questions });
  }
}

export async function removeModule(id) {
  await db.collection('modules').doc(id).delete();
  await db.collection('vipQuestions').doc(id).delete().catch(() => {});
  await db.collection('moduleTexts').doc(id).delete().catch(() => {});
}

export async function setModuleVip(id, vip) {
  const m = await getModule(id);
  if (!m || !!m.vip === vip) return;
  if (vip) {
    await db.collection('vipQuestions').doc(id).set({ questions: m.questions || [] });
    await db.collection('modules').doc(id).update({ vip: true, questions: [] });
  } else {
    await db.collection('modules').doc(id).update({ vip: false, questions: m.questions || [] });
    await db.collection('vipQuestions').doc(id).delete().catch(() => {});
  }
}

export async function createPaymentRequest({ uid, code, nick, tgId, amount, note }) {
  const ref = await db.collection('paymentRequests').add({
    uid: uid || null,
    code: code || '',
    nick: nick || 'Foydalanuvchi',
    tgId: tgId ? String(tgId) : null,
    amount: amount || `${config.vipPriceUzs} UZS`,
    note: note || '',
    status: 'pending',
    createdAt: FieldValue.serverTimestamp(),
  });
  return ref.id;
}

export async function listPendingPayments() {
  const s = await db.collection('paymentRequests').where('status', '==', 'pending').limit(20).get();
  return s.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function resolvePaymentRequest(reqId, approved) {
  const ref = db.collection('paymentRequests').doc(reqId);
  const s = await ref.get();
  if (!s.exists) return null;
  const data = s.data();
  await ref.update({ status: approved ? 'approved' : 'rejected', resolvedAt: FieldValue.serverTimestamp() });
  if (approved) {
    if (data.uid) await db.collection('users').doc(data.uid).update({ vip: true }).catch(() => {});
    if (data.tgId) await setUserVipByTgId(data.tgId, true).catch(() => {});
  }
  return data;
}

export async function createErrorReport({ uid, code, nick, tgId, moduleId = null, moduleTitle = '', message }) {
  const ref = await db.collection('errorReports').add({
    uid: uid || null,
    code: code || '',
    nick: nick || 'Foydalanuvchi',
    tgId: tgId ? String(tgId) : null,
    moduleId,
    moduleTitle,
    message,
    status: 'open',
    createdAt: FieldValue.serverTimestamp(),
  });
  return ref.id;
}

export async function listOpenReports() {
  const s = await db.collection('errorReports').where('status', '==', 'open').limit(20).get();
  return s.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function resolveErrorReport(id) {
  await db.collection('errorReports').doc(id).update({ status: 'resolved', resolvedAt: FieldValue.serverTimestamp() });
}

// ---- Guruh sozlamalari ----
export async function getGroupSettings(chatId) {
  const ref = db.collection('groups').doc(String(chatId));
  const s = await ref.get();
  if (!s.exists) {
    const def = {
      timerSec: config.defaultQuizSec,
      freeQuizLimit: config.defaultFreeGroupQuizzes,
      freeQuizzesUsed: 0,
      questionCount: 10,
      createdAt: FieldValue.serverTimestamp(),
    };
    await ref.set(def);
    return def;
  }
  const d = s.data();
  return {
    timerSec: Math.min(config.maxQuizSec, Math.max(config.minQuizSec, Number(d.timerSec) || config.defaultQuizSec)),
    freeQuizLimit: d.freeQuizLimit ?? config.defaultFreeGroupQuizzes,
    freeQuizzesUsed: d.freeQuizzesUsed ?? 0,
    questionCount: d.questionCount ?? 10,
  };
}

export async function updateGroupSettings(chatId, patch) {
  const ref = db.collection('groups').doc(String(chatId));
  await ref.set(patch, { merge: true });
  return getGroupSettings(chatId);
}

export async function incrementGroupFreeUsed(chatId) {
  const ref = db.collection('groups').doc(String(chatId));
  await ref.set({ freeQuizzesUsed: FieldValue.increment(1) }, { merge: true });
}
