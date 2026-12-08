import { initializeApp } from 'firebase/app';
import {
  getFirestore, collection, addDoc, getDocs, query, orderBy, deleteDoc, doc, serverTimestamp,
  getDoc, setDoc, updateDoc, where, limit, onSnapshot,
} from 'firebase/firestore';
import { getAuth, signInWithEmailAndPassword, onAuthStateChanged, signInAnonymously, signOut } from 'firebase/auth';
import { getDatabase } from 'firebase/database';

const env = import.meta.env;
const cfg = {
  apiKey: env.VITE_FIREBASE_API_KEY,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: env.VITE_FIREBASE_APP_ID,
};

export const configured = Boolean(cfg.apiKey && !String(cfg.apiKey).startsWith('YOUR'));
const app = configured ? initializeApp(cfg) : null;
const db = app ? getFirestore(app) : null;
export const rtdb = app && env.VITE_FIREBASE_DATABASE_URL ? getDatabase(app, env.VITE_FIREBASE_DATABASE_URL) : null;

function need() {
  if (!db) throw new Error(".env faylida Firebase sozlamalari kiritilmagan (README ga qarang).");
}

/** Creator kirishi: email berilsa Firebase Auth, aks holda oddiy parol solishtiriladi */
export async function creatorLogin(password) {
  if (env.VITE_CREATOR_EMAIL) {
    need();
    await signInWithEmailAndPassword(getAuth(app), env.VITE_CREATOR_EMAIL, password);
    return true;
  }
  return password === (env.VITE_CREATOR_PASSWORD || 'creator123');
}

