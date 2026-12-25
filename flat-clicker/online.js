/* Flat Clicker online: login, cloud saves, real players, chat and hiscores.
   Supabase over plain fetch, the same way Idle MMO and the art wall do it. The game works without any of this. */
(function () {
  'use strict';
  const G = window.FlatClicker, C = window.CLICKER_CONFIG || {};
  if (!G || !C.url || !C.anonKey) return;
  const BASE = C.url.replace(/\/$/, ''), RT = 'flatclicker_rt', OWNER = 'flatclicker_owner';
  const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props || {}); e.append(...kids); return e; };
  const ls = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) { /* ignore */ } } };

  /* ---------- account ---------- */
  const A = { token: null, refresh: null, expires: 0, uid: null, user: null };
  const fakeEmail = n => 'u_' + n.toLowerCase() + '@dsdsksjkajk.github.io';
  function store(s) {
    A.token = s.access_token; A.refresh = s.refresh_token; A.expires = Date.now() + (s.expires_in || 3600) * 1000;
    if (s.user) { A.uid = s.user.id; A.user = (s.user.user_metadata && s.user.user_metadata.username) || A.user || 'player'; }
    ls.set(RT, A.refresh);
  }
  function clear() { A.token = A.refresh = A.uid = A.user = null; A.expires = 0; ls.set(RT, null); }
  async function http(path, o) {
    o = o || {};
    let r, j = null;
    try {
      r = await fetch(BASE + path, { method: o.method || 'POST', keepalive: !!o.keepalive, body: o.body === undefined ? undefined : JSON.stringify(o.body),
        headers: Object.assign({ apikey: C.anonKey, Authorization: 'Bearer ' + (o.token || C.anonKey), 'Content-Type': 'application/json' }, o.headers || {}) });
    } catch (e) { const err = new Error("Can't reach the server. Check your connection."); err.status = 0; throw err; }
    try { const t = await r.text(); j = t ? JSON.parse(t) : null; } catch (e) { j = null; }
    if (!r.ok) { const err = new Error(String((j && (j.msg || j.error_description || j.message || j.error)) || 'HTTP ' + r.status)); err.status = r.status; throw err; }
    return j;
  }
  let refreshing = null;
  async function ensure() {
    if (!A.refresh) { const e = new Error('Log in first.'); e.status = 401; throw e; }
    if (A.token && Date.now() < A.expires - 60000) return;
    if (!refreshing) refreshing = http('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: A.refresh } }).then(store).finally(() => { refreshing = null; });
    try { await refreshing; } catch (e) { if (e.status === 400 || e.status === 401) { stop('Your login expired. Log in again.'); e.status = 401; } throw e; }
  }
  const authed = async (path, o) => { await ensure(); return http(path, Object.assign({ token: A.token }, o)); };
  function friendly(e) {
    const m = (e.message || '').toLowerCase();
    if (/already (registered|been registered)|already exists/.test(m)) return 'That username is already taken.';
    if (/invalid login|invalid credentials/.test(m)) return 'Wrong username or password.';
    if (/rate limit|too many/.test(m)) return 'Too many attempts. Wait a minute and try again.';
    if (/signups? (not allowed|disabled)/.test(m)) return 'New accounts are currently disabled.';
    if (/flat_clicker_/.test(m) && /(could not find|does not exist)/.test(m)) return 'Online play is not switched on yet (see flat-clicker/SETUP.md).';
    return e.message;
  }

  /* ---------- saves ---------- */
  const further = (a, b) => a[0] !== b[0] ? a[0] > b[0] : a[1] > b[1];   /* [resets, lifetime coins] */
  let saving = false, savedAt = 0, ready = false;
  async function pickSave() {
    const rows = await authed('/rest/v1/flat_clicker_saves?select=data&user_id=eq.' + A.uid, { method: 'GET' });
    const cloud = rows && rows[0] && rows[0].data && Array.isArray(rows[0].data.lv) ? rows[0].data : null, owner = ls.get(OWNER);
    if (owner && owner !== A.uid) { if (cloud) G.load(cloud); else G.reset(); }          /* someone else's save is in this browser */
    else if (cloud && further(G.progress(cloud), G.progress(G.state()))) G.load(cloud);
    ls.set(OWNER, A.uid); ready = true;
  }
  async function push(keepalive) {
    if (!ready || saving || !A.refresh) return;
    saving = true;
    try {
      await authed('/rest/v1/flat_clicker_saves?on_conflict=user_id', { keepalive, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: { user_id: A.uid, data: G.state(), updated_at: new Date().toISOString() } });
      savedAt = Date.now(); G.note('Saved to your account.');
    } catch (e) { G.note('Saved in this browser. Your account save failed and will be tried again.'); }
    saving = false;
  }

  /* ---------- players and chat ---------- */
  let last = 0, timer = null, busy = false, fails = 0;
  async function sync() {
    if (busy || !ready || document.hidden) return;
    busy = true;
    try {
      const r = await authed('/rest/v1/rpc/flat_clicker_sync', { body: { p: G.me(), after_id: last } });
      if (!G.on) { busy = false; return; }
      fails = 0; G.count = r.online; G.players(r.players);
      for (const c of r.chat) if (c.id > last) { last = c.id; G.line(c.name, c.body); }
    } catch (e) { if (e.status !== 401 && ++fails === 3) G.say(friendly(e), 'bad'); }
    busy = false;
  }
  G.onsay = async text => {
    try { await authed('/rest/v1/rpc/flat_clicker_say', { body: { body: text } }); busy = false; sync(); }
    catch (e) { G.say(friendly(e), 'bad'); }
  };
  /* world boss: send my damage, get back everyone's */
  G.raid = async hits => {
    try { const r = await authed('/rest/v1/rpc/flat_clicker_raid', { body: { hits } }); G.raidMsg = ''; return r; }
    catch (e) { if (e.status === 404) G.raidMsg = 'World bosses need the newest flat-clicker/setup.sql run in Supabase.'; throw e; }
  };
  G.changed = () => push();
  async function start() {
    await pickSave();
    G.online(true); G.name(A.user); label();
    G.say('You are online as ' + A.user + '. Other players here are real people.', 'sys');
    G.raid(0).then(G.raidState).catch(() => {});
    sync(); push(); setTimeout(() => { loadedAt = 0; if (document.getElementById('me').classList.contains('on')) scores(); }, 1200); clearInterval(timer);
    timer = setInterval(() => { sync(); if (Date.now() - savedAt > 45000) push(); }, 5000);
  }
  function stop(msg) { clearInterval(timer); ready = false; clear(); last = 0; G.online(false); G.note('Saved in this browser.'); label(); if (msg) G.say(msg, 'bad'); }

  /* ---------- login box ---------- */
  document.head.append(el('style', { textContent:
    '#fcd{border:1px solid #6b6b6b;border-radius:8px;background:#1c1c1c;color:#fff;padding:18px;width:min(340px,calc(100vw - 32px));font:400 16px/1.4 "Courier New",monospace}#fcd::backdrop{background:#000a}' +
    '#fcd h2{margin:0 0 6px;font-size:20px;color:#ffff45}#fcd p{margin:0 0 12px;font-size:14px;color:#c6c6c6}#fcd label{display:block;margin-bottom:10px;font-size:14px}#fcd input{display:block;width:100%;min-height:44px;margin-top:4px;padding:6px 10px;border:1px solid #6b6b6b;border-radius:4px;background:#fff;color:#111;font:400 16px Arial,sans-serif}' +
    '#fcd button{min-height:44px;width:100%;margin-top:8px;border:1px solid #6b6b6b;border-radius:5px;background:#2b2b2b;color:#fff;font:700 16px "Courier New",monospace}#fcd .go{background:#2f7d2b;border-color:#6fcf5a}#fcd .msg{color:#ff8a7a;min-height:20px;margin:8px 0 0}' +
    '.board ol{list-style:none;margin:0 0 12px;padding:0}.board li{display:grid;grid-template-columns:34px minmax(0,1fr) auto;gap:6px;padding:5px 8px;font-size:16px}.board li:nth-child(odd){background:#e0e0e0}.board li.me{background:#bfe5ad}.board li b{font-family:"Courier New",monospace}.board [aria-pressed=true]{background:#2f7d2b;color:#fff}#hsd{border:0;border-radius:8px;background:#fcebd9;color:#111;padding:14px;width:min(420px,calc(100vw - 24px));max-height:calc(100dvh - 40px);overflow:auto}#hsd::backdrop{background:#000a}#hsd h2{margin:0 0 8px}#hsd .board .btn{margin:0 6px 6px 0}#hsd ol{margin-top:6px}#hsd>.btn{width:100%}#bar{gap:clamp(10px,1.6vw,36px)}#bar>*{flex:none}#bar #fchs{margin-left:auto;color:#ffff45}#bar #fclog{margin-left:0}@media(max-width:1600px){#bar #tm{display:none}}@media(max-width:1200px){#bar #pl{display:none}}@media(max-width:1260px){#bar a:nth-of-type(2){display:none}}@media(max-width:860px){#bar a{display:none}}@media(max-width:780px){#bar #who{display:none}}#fchp{display:none}@media(max-width:640px){#fchp{display:block;position:absolute;z-index:3;left:12px;top:74px;padding:9px 7px;border:1px solid #6b6b6b;border-radius:3px;background:#000a;color:#fff;font:700 14px "Courier New",monospace}}' }));
  let mode = 'login';
  const user = el('input', { id: 'fcu', autocomplete: 'username', maxLength: 20, required: true }), pass = el('input', { id: 'fcp', type: 'password', maxLength: 72, required: true });
  const title = el('h2'), go = el('button', { className: 'go', type: 'submit' }), swap = el('button', { type: 'button' }), msg = el('p', { className: 'msg' });
  msg.setAttribute('role', 'status');
  const form = el('form', {}, title, el('p', { textContent: 'Uses your Idle MMO login. Your save follows you, and you can see and talk to other players.' }),
    el('label', { textContent: 'Username' }, user), el('label', { textContent: 'Password' }, pass), go, swap, el('button', { type: 'button', textContent: 'Close', onclick: () => box.close() }), msg);
  const box = el('dialog', { id: 'fcd' }, form); document.body.append(box);
  function setMode(m) { mode = m; title.textContent = m === 'login' ? 'Log in' : 'Create account'; go.textContent = title.textContent; swap.textContent = m === 'login' ? 'I need an account' : 'I already have an account'; pass.autocomplete = m === 'login' ? 'current-password' : 'new-password'; msg.textContent = ''; }
  swap.onclick = () => setMode(mode === 'login' ? 'register' : 'login');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const u = user.value.trim(), p = pass.value;
    if (!/^[A-Za-z0-9_]{3,20}$/.test(u)) { msg.textContent = 'Username: 3-20 letters, numbers or _.'; return; }
    if (mode === 'register' && p.length < 8) { msg.textContent = 'Password must be at least 8 characters.'; return; }
    go.disabled = true; msg.textContent = 'One moment...';
    try {
      const s = mode === 'register' ? await http('/auth/v1/signup', { body: { email: fakeEmail(u), password: p, data: { username: u } } })
        : await http('/auth/v1/token?grant_type=password', { body: { email: fakeEmail(u), password: p } });
      if (!s || !s.access_token) throw new Error('Could not log in. Try again.');
      store(s); pass.value = ''; await start(); box.close();
    } catch (err) { msg.textContent = friendly(err); if (A.refresh && !G.on) clear(); }
    go.disabled = false;
  });
  async function toggle() {
    if (!A.user) { setMode('login'); box.showModal(); user.focus(); return; }
    await push();
    const t = A.token; stop(); G.say('Logged out. You can keep playing in this browser.', 'sys');
    if (t) http('/auth/v1/logout?scope=local', { token: t }).catch(() => {});
  }
  const b1 = el('button', { id: 'fclog', onclick: toggle }), b2 = el('button', { className: 'btn big', onclick: toggle }), who = el('p');
  document.getElementById('snd2').before(b1); document.getElementById('snd2').style.marginLeft = '0';
  function label() { const on = !!A.user && G.on; b1.textContent = on ? 'Log out' : 'Log in'; b2.textContent = on ? 'Log out' : 'Log in or sign up'; who.textContent = on ? 'You are logged in as ' + A.user + '.' : 'Log in to save to your account, chat and play with other people.'; }

  /* ---------- hiscores ---------- */
  const list = el('ol'), kinds = [['level', 'Level'], ['coins', 'Coins'], ['bosses', 'Bosses'], ['quests', 'Quests'], ['mine', 'Ore rush'], ['cook', 'Kitchen rush'], ['raids', 'World bosses']]; let kind = 'level', loadedAt = 0;
  const btns = kinds.map(([k, t]) => el('button', { className: 'btn', textContent: t, onclick: () => { kind = k; scores(); } }));
  const short = n => { n = +n || 0; if (n < 1e4) return Math.floor(n).toLocaleString(); const u = ['', 'k', 'M', 'B', 'T', 'Qa', 'Qi', 'Sx', 'Sp', 'Oc', 'No', 'Dc'], e = Math.floor(Math.log10(n) / 3 + 1e-9); return e < u.length ? (n / 10 ** (e * 3)).toFixed(2) + u[e] : n.toExponential(2); };
  async function scores() {
    loadedAt = Date.now(); btns.forEach((b, i) => b.setAttribute('aria-pressed', String(kinds[i][0] === kind)));
    try {
      const want = kind, rows = await http('/rest/v1/rpc/flat_clicker_hiscores', { body: { kind } });
      if (want !== kind) return;
      if (['mine', 'cook', 'raids'].includes(kind) && rows.length && rows[0].kind !== kind) throw new Error('This board needs the newest flat-clicker/setup.sql run in Supabase.');
      list.replaceChildren(...rows.map((r, i) => el('li', { className: r.name === A.user ? 'me' : '' }, el('b', { textContent: i + 1 }), el('span', { textContent: r.name }), el('b', { textContent: short(r.score) }))));
      if (!rows.length) list.replaceChildren(el('li', { textContent: ['mine', 'cook', 'raids'].includes(kind) ? 'No scores yet. Log in, then play it from the Quests tab.' : 'Nobody yet. Log in to be the first.' }));
    } catch (e) { list.replaceChildren(el('li', { textContent: friendly(e) })); }
  }
  const board = el('div', { className: 'board' }, el('h2', { textContent: 'Hiscores' }), ...btns, list);
  document.getElementById('me').prepend(el('div', { id: 'hs' }, el('h2', { textContent: 'Account' }), who, b2, board));
  /* the same board also opens from the top bar, so new players can see it before the Log tab exists */
  const home = document.getElementById('hs'), hx = el('button', { className: 'btn big', textContent: 'Close', onclick: () => hd.close() }), hd = el('dialog', { id: 'hsd' }, hx);
  hd.setAttribute('aria-label', 'Hiscores'); document.body.append(hd);
  hd.addEventListener('close', () => home.append(board)); hd.addEventListener('click', e => { if (e.target === hd) hd.close(); });
  const show = () => { hd.prepend(board); hd.showModal(); scores(); };
  b1.before(el('button', { id: 'fchs', textContent: 'Hiscores', onclick: show }));
  /* phones have no top bar, so it sits under Next map there */
  const ph = el('button', { id: 'fchp', textContent: 'Hiscores', onclick: show }); ph.addEventListener('pointerdown', e => e.stopPropagation()); document.getElementById('world').append(ph);
  document.getElementById('t-me').addEventListener('click', () => { if (Date.now() - loadedAt > 15000) scores(); });

  addEventListener('visibilitychange', () => { if (document.hidden) push(true); else if (G.on) sync(); });
  label();
  A.refresh = ls.get(RT);
  if (A.refresh) ensure().then(async () => { if (!A.uid) { const u = await http('/auth/v1/user', { method: 'GET', token: A.token }); A.uid = u.id; A.user = (u.user_metadata && u.user_metadata.username) || 'player'; } await start(); })
    .catch(e => { if (e.status !== 401) G.say(friendly(e) + ' Playing offline for now.', 'bad'); G.online(false); label(); });
})();
