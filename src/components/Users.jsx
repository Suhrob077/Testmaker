import { useEffect, useState } from 'react';
import { findUsers, setVip, listPaymentRequests, resolvePaymentRequest, listErrorReports, resolveErrorReport } from '../lib/firebase.js';

export default function Users() {
  const [sub, setSub] = useState('users'); // users | payments | reports
  const [q, setQ] = useState('');
  const [rows, setRows] = useState([]);
  const [payments, setPayments] = useState([]);
  const [reports, setReports] = useState([]);
  const [msg, setMsg] = useState('');

  const run = async (code = '') => {
    setMsg('');
    try { const r = await findUsers(code); setRows(r); if (!r.length) setMsg('Topilmadi'); }
    catch (e) { setMsg(e.message.includes('permission') ? "Ruxsat yo'q: Creator'ga email orqali kiring (VITE_CREATOR_EMAIL) va firestore.rules ni joylang." : e.message); }
  };
  const loadPayments = async () => {
    setMsg('');
    try { setPayments(await listPaymentRequests()); } catch (e) { setMsg(e.message); }
  };
  const loadReports = async () => {
    setMsg('');
    try { setReports(await listErrorReports()); } catch (e) { setMsg(e.message); }
  };

  useEffect(() => {
    if (sub === 'users') run();
    if (sub === 'payments') loadPayments();
    if (sub === 'reports') loadReports();
  }, [sub]);

  const toggle = async (u) => {
    try { await setVip(u.id, !u.vip); setRows(rows.map((x) => (x.id === u.id ? { ...x, vip: !u.vip } : x))); }
    catch (e) { setMsg(e.message); }
  };

  const handlePay = async (p, approved) => {
    try {
      await resolvePaymentRequest(p.id, p.uid, approved);
      setPayments(payments.map((x) => (x.id === p.id ? { ...x, status: approved ? 'approved' : 'rejected' } : x)));
    } catch (e) { setMsg(e.message); }
  };

  const handleReport = async (r) => {
    try {
      await resolveErrorReport(r.id, r.status === 'resolved' ? 'open' : 'resolved');
      setReports(reports.map((x) => (x.id === r.id ? { ...x, status: r.status === 'resolved' ? 'open' : 'resolved' } : x)));
    } catch (e) { setMsg(e.message); }
  };

  return (
    <div className="card wide" style={{ margin: '1rem auto', maxWidth: 760 }}>
      <div className="chips">
        <button className={`chip ${sub === 'users' ? 'on' : ''}`} onClick={() => setSub('users')}>Foydalanuvchilar</button>
        <button className={`chip ${sub === 'payments' ? 'on' : ''}`} onClick={() => setSub('payments')}>To'lov so'rovlari</button>
        <button className={`chip ${sub === 'reports' ? 'on' : ''}`} onClick={() => setSub('reports')}>Murojaatlar</button>
      </div>
      {msg && <p className="err">{msg}</p>}

      {sub === 'users' && (
        <>
          <div className="optrow">
            <input inputMode="numeric" maxLength={12} placeholder="12 xonali ID bo'yicha qidirish" value={q}
              onChange={(e) => setQ(e.target.value.replace(/\D/g, ''))} onKeyDown={(e) => e.key === 'Enter' && run(q)} />
            <button className="btn primary" onClick={() => run(q)}>Qidirish</button>
            {q && <button className="btn ghost" onClick={() => { setQ(''); run(); }}>✕</button>}
          </div>
          {rows.map((u) => (
            <div className="row urow" key={u.id}>
              <div>
                <b className="mono">{u.code || '—'}</b>
                <div className="muted small">{u.nick || 'ismsiz'} {u.tgId ? `· TG: ${u.tgId}` : ''}</div>
              </div>
              <button className={`switch ${u.vip ? 'on' : ''}`} onClick={() => toggle(u)}>VIP: {u.vip ? 'ON' : 'OFF'}</button>
            </div>
          ))}
        </>
      )}

      {sub === 'payments' && (
        <>
          {!payments.length && <p className="muted">To'lov so'rovlari yo'q.</p>}
          {payments.map((p) => (
            <div className="row urow" key={p.id}>
              <div>
                <b>{p.nick}</b> <span className="mono small">({p.code || p.tgId || '—'})</span>
                <div className="muted small">{p.amount} · {p.note}</div>
              </div>
              <div style={{ display: 'flex', gap: '.4rem', alignItems: 'center' }}>
                {p.status === 'pending' ? (
                  <>
                    <button className="btn primary" onClick={() => handlePay(p, true)}>✓ VIP</button>
                    <button className="btn ghost" onClick={() => handlePay(p, false)}>✕</button>
                  </>
                ) : (
                  <span className={p.status === 'approved' ? 'good small' : 'err small'}>
                    {p.status === 'approved' ? 'Tasdiqlandi' : 'Rad etildi'}
                  </span>
                )}
              </div>
            </div>
          ))}
        </>
      )}

      {sub === 'reports' && (
        <>
          {!reports.length && <p className="muted">Murojaatlar yo'q.</p>}
          {reports.map((r) => (
            <div className="row urow" key={r.id}>
              <div>
                <b>{r.nick}</b> {r.moduleTitle ? <span className="muted small">· {r.moduleTitle}</span> : null}
                <div className="small">{r.message}</div>
              </div>
              <button className={`switch ${r.status === 'resolved' ? 'on' : ''}`} onClick={() => handleReport(r)}>
                {r.status === 'resolved' ? 'Hal qilindi' : 'Ochiq'}
              </button>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
