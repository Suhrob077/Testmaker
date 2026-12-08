// Telegram Mini App (WebApp) yordamchi moduli

export function getTgWebApp() {
  return typeof window !== 'undefined' ? window.Telegram?.WebApp || null : null;
}

export function initTgWebApp() {
  const wa = getTgWebApp();
  if (!wa) return null;
  try {
    wa.ready();
    wa.expand();
  } catch {
    // ignore outside Telegram
  }
  return wa;
}

export function getTgUser() {
  const wa = getTgWebApp();
  const u = wa?.initDataUnsafe?.user;
  if (u?.id) {
    return {
      id: String(u.id),
      username: u.username || '',
      firstName: u.first_name || '',
      lastName: u.last_name || '',
      fullName: [u.first_name, u.last_name].filter(Boolean).join(' ').trim(),
    };
  }
  const params = new URLSearchParams(window.location.search);
  const qId = params.get('tgId');
  if (qId) {
    return {
      id: String(qId),
      username: params.get('tgUser') || '',
      firstName: params.get('tgName') || '',
      lastName: '',
      fullName: params.get('tgName') || '',
    };
  }
  return null;
}

export function getLaunchParams() {
  const params = new URLSearchParams(window.location.search);
  return {
    mode: params.get('mode') || '', // quiz | game | vip | creator | pro
    modId: params.get('modId') || '',
    tgId: params.get('tgId') || '',
  };
}
