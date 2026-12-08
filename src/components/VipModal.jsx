import { useState } from 'react';
import { createUser, submitPaymentRequest } from '../lib/firebase.js';
import { getTgUser } from '../lib/telegram.js';

const env = import.meta.env;
const TG = (env.VITE_ADMIN_TELEGRAM || '').replace('@', '');
const BOT = (env.VITE_BOT_USERNAME || '').replace('@', '');
const CARD = env.VITE_CARD_NUMBER || '';
const PRICE = env.VITE_VIP_PRICE || '20 000';
const STARS_PRICE = env.VITE_VIP_STARS || '50';

export default function VipModal({ me, onClose }) {
  const tgUser = getTgUser();
  const [nick, setN] = useState(me?.nick || tgUser?.fullName || '');
  const [payTab, setPayTab] = useState('stars'); // stars | card
  const [note, setNote] = useState('');
  const [copied, setCopied] = useState('');
  const code = me?.code;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [okMsg, setOkMsg] = useState('');

  const save = async () => {
    if (!nick.trim()) return setErr('Ismingizni kiriting');
    setBusy(true); setErr('');
    try { await createUser(me.uid, nick, tgUser); }
    catch (e) { setErr(e.message.includes('permission') ? "Saqlab bo'lmadi: Firestore qoidalari (firestore.rules) joylanmaganmi yoki Anonymous Auth yoqilmaganmi?" : e.message); }
    setBusy(false);
  };

  const sendPayRequest = async () => {
    if (!note.trim()) return setErr("Chek raqami, vaqti yoki xabaringizni kiriting");
    setBusy(true); setErr(''); setOkMsg('');
    try {
      await submitPaymentRequest({
        uid: me?.uid,
        code: code || '',
        nick: me?.nick || nick || tgUser?.fullName || "Foydalanuvchi",
        tgId: me?.tgId || tgUser?.id || null,
        amount: `${PRICE} UZS`,
        note,
      });
      setNote('');
      setOkMsg("So'rovingiz adminga yuborildi! Tez orada tekshirilib VIP faollashtiriladi.");
    } catch (e) {
      setErr(e.message);
    }
    setBusy(false);
  };

  const copy = (v, k) => { navigator.clipboard?.writeText(v); setCopied(k); setTimeout(() => setCopied(''), 1500); };
  const text = `Salom! VIP olmoqchiman. ID: ${code}${nick ? ` (${nick})` : ''}. Chek rasmi ilova qilindi.`;

  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal vipmodal" onClick={(e) => e.stopPropagation()}>
        <h2 className="vip-title">VIP</h2>
        {me?.error && <p className="err">{me.error}</p>}
        {me?.admin ? <p>Siz adminsiz: barcha VIP testlar ochiq.</p>
        : me?.vip ? <p className="good"><b>★ VIP faol.</b> Barcha VIP testlar va guruh quizlari sizga ochiq.</p>
        : (
          <>
            <div className="chips">
              <button className={`chip ${payTab === 'stars' ? 'on' : ''}`} onClick={() => setPayTab('stars')}>⭐ {STARS_PRICE} Yulduz (Telegram)</button>
              <button className={`chip ${payTab === 'card' ? 'on' : ''}`} onClick={() => setPayTab('card')}>💳 Pay / Karta ({PRICE} UZS)</button>
            </div>

            {payTab === 'stars' ? (
              <div className="steps">
                <p className="price">Narxi: <b>{STARS_PRICE} ⭐ Telegram Yulduzcha</b></p>
                <p className="muted small">
                  Telegram bot orqali 50 ta yulduzcha to'lasangiz, VIP darhol avtomatik faollashadi. Shuningdek, 50 ⭐ evaziga o'z test faylingizni yuklashingiz ham mumkin.
                </p>
                {BOT ? (
                  <a className="btn primary tg" href={`https://t.me/${BOT}?start=vip`} target="_blank" rel="noreferrer">
                    ⭐ Botda 50 Yulduzcha bilan VIP olish
                  </a>
                ) : TG ? (
                  <a className="btn primary tg" href={`https://t.me/${TG}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">
                    @{TG} orqali VIP olish
                  </a>
                ) : (
                  <p className="err small">.env da VITE_BOT_USERNAME yoki VITE_ADMIN_TELEGRAM kiritilmagan.</p>
                )}
              </div>
            ) : (
              <>
                <p className="price">Narxi: <b>{PRICE} UZS</b></p>
                <ol className="steps">
                  <li>
                    <b>ID raqamingizni oling</b>
                    {code ? (
                      <>
                        <div className="optrow"><span className="muted small">Sizning ID</span><input readOnly className="mono" value={code} />
                          <button className="btn" onClick={() => copy(code, 'id')}>{copied === 'id' ? '✓' : 'Nusxa'}</button></div>
                        <p className="muted small">Ism: {me.nick || '—'}</p>
                      </>
                    ) : (
                      <>
                        <input value={nick} maxLength={20} onChange={(e) => setN(e.target.value)} placeholder="Ismingizni kiriting" />
                        <button className="btn primary" disabled={busy || !me?.uid} onClick={save}>{busy ? 'Saqlanmoqda…' : 'Saqlash va ID olish'}</button>
                      </>
                    )}
                  </li>
                  <li>
                    <b>{PRICE} UZS ni quyidagi karta raqamiga o'tkazing</b>
                    {CARD ? <div className="optrow"><input readOnly className="mono" value={CARD} /><button className="btn" onClick={() => copy(CARD.replace(/\s/g, ''), 'card')}>{copied === 'card' ? '✓' : 'Nusxa'}</button></div>
                      : <p className="err small">.env da VITE_CARD_NUMBER kiritilmagan.</p>}
                  </li>
                  <li>
                    <b>Adminga chek / xabar yuboring</b>
                    {!code ? <p className="muted small">Avval 1-qadamni bajaring.</p> : (
                      <>
                        <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Chek raqami, karta oxiri yoki xabar..." />
                        <div className="actions" style={{ marginTop: '.5rem', justifyContent: 'flex-start' }}>
                          <button className="btn primary" disabled={busy} onClick={sendPayRequest}>{busy ? 'Yuborilmoqda…' : 'Adminga yuborish'}</button>
                          {TG && <a className="btn tg" style={{ marginTop: 0 }} href={`https://t.me/${TG}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">@{TG} (Chek rasmi)</a>}
                        </div>
                      </>
                    )}
                  </li>
                </ol>
                {err && <p className="err small">{err}</p>}
                {okMsg && <p className="good small">{okMsg}</p>}
                <p className="warn small">⚠ Bitta qurilma = bitta ID. Telegram botda ham ishlatish uchun botda "Sayt ID ni ulash" tugmasini bosing.</p>
              </>
            )}
          </>
        )}
        <div className="actions"><button className="btn ghost" onClick={onClose}>Yopish</button></div>
      </div>
    </div>
  );
}
