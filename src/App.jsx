import { useEffect, useMemo, useState } from 'react';
import Creator from './components/Creator.jsx';
import Admin from './components/Admin.jsx';
import VipModal from './components/VipModal.jsx';
import Quiz from './components/Quiz.jsx';
import Game from './components/Game.jsx';
import ProEditor from './components/ProEditor.jsx';
import {
  configured, listModules, removeModule, getModule, getModuleText, watchUser,
  setModuleVip, updateModuleQuestions, linkTelegramUser, submitErrorReport,
} from './lib/firebase.js';
import { initTgWebApp, getTgUser, getLaunchParams } from './lib/telegram.js';

export default function App() {
  const [theme, setTheme] = useState(() => localStorage.getItem('theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  const [view, setView] = useState('home'); // home | creator | game
  const [subject, setSubject] = useState(null);
  const [mod, setMod] = useState(null);
  const [editMod, setEditMod] = useState(null);
  const [mods, setMods] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [authed, setAuthed] = useState(false);
  const [me, setMe] = useState(null);
  const [vipOpen, setVipOpen] = useState(false);
  const [reportMod, setReportMod] = useState(null); // { id, title } | {}
  const [reportMsg, setReportMsg] = useState('');
  const [reportBusy, setReportBusy] = useState(false);
  const [reportDone, setReportDone] = useState('');

  useEffect(() => {
    initTgWebApp();
    const lp = getLaunchParams();
    if (lp.mode === 'game') setView('game');
    if (lp.mode === 'vip') setVipOpen(true);
    if (lp.mode === 'creator') setView('creator');
  }, []);

  useEffect(() => watchUser(setMe), []);

  useEffect(() => {
    const tgUser = getTgUser();
    if (me?.uid && !me?.admin && tgUser?.id && me.tgId !== tgUser.id) {
      linkTelegramUser(me.uid, tgUser).catch(() => {});
    }
  }, [me?.uid, me?.admin, me?.tgId]);

  const canVip = !!(me?.vip || me?.admin);
  const isOwner = (m) => Boolean(m && ((me?.uid && m.ownerUid === me.uid) || (me?.tgId && m.ownerTgId === String(me.tgId))));
  const canAccess = (m) => !m.vip || canVip || isOwner(m);

  const open = async (m) => {
    if (!canAccess(m)) return setVipOpen(true);
    try { setMod(m.vip ? await getModule(m.id) : m); } catch (e) { setErr(e.message); }
  };

  const openEdit = async (m) => {
    try {
      const [full, rawText] = await Promise.all([
        m.vip ? getModule(m.id) : Promise.resolve(m),
        getModuleText(m.id).catch(() => ''),
      ]);
      setEditMod({ ...full, rawText });
    } catch (e) { setErr(e.message); }
  };

  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('theme', theme); }, [theme]);

  const load = async () => {
    setLoading(true); setErr('');
    try {
      const list = await listModules();
      setMods(list);
      const lp = getLaunchParams();
      if (lp.mode === 'quiz' && lp.modId) {
        const found = list.find((x) => x.id === lp.modId);
        if (found && (!found.vip || canVip || isOwner(found))) {
          setMod(found.vip ? await getModule(found.id) : found);
        }
      }
    } catch (e) { setErr(e.message); }
    setLoading(false);
  };
  useEffect(() => { load(); }, []);

  const subjects = useMemo(() => {
    const m = new Map();
    mods.forEach((x) => m.set(x.subject, [...(m.get(x.subject) || []), x]));
    return [...m.entries()];
  }, [mods]);

  const go = (v) => { setView(v); setSubject(null); setMod(null); setEditMod(null); };

  const sendReport = async () => {
    if (!reportMsg.trim()) return;
    setReportBusy(true);
    try {
      await submitErrorReport({
        uid: me?.uid,
        code: me?.code,
        nick: me?.nick || getTgUser()?.fullName || 'Foydalanuvchi',
        tgId: me?.tgId || getTgUser()?.id || null,
        moduleId: reportMod?.id || null,
        moduleTitle: reportMod?.title || '',
        message: reportMsg,
      });
      setReportDone("Murojaatingiz adminga yuborildi!");
      setReportMsg('');
    } catch (e) { setReportDone('Xato: ' + e.message); }
    setReportBusy(false);
  };

  return (
    <>
      <header className="nav">
        <button className="brand" onClick={() => go('home')}>TestMaker</button>
        <nav>
          <button className="btn ghost" onClick={() => go('game')}>GAME-T</button>
          <button className="vipbtn" onClick={() => setVipOpen(true)}>{canVip ? '★ VIP' : 'VIP'}</button>
          <button className="btn ghost" onClick={() => go('creator')}>Creator</button>
          <button className="btn ghost" title="Adminga murojaat" onClick={() => { setReportDone(''); setReportMod({}); }}>🆘</button>
          <button className="btn ghost" aria-label="Rejimni almashtirish" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
            {theme === 'dark' ? '☀' : '☾'}
          </button>
        </nav>
      </header>

      <main className={(view === 'creator' && authed) || editMod ? 'full' : ''}>
        {!configured && <div className="banner">Firebase sozlanmagan: <code>.env</code> faylini to'ldiring (README).</div>}

        {editMod ? (
          <ProEditor
            file={null}
            rawText={editMod.rawText || ''}
            initial={editMod.questions || []}
            saving={loading}
            onCancel={() => setEditMod(null)}
            onSave={async (questions) => {
              await updateModuleQuestions(editMod.id, questions);
              setEditMod(null);
              await load();
              setSubject(null);
            }}
          />
        ) : view === 'creator' ? (
          authed ? <Admin authed={authed} setAuthed={setAuthed} onSaved={load} /> : <Creator authed={authed} setAuthed={setAuthed} onSaved={load} />
        ) : view === 'game' ? (
          <Game mods={mods.filter((m) => canAccess(m))} />
        ) : mod ? (
          <Quiz mod={mod} onBack={() => setMod(null)} onReport={() => { setReportDone(''); setReportMod({ id: mod.id, title: mod.title }); }} />
        ) : subject ? (
          <div className="card wide">
            <button className="link" onClick={() => setSubject(null)}>← Fanlar</button>
            <h2>{subject[0]}</h2>
            {subject[1].map((m) => (
              <div className="row" key={m.id}>
                <button className="rowmain" onClick={() => open(m)}>
                  <b>{m.title}</b>
                  <span>
                    {m.vip ? <i className="vip-badge">VIP</i> : <i className="free-badge">FREE</i>}
                    {isOwner(m) && !me?.admin ? ' · Sizniki' : ''} {m.testCount} ta test
                  </span>
                </button>
                {(me?.admin || isOwner(m)) && (
                  <button className="btn" title="Tahrirlash" onClick={() => openEdit(m)}>✏️</button>
                )}
                {me?.admin && (
                  <>
                    <button className={`typebtn ${m.vip ? 'vip' : ''}`} title="FREE / VIP ni almashtirish"
                      onClick={async () => { try { await setModuleVip(m.id, !m.vip); await load(); setSubject(null); } catch (e) { alert(e.message); } }}>
                      {m.vip ? 'VIP' : 'FREE'}
                    </button>
                    <button className="link danger" onClick={async () => { if (confirm("O'chirilsinmi?")) { await removeModule(m.id); await load(); setSubject(null); } }}>O'chirish</button>
                  </>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="card wide">
            <h1>Fanlar</h1>
            {loading && <p className="muted">Yuklanmoqda…</p>}
            {err && <p className="err">{err}</p>}
            {!loading && !err && !subjects.length && <p className="muted">Hozircha testlar yo'q. Creator bo'limidan fayl yuklang.</p>}
            {subjects.map(([name, list]) => (
              <button className="row rowmain" key={name} onClick={() => setSubject([name, list])}>
                <b>{name}</b><span>{list.length} ta nom · {list.reduce((s, x) => s + x.testCount, 0)} ta test</span>
              </button>
            ))}
          </div>
        )}
      </main>
      {vipOpen && <VipModal me={me} onClose={() => setVipOpen(false)} />}

      {reportMod && (
        <div className="modal-bg" onClick={() => setReportMod(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>🆘 Adminga murojaat</h3>
            {reportMod.title && <p className="muted small">Test: {reportMod.title}</p>}
            <textarea rows={4} value={reportMsg} onChange={(e) => setReportMsg(e.target.value)} placeholder="Xato savol raqami, tahrir taklifi yoki savolingizni yozing..." />
            {reportDone && <p className={reportDone.startsWith('Xato') ? 'err small' : 'good small'}>{reportDone}</p>}
            <div className="actions">
              <button className="btn ghost" onClick={() => setReportMod(null)}>Yopish</button>
              <button className="btn primary" disabled={reportBusy || !reportMsg.trim()} onClick={sendReport}>
                {reportBusy ? 'Yuborilmoqda…' : 'Yuborish'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