export async function listModules() {
  need();
  const snap = await getDocs(query(collection(db, 'modules'), orderBy('createdAt', 'desc')));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function saveModule({ subject, title, questions, file, rawText = '', vip, ownerUid = null, ownerTgId = null, ownerName = null }) {
  need();
  const isUserUpload = Boolean(ownerUid || ownerTgId);
  const finalVip = isUserUpload ? true : !!vip;
  const id = doc(collection(db, 'modules')).id;
  const base = {
    subject: subject.trim(),
    title: title.trim(),
    testCount: questions.length,
    vip: finalVip,
    ownerUid: ownerUid || null,
    ownerTgId: ownerTgId ? String(ownerTgId) : null,
    ownerName: ownerName || null,
    fileName: file?.name || null,
    fileUrl: null,
    createdAt: serverTimestamp(),
  };
  if (rawText && rawText.trim()) {
    await setDoc(doc(db, 'moduleTexts', id), {
      text: rawText.slice(0, 800000),
      fileName: file?.name || null,
      ownerUid: ownerUid || null,
      ownerTgId: ownerTgId ? String(ownerTgId) : null,
      createdAt: serverTimestamp(),
    });
  }
  if (finalVip) {
    await setDoc(doc(db, 'vipQuestions', id), { questions });
    await setDoc(doc(db, 'modules', id), { ...base, questions: [] });
  } else {
    await setDoc(doc(db, 'modules', id), { ...base, questions });
  }
  return id;
}

export async function getModuleText(id) {
  need();
  const s = await getDoc(doc(db, 'moduleTexts', id));
  return s.exists() ? s.data().text || '' : '';
}

export async function updateModuleQuestions(id, questions, meta = {}) {
  need();
  const s = await getDoc(doc(db, 'modules', id));
  if (!s.exists()) throw new Error('Test topilmadi');
  const m = s.data();
  const patch = {
    testCount: questions.length,
    updatedAt: serverTimestamp(),
    ...(meta.subject ? { subject: meta.subject.trim() } : {}),
    ...(meta.title ? { title: meta.title.trim() } : {}),
  };
  if (m.vip) {
    await setDoc(doc(db, 'vipQuestions', id), { questions });
    await updateDoc(doc(db, 'modules', id), { ...patch, questions: [] });
  } else {
    await updateDoc(doc(db, 'modules', id), { ...patch, questions });
  }
}

export async function removeModule(id) {
  need();
  await deleteDoc(doc(db, 'modules', id));
  await deleteDoc(doc(db, 'vipQuestions', id)).catch(() => {});
  await deleteDoc(doc(db, 'moduleTexts', id)).catch(() => {});
}

export async function getModule(id) {
  need();
  const s = await getDoc(doc(db, 'modules', id));
  if (!s.exists()) return null;
  const m = { id: s.id, ...s.data() };
  if (m.vip) {
    const v = await getDoc(doc(db, 'vipQuestions', id));
    m.questions = v.exists() ? v.data().questions : [];
  }
  return m;
}

// ---- VIP: qurilma orqali (anonim) Auth + users/{uid} ----
const code12 = () => Array.from({ length: 12 }, () => Math.floor(Math.random() * 10)).join('');

/** Foydalanuvchi holatini kuzatadi: {uid, code, vip, nick, tgId, admin} */
export function watchUser(cb) {
  if (!app) return () => {};
  const auth = getAuth(app);
  let unsubDoc = () => {};
  const unsub = onAuthStateChanged(auth, async (u) => {
    unsubDoc();
    if (!u) { try { await signInAnonymously(auth); } catch (e) { cb({ error: e.message }); } return; }
    if (u.email) return cb({ uid: u.uid, admin: true, vip: true });
    unsubDoc = onSnapshot(doc(db, 'users', u.uid),
      (d) => cb({ uid: u.uid, admin: false, ...(d.exists() ? d.data() : {}) }),
      (e) => cb({ uid: u.uid, admin: false, error: e.message }));
  });
  return () => { unsub(); unsubDoc(); };
}

export const creatorLogout = () => app && signOut(getAuth(app));
export const setNick = (uid, nick) => updateDoc(doc(db, 'users', uid), { nick: nick.trim().slice(0, 20) });
export const setVip = (id, vip) => updateDoc(doc(db, 'users', id), { vip });

export async function linkTelegramUser(uid, tgUser) {
  if (!db || !uid || !tgUser?.id) return;
  const r = doc(db, 'users', uid);
  const snap = await getDoc(r);
  if (!snap.exists()) {
    await setDoc(r, {
      code: code12(),
      vip: false,
      nick: (tgUser.fullName || tgUser.username || 'Telegram User').slice(0, 20),
      tgId: String(tgUser.id),
      tgUsername: tgUser.username || '',
      createdAt: serverTimestamp(),
    });
  } else if (snap.data().tgId !== String(tgUser.id)) {
    await updateDoc(r, { tgId: String(tgUser.id), tgUsername: tgUser.username || '' });
  }
}

export async function findUsers(code) {
  need();
  const q = code
    ? query(collection(db, 'users'), where('code', '==', code))
    : query(collection(db, 'users'), orderBy('createdAt', 'desc'), limit(30));
  return (await getDocs(q)).docs.map((d) => ({ id: d.id, ...d.data() }));
}

/** Admin: mavzuni FREE <-> VIP ga o'tkazadi */
export async function setModuleVip(id, vip) {
  need();
  const m = await getModule(id);
  if (!m || !!m.vip === vip) return;
  if (vip) {
    await setDoc(doc(db, 'vipQuestions', id), { questions: m.questions });
    await updateDoc(doc(db, 'modules', id), { vip: true, questions: [] });
  } else {
    await updateDoc(doc(db, 'modules', id), { vip: false, questions: m.questions });
    await deleteDoc(doc(db, 'vipQuestions', id));
  }
}

/** VIP anketada "Saqlash": ism bilan 12 xonali ID yaratadi */
export async function createUser(uid, nick, tgUser = null) {
  need();
  const r = doc(db, 'users', uid);
  if ((await getDoc(r)).exists()) return;
  await setDoc(r, {
    code: code12(),
    vip: false,
    nick: nick.trim().slice(0, 20),
    tgId: tgUser?.id ? String(tgUser.id) : null,
    tgUsername: tgUser?.username || '',
    createdAt: serverTimestamp(),
  });
}

// ---- Pay / Karta orqali to'lov so'rovlari ----
export async function submitPaymentRequest({ uid, code, nick, tgId = null, amount, note }) {
  need();
  return addDoc(collection(db, 'paymentRequests'), {
    uid: uid || null,
    code: code || '',
    nick: nick || 'Noma\'lum',
    tgId: tgId ? String(tgId) : null,
    amount: amount || '20 000 UZS',
    note: note.trim(),
    status: 'pending',
    createdAt: serverTimestamp(),
  });
}

export async function listPaymentRequests() {
  need();
  const snap = await getDocs(query(collection(db, 'paymentRequests'), orderBy('createdAt', 'desc'), limit(50)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function resolvePaymentRequest(reqId, uid, approved) {
  need();
  await updateDoc(doc(db, 'paymentRequests', reqId), {
    status: approved ? 'approved' : 'rejected',
    resolvedAt: serverTimestamp(),
  });
  if (approved && uid) {
    await updateDoc(doc(db, 'users', uid), { vip: true }).catch(() => {});
  }
}

// ---- Xato xabarlari va adminga murojaat ----
export async function submitErrorReport({ uid, code, nick, tgId = null, moduleId = null, moduleTitle = '', message }) {
  need();
  return addDoc(collection(db, 'errorReports'), {
    uid: uid || null,
    code: code || '',
    nick: nick || 'Foydalanuvchi',
    tgId: tgId ? String(tgId) : null,
    moduleId: moduleId || null,
    moduleTitle: moduleTitle || '',
    message: message.trim(),
    status: 'open',
    createdAt: serverTimestamp(),
  });
}

export async function listErrorReports() {
  need();
  const snap = await getDocs(query(collection(db, 'errorReports'), orderBy('createdAt', 'desc'), limit(50)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function resolveErrorReport(id, status = 'resolved') {
  need();
  await updateDoc(doc(db, 'errorReports', id), { status, resolvedAt: serverTimestamp() });
}
