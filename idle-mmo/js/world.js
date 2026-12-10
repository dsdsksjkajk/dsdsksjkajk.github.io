'use strict';
/* =====================================================================
   World view (walkable map), HUD, account + cloud-save client, startup.
   ===================================================================== */
const WORKERS = [
  ['auto_chopper', '#8b5a2b', 2 * CELL, 5 * CELL + 14], ['auto_miner', '#8a8a92', 24 * CELL, 5 * CELL + 14],
  ['auto_fisher', '#3b8fd9', 2 * CELL, 12 * CELL + 14], ['auto_scavenger', '#b3322b', 20 * CELL, 12 * CELL + 14],
];
const WALK_SPEED = 150;
const IS_TOUCH = (typeof window !== 'undefined') && ((window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || /[?&]touch=1/.test(location.search));
const MOVE_KEYS = ['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'];

class WorldView {
  constructor(cv) {
    this.cv = cv; this.ctx = cv.getContext('2d'); this.T = buildTerrain();
    this.px = 15 * CELL; this.py = 10 * CELL; this.keys = new Set(); this.frame = 0; this.last = performance.now();
    this.joy = { x: 0, y: 0 }; this.touchUi = null; this.floats = []; this.flameCol = []; this.moving = false; this.face = 1; this.station = null; this.hudSig = null; this.scale = 1; this.staticCv = null;
    this.resize();
    window.addEventListener('resize', () => this.resize());
    document.addEventListener('fullscreenchange', () => setTimeout(() => this.resize(), 50));
    document.addEventListener('keydown', e => this.keyDown(e));
    document.addEventListener('keyup', e => this.keys.delete(keyName(e)));
    window.addEventListener('blur', () => this.keys.clear());
    UI.pop = (text, color) => this.floats.push({ x: this.px, y: this.py - 40, text: String(text), color: color || '#ffd75e', t0: performance.now() });
    requestAnimationFrame(t => this.loop(t));
  }
  resize() {
    const rect = this.cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    const cw = Math.max(320, Math.round(rect.width * dpr)), ch = Math.round(cw * WH / WW);
    if (this.staticCv && this.cv.width === cw) return;
    this.cv.width = cw; this.cv.height = ch; this.scale = cw / WW;
    this.staticCv = document.createElement('canvas'); this.staticCv.width = cw; this.staticCv.height = ch;
    const sctx = this.staticCv.getContext('2d');
    if (!this.art) this.art = buildWorldArt(this.T);
    sctx.drawImage(upscaleTo(this.art.cv, cw, ch), 0, 0);
    sctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    for (const [text, lx, ly] of this.art.labels) artLabel(sctx, lx, ly, text);
    const vg = sctx.createRadialGradient(WW / 2, WH / 2, WH * 0.42, WW / 2, WH / 2, WW * 0.66); vg.addColorStop(0, 'rgba(255,236,190,0.05)'); vg.addColorStop(1, 'rgba(10,20,10,0.34)');
    sctx.fillStyle = vg; sctx.fillRect(0, 0, WW, WH);
    this.dyn = this.art.dyn; this.buildMinimap();
    this.render();
  }
  buildMinimap() {
    const mm = $('minimap'); if (!mm) return;
    const b = mkCanvas(mm.width, mm.height), c = b.getContext('2d'), k = mm.width / WW; c.imageSmoothingEnabled = true; c.drawImage(this.art.cv, 0, 0, mm.width, mm.height);
    c.fillStyle = 'rgba(0,0,0,0.12)'; c.fillRect(0, 0, mm.width, mm.height); this.mmBase = b; this.mmK = k;
  }
  drawMinimap() {
    const mm = $('minimap'); if (!mm || !this.mmBase) return; const c = mm.getContext('2d'), k = this.mmK, t = performance.now() / 1000;
    c.drawImage(this.mmBase, 0, 0);
    const mark = (sid, col) => { const r = this.T.rects[sid]; c.fillStyle = col; c.fillRect(Math.round((r[0] + r[2]) / 2 * k) - 2, Math.round((r[1] + r[3]) / 2 * k) - 2, 5, 5); c.strokeStyle = '#000'; c.lineWidth = 1; c.strokeRect(Math.round((r[0] + r[2]) / 2 * k) - 2.5, Math.round((r[1] + r[3]) / 2 * k) - 2.5, 5, 5); };
    if (P.quests.some(q => q.done) && Math.sin(t * 5) > -0.3) mark('quests', '#ffd23f');
    if (this.bossReady() && Math.sin(t * 5) > -0.3) mark('boss', '#ff4d4d');
    const x = this.px * k, y = this.py * k; c.fillStyle = 'rgba(255,255,255,' + (0.3 + 0.2 * Math.sin(t * 4)) + ')'; c.beginPath(); c.arc(x, y, 5, 0, 7); c.fill();
    c.fillStyle = '#fff'; c.strokeStyle = '#000'; c.lineWidth = 1.5; c.beginPath(); c.arc(x, y, 2.6, 0, 7); c.fill(); c.stroke();
  }
  keyDown(e) {
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = keyName(e);
    if (k === 'f11') { e.preventDefault(); toggleFullscreen(); return; }
    if (modalOpen()) { if (k === 'escape' && UI.panel) { e.preventDefault(); UI.panel.close(); } return; }
    if (MOVE_KEYS.includes(k) || k === ' ' || k === 'enter') e.preventDefault();
    const li = D.LOADOUT_KEYS.indexOf(k);
    if (li >= 0) { quickLoadout(li); return; }
    if (k === 'f') { quickEat(); return; }
    this.keys.add(k);
    if (k === 'e' || k === ' ' || k === 'enter') this.interact();
    else if (k === 'i' || k === 'b') openBag();
    else if (k === 'c') openStats();
    else if (k === 'escape') openMenu();
  }
  blockedAt(x, y) {
    for (const [cx, cy] of [[x - 9, y - 6], [x + 9, y - 6], [x - 9, y + 8], [x + 9, y + 8]]) {
      const tx = Math.floor(cx / CELL), ty = Math.floor(cy / CELL);
      if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS || this.T.solid[ty][tx]) return true;
    }
    return false;
  }
  move(dt) {
    const k = this.keys, j = this.joy, jm = Math.hypot(j.x, j.y);
    let dx = ((k.has('d') || k.has('arrowright')) ? 1 : 0) - ((k.has('a') || k.has('arrowleft')) ? 1 : 0);
    let dy = ((k.has('s') || k.has('arrowdown')) ? 1 : 0) - ((k.has('w') || k.has('arrowup')) ? 1 : 0);
    let power = 1;
    if (!dx && !dy && jm > 0.2) { dx = j.x; dy = j.y; power = Math.min(1, jm); }   /* analog touch stick */
    if (!dx && !dy) { this.moving = false; return; }
    this.moving = true; if (dx) this.face = dx > 0 ? 1 : -1;
    const norm = Math.hypot(dx, dy), step = WALK_SPEED * dt * power;
    const nx = this.px + dx / norm * step, ny = this.py + dy / norm * step;
    if (!this.blockedAt(nx, this.py)) this.px = nx;
    if (!this.blockedAt(this.px, ny)) this.py = ny;
  }
  nearestStation() {
    let best = null, bd = 1e9;
    for (const [sid, label] of D.STATIONS) {
      const [x0, y0, x1, y1] = this.T.rects[sid];
      if (this.px >= x0 - 36 && this.px <= x1 + 36 && this.py >= y0 - 36 && this.py <= y1 + 36) {
        const d = Math.hypot(this.px - (x0 + x1) / 2, this.py - (y0 + y1) / 2);
        if (d < bd) { best = [sid, label]; bd = d; }
      }
    }
    return best;
  }
  interact() { const st = this.nearestStation(); if (st) STATION_ACTIONS[st[0]](); }
  loop(t) {
    const dt = Math.min(0.08, (t - this.last) / 1000); this.last = t; this.frame++;
    if (modalOpen()) { this.keys.clear(); this.joy = { x: 0, y: 0 }; }
    else { this.move(dt); this.render(); }
    this.updatePrompt(); this.updateTouch();
    requestAnimationFrame(tt => this.loop(tt));
  }
  render() {
    const c = this.ctx, pen = new Pen(c), f = this.frame, ts = f * 0.033, d = this.dyn;
    c.setTransform(1, 0, 0, 1, 0, 0); c.drawImage(this.staticCv, 0, 0);
    c.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    c.imageSmoothingEnabled = false;
    for (const [x, y, ph] of d.flames) { const fr = flameFrames()[(Math.floor(f / 5) + Math.round(ph * 3)) % 3]; c.drawImage(fr, Math.round(x - 4 * PXS), Math.round(y - 10 * PXS), fr.width * PXS, fr.height * PXS); }
    for (const [x, y] of d.waves) { const off = Math.sin(ts * 1.6 + x) * 4, a = 0.35 + 0.3 * Math.sin(ts * 2 + y); c.fillStyle = `rgba(230,248,255,${a})`; c.fillRect(Math.round((x + off) / 2) * 2, Math.round(y / 2) * 2, 10, 2); c.fillRect(Math.round((x + off) / 2) * 2 + 4, Math.round(y / 2) * 2 + 2, 6, 2); }
    for (const [x, y, ph, col] of d.bubbles) { const k = ((ts * 0.55) + ph) % 1, by = y - k * 26, bx = x + Math.sin(k * 9 + ph * 5) * 3, r = 1.5 + k * 1.6; c.globalAlpha = 0.85 * (1 - k * 0.8); c.fillStyle = col; c.beginPath(); c.arc(bx, by, r, 0, 7); c.fill(); c.globalAlpha = 1; }
    for (const [x, y, ph] of d.sparks) { const t = (ts * 0.7 + ph) % 3; if (t < 0.25) { c.fillStyle = '#fff6c0'; c.fillRect(Math.round(x), Math.round(y - 4), 2, 2); c.fillRect(Math.round(x) - 2, Math.round(y - 3), 6, 0.8); c.fillRect(Math.round(x) + 0.6, Math.round(y - 6), 0.8, 6); } }
    if (d.crystal) {
      const [x, y] = d.crystal, glow = (Math.sin(ts * 2.5) + 1) / 2, ready = totalLevels() >= ascendRequirement(), cs = crystalSprite(ready), cy = y - 6 + Math.sin(ts * 2) * 2;
      c.fillStyle = ready ? `rgba(220,170,255,${0.1 + glow * 0.18})` : `rgba(170,110,255,${0.05 + glow * 0.08})`; c.beginPath(); c.ellipse(x + 32, cy + 30, 30, 36, 0, 0, 7); c.fill();
      c.drawImage(cs, Math.round(x + 32 - cs.width), Math.round(cy), cs.width * PXS, cs.height * PXS);
    }
    const patch = P.farm_patch;
    if (patch.crop !== 'None' && d.farm) {
      const [x, y, w, h] = d.farm, ready = now() >= patch.ready_at, dragon = patch.crop === 'Dragon Scale', cs = cropSprite(ready ? (dragon ? 'dragon' : 'golden') : 'sprout');
      for (let j = 1; j < 5; j++) for (let i = 0; i < 6; i++) {
        const sx = x + 16 + i * 20, sy = y + j * h / 5 - 4;
        c.drawImage(cs, Math.round(sx - cs.width), Math.round(sy + 6 - cs.height * PXS), cs.width * PXS, cs.height * PXS);
      }
    }
    for (const [key, color, bx, by] of WORKERS) {
      const n = Math.min(5, P.automation[key] || 0);
      for (let i = 0; i < n; i++) { const wx = bx + i * 28 + 10 + Math.sin(ts * 3 + i * 1.7) * 6, ws = workerSprite(color, Math.floor(f / 8 + i) % 2); c.fillStyle = 'rgba(8,24,12,0.3)'; c.beginPath(); c.ellipse(wx, by + 6, 8, 3, 0, 0, 7); c.fill(); c.drawImage(ws, Math.round(wx - ws.width), Math.round(by + 6 - ws.height * PXS), ws.width * PXS, ws.height * PXS); }
    }
    const bob = Math.sin(ts * 6) * 3;
    if (d.qmark && P.quests.some(q => q.done)) artBang(c, d.qmark[0], d.qmark[1] + bob, '#ffd23f');
    if (d.bmark && this.bossReady()) artBang(c, d.bmark[0], d.bmark[1] + bob, '#ff4d4d');
    c.fillStyle = 'rgba(8,24,12,0.32)'; c.beginPath(); c.ellipse(this.px, this.py + 7, 11, 4, 0, 0, 7); c.fill();
    if (this.frame % 3 === 0) this.drawMinimap();
    blitHero(c, heroGear(), this.px, this.py + 8, 0.5, this.moving ? Math.floor(f / 5) % 4 : -1, this.face < 0);
    const tn = performance.now();
    this.floats = this.floats.filter(q => tn - q.t0 < 1100);
    for (const q of this.floats) { const k = (tn - q.t0) / 1100; c.globalAlpha = 1 - k * k; pen.T(q.x, q.y - k * 40, q.text, q.color, 14); c.globalAlpha = 1; }
  }
  bossReady() { const lvl = fightLevel(), t = now(); return Object.entries(D.BOSSES).some(([i, b]) => lvl >= b.req && (P.boss_cd[i] || 0) <= t); }
  updatePrompt() {
    const st = modalOpen() ? null : this.nearestStation(), key = st ? st[0] : null;
    if (key === this.station) return;
    this.station = key; const el = $('prompt');
    el.hidden = !st; if (st) el.replaceChildren(h('kbd', {}, 'E'), st[1]);
    if (this.touchUi) { this.touchUi.use.hidden = !st; this.touchUi.use.textContent = st ? `Use ${st[1]}` : ''; }
  }
  updateTouch() {
    const t = this.touchUi; if (!t) return;
    const open = modalOpen(); if (t.root.hidden !== open) { t.root.hidden = open; document.body.classList.toggle('modal-open', open); if (open) t.reset(); }
  }
}

/* ---------------- touch controls (phones / tablets) ---------------- */
function setupTouch(world) {
  const root = $('touch'), joy = $('joy'), knob = joy.firstElementChild, use = $('btn-use'), R = 46;
  document.body.classList.add('touch'); root.hidden = false;
  let id = null, cx = 0, cy = 0;
  const setKnob = (dx, dy) => { knob.style.transform = `translate(${dx}px,${dy}px)`; };
  const reset = () => { id = null; setKnob(0, 0); world.joy = { x: 0, y: 0 }; };
  const upd = e => {
    let dx = e.clientX - cx, dy = e.clientY - cy; const d = Math.hypot(dx, dy);
    if (d > R) { dx = dx / d * R; dy = dy / d * R; }
    setKnob(dx, dy); world.joy = { x: dx / R, y: dy / R };
  };
  joy.addEventListener('pointerdown', e => {
    e.preventDefault(); id = e.pointerId;
    try { joy.setPointerCapture(id); } catch (err) { /* not fatal */ }
    const r = joy.getBoundingClientRect(); cx = r.left + r.width / 2; cy = r.top + r.height / 2; upd(e);
  });
  joy.addEventListener('pointermove', e => { if (e.pointerId === id) upd(e); });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) joy.addEventListener(ev, e => { if (e.pointerId === id) reset(); });
  use.addEventListener('pointerdown', e => { e.preventDefault(); world.interact(); });
  world.touchUi = { root, use, reset };
}

/* ---------------- HUD (HTML overlay) ---------------- */
let hudSig = null, portraitSig = '';
function bestFood() {
  const foods = Object.entries(P.inventory).filter(([id, n]) => n > 0 && D.ITEMS[id] && D.ITEMS[id].heal).map(([id]) => id).sort((x, y) => D.ITEMS[x].heal - D.ITEMS[y].heal);
  if (!foods.length) return null;
  const miss = P.max_hp - P.hp, fit = foods.find(id => D.ITEMS[id].heal * 0.8 >= miss);
  return fit || foods[foods.length - 1];
}
function quickEat() {
  if (modalOpen()) return;
  const id = bestFood();
  if (!id) { say('You have no food to eat.', BAD); updateHud(true); return; }
  if (P.hp >= P.max_hp && P.hunger >= 100) { say('You are already full.', INFO); updateHud(true); return; }
  actEat(id); afterAction(); updateHud(true);
}
function quickLoadout(i) {
  if (modalOpen() || !P.loadouts[i]) return;
  if (applyLoadout(i)) { afterAction(); updateHud(true); }
}
function updateHud(force) {
  if (!P) return;
  const pres = P.prestige, lvl = fightLevel(), t = now(), badges = [];
  const rq = P.quests.filter(q => q.done).length;
  if (rq) badges.push(['quest', `${rq} quest${rq > 1 ? 's' : ''} ready`, '#e0b44a']);
  if (Object.entries(D.BOSSES).some(([i, b]) => lvl >= b.req && (P.boss_cd[i] || 0) <= t)) badges.push(['skull', 'Boss ready', '#d04848']);
  if (totalLevels() >= ascendRequirement()) badges.push(['star', 'Can ASCEND', '#b44dff']);
  const buffs = [];
  for (const [pid, def] of Object.entries(D.POTIONS)) if (def.buff && buffActive(def.buff)) buffs.push([pid, Math.ceil((P.active_buffs[def.buff] || 0) - t)]);
  const food = bestFood(), foodCnt = Object.entries(P.inventory).reduce((a, [id, n]) => a + (n > 0 && D.ITEMS[id] && D.ITEMS[id].heal ? n : 0), 0);
  const gear = heroGear(), gsig = [gear.armor, gear.weapon, gear.ranged].join();
  const lo = D.LOADOUT_KEYS.map((k, i) => { const l = P.loadouts[i]; return [k, l ? l.weapon || '' : null, loadoutMatches(l)]; });
  const recent = LOG.filter(m => t - m[0] < 9).slice(-4);
  const sig = JSON.stringify([P.hp, P.max_hp, P.hunger, P.gold, pres.ap, lvl, badges, buffs, foodCnt, !!food, gsig, lo, P.quests.map(q => [q.progress, q.target, q.done, q.text]), recent.map(m => [m[1], m[2]]), UI.saveState, modalOpen()]);
  if (sig === hudSig && !force) return;
  hudSig = sig;
  document.body.classList.toggle('modal-open', modalOpen());
  $('hp-fill').style.width = Math.max(0, Math.min(100, P.hp / Math.max(1, P.max_hp) * 100)) + '%';
  $('hp-text').textContent = `${Math.trunc(P.hp)} / ${P.max_hp}`;
  $('hg-fill').style.width = Math.max(0, Math.min(100, P.hunger)) + '%';
  $('hg-text').textContent = `${Math.trunc(P.hunger)}`;
  $('gold').textContent = fmt(P.gold);
  $('ap').textContent = (pres.count || pres.ap) ? `AP ${pres.ap}` : '';
  $('lvl').textContent = lvl;
  if (portraitSig !== gsig) { portraitSig = gsig; paintPortrait($('portrait'), gear); }
  $('notes').replaceChildren(...badges.map(([ic, text, col]) => { const d = h('div', { class: 'badge' }, h('img', { src: uiIcon(ic), alt: '' }), text); d.style.setProperty('--bc', col); return d; }));
  $('buffs').replaceChildren(...buffs.map(([pid, left]) => h('div', { class: 'buff', title: D.POTIONS[pid].name + ' - ' + D.POTIONS[pid].desc }, h('img', { src: iconURL(pid), alt: '' }), h('b', {}, left >= 60 ? Math.floor(left / 60) + 'm' + String(left % 60).padStart(2, '0') : left + 's'))));
  $('tracker').replaceChildren(...P.quests.slice(0, 3).map(q => h('div', { class: 'tq' + (q.done ? ' done' : '') }, q.done ? 'Ready: ' + q.text : q.text, h('div', { class: 'tb' }, h('i', { style: { width: Math.min(100, q.progress / Math.max(1, q.target) * 100) + '%' } })))));
  $('eat-cnt').textContent = foodCnt || ''; $('btn-eat').classList.toggle('empty', !foodCnt);
  $('loadouts').replaceChildren(...lo.map(([k, wp, on], i) => { const b = h('button', { class: 'slot' + (on ? ' on' : '') + (wp === null ? ' empty' : ''), title: wp === null ? `Loadout ${k} (empty) - save one in the Backpack` : `Loadout ${k}`, onclick: ev => { ev.currentTarget.blur(); quickLoadout(i); } }, h('img', { src: wp ? iconURL(wp) : uiIcon('slot') || '', alt: '' }), h('kbd', {}, k)); return b; }));
  $('savestate').textContent = UI.saveState || '';
  $('log').replaceChildren(...recent.map(m => h('div', { style: { color: m[2] } }, m[1])));
}

/* ---------------- fullscreen ---------------- */
function toggleFullscreen() {
  const el = $('wrap');
  if (document.fullscreenElement) document.exitFullscreen();
  else if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
}

/* ---------------- account / cloud save ---------------- */
const Net = {
  csrf: '', user: null, rev: 0, saving: false, locked: false,
  uid: null, token: null, refresh: null, expires: 0, serverDelta: null,
  cfg() {
    const c = (typeof window !== 'undefined' && window.IDLE_CONFIG) || {};
    if (!c.url || !c.anonKey || /YOUR-PROJECT|YOUR_ANON/.test(c.url + c.anonKey)) {
      const err = new Error('The game server is not set up yet. Fill in js/config.js (see SETUP.md).'); err.status = 0; throw err;
    }
    return c;
  },
  fakeEmail(name) { return 'u_' + name.toLowerCase() + '@dsdsksjkajk.github.io'; },
  store(session) {
    this.token = session.access_token; this.refresh = session.refresh_token;
    this.expires = Date.now() + (session.expires_in || 3600) * 1000;
    this.uid = session.user && session.user.id;
    try { localStorage.setItem('idlemmo_rt', this.refresh); } catch (e) { /* ignore */ }
  },
  clear() {
    this.token = this.refresh = this.uid = null; this.expires = 0;
    try { localStorage.removeItem('idlemmo_rt'); } catch (e) { /* ignore */ }
  },
  async http(path, opts) {
    const c = this.cfg(); opts = opts || {};
    const headers = Object.assign({ apikey: c.anonKey, 'Content-Type': 'application/json',
      Authorization: 'Bearer ' + (opts.token || c.anonKey) }, opts.headers || {});
    let r, j = null;
    try { r = await fetch(c.url.replace(/\/$/, '') + path, { method: opts.method || 'GET', headers, keepalive: !!opts.keepalive, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }); }
    catch (e) { const err = new Error('Cannot reach the server. Check your connection.'); err.status = 0; throw err; }
    try { const t = await r.text(); j = t ? JSON.parse(t) : null; } catch (e) { j = null; }
    try { const d = r.headers.get('date'); if (d) this.serverDelta = (Date.parse(d) - Date.now()) / 1000; } catch (e) { /* ignore */ }
    if (!r.ok) {
      const msg = (j && (j.msg || j.error_description || j.message || j.error)) || ('HTTP ' + r.status);
      const err = new Error(String(msg)); err.status = r.status; err.data = j; throw err;
    }
    return j;
  },
  async ensureToken() {
    if (!this.refresh) { const e = new Error('Not logged in.'); e.status = 401; throw e; }
    if (this.token && Date.now() < this.expires - 60000) return;
    try { this.store(await this.http('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: this.refresh } })); }
    catch (e) { if (e.status === 400 || e.status === 401) { this.clear(); e.status = 401; } throw e; }
  },
  async loadRow() {
    const rows = await this.http('/rest/v1/saves?select=rev,data&user_id=eq.' + this.uid, { token: this.token });
    if (rows && rows[0]) return rows[0];
    try { await this.http('/rest/v1/saves', { method: 'POST', token: this.token, headers: { Prefer: 'return=minimal' }, body: { user_id: this.uid, data: {}, rev: 0 } }); }
    catch (e) { if (e.status !== 409) throw e; }
    return { rev: 0, data: {} };
  },
  async session(sess, name) {
    this.store(sess); this.user = name || (sess.user && sess.user.user_metadata && sess.user.user_metadata.username) || 'player';
    const row = await this.loadRow();
    return { user: this.user, save: row, server_time: Date.now() / 1000 + (this.serverDelta || 0) };
  },
  friendly(e) {
    const m = (e.message || '').toLowerCase();
    if (/already (registered|been registered)|already exists/.test(m)) return 'That username is already taken.';
    if (/invalid login|invalid credentials/.test(m)) return 'Wrong username or password.';
    if (/rate limit|too many/.test(m)) return 'Too many attempts. Wait a minute and try again.';
    if (/signups? (not allowed|disabled)/.test(m)) return 'New accounts are currently disabled.';
    return e.message;
  },
  async call(action, body) {
    body = body || {};
    try {
      if (action === 'register' || action === 'login') {
        const email = this.fakeEmail(body.username);
        let sess;
        if (action === 'register') {
          sess = await this.http('/auth/v1/signup', { method: 'POST', body: { email, password: body.password, data: { username: body.username } } });
          if (!sess || !sess.access_token) {
            const e = new Error('Account created but the project still requires e-mail confirmation. Turn off "Confirm email" in Supabase (see SETUP.md).'); e.status = 0; throw e;
          }
        } else sess = await this.http('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password: body.password } });
        const r = await this.session(sess, body.username);
        return r;
      }
      if (action === 'me') {
        let rt = null; try { rt = localStorage.getItem('idlemmo_rt'); } catch (e) { /* ignore */ }
        if (!rt) return { user: null };
        this.refresh = rt;
        try { await this.ensureToken(); } catch (e) { if (e.status === 401) return { user: null }; throw e; }
        const u = await this.http('/auth/v1/user', { token: this.token });
        this.uid = u.id; this.user = (u.user_metadata && u.user_metadata.username) || 'player';
        const row = await this.loadRow();
        return { user: this.user, save: row, server_time: Date.now() / 1000 + (this.serverDelta || 0) };
      }
      if (action === 'save') {
        await this.ensureToken();
        const rows = await this.http('/rest/v1/saves?user_id=eq.' + this.uid + '&rev=eq.' + body.rev, {
          method: 'PATCH', token: this.token, keepalive: !!(arguments[2] && arguments[2].keepalive), headers: { Prefer: 'return=representation' },
          body: { data: body.data, rev: body.rev + 1, updated_at: new Date().toISOString() } });
        if (!rows || !rows.length) { const e = new Error('Save conflict'); e.status = 409; throw e; }
        return { rev: rows[0].rev };
      }
      if (action === 'change_password') {
        if (!body['new'] || body['new'].length < 8) throw new Error('New password must be at least 8 characters.');
        await this.http('/auth/v1/token?grant_type=password', { method: 'POST', body: { email: this.fakeEmail(this.user), password: body.old } });
        await this.ensureToken();
        await this.http('/auth/v1/user', { method: 'PUT', token: this.token, body: { password: body['new'] } });
        return { ok: true };
      }
      if (action === 'logout') {
        try { if (this.token) await this.http('/auth/v1/logout', { method: 'POST', token: this.token }); } catch (e) { /* ignore */ }
        this.clear(); return { ok: true };
      }
      throw new Error('Unknown action ' + action);
    } catch (e) {
      if (e.status !== 409 && e.status !== 401) e.message = this.friendly(e);
      throw e;
    }
  },
};
UI.saveState = '';
async function saveNow(opts) {
  if (Net.saving || Net.locked || !P) return;
  Net.saving = true; UI.dirty = false; UI.saveState = 'Saving...';
  try {
    const r = await Net.call('save', { data: P, rev: Net.rev }, opts && opts.keepalive ? { keepalive: true } : null);
    Net.rev = r.rev; UI.saveState = 'Saved';
  } catch (e) {
    UI.dirty = true;
    if (e.status === 409) { Net.locked = true; fatal('Your account was changed somewhere else', 'This game is open in another tab or on another device, and that copy saved newer progress. Reload to continue with the latest save.'); }
    else if (e.status === 401) { Net.locked = true; fatal('You were logged out', 'Your session expired. Reload the page and log in again. (Progress up to the last successful save is kept.)'); }
    else UI.saveState = 'Save failed - retrying';
  } finally { Net.saving = false; }
}
function fatal(title, text) {
  const box = $('fatal'); box.hidden = false;
  box.replaceChildren(h('div', { class: 'card' }, h('h2', {}, title), h('p', {}, text), h('button', { onclick: () => location.reload() }, 'Reload')));
}
function applyAuth(r) {
  Net.user = r.user; Net.rev = r.save ? r.save.rev : 0; Net.locked = false;
  timeOffset = (r.server_time || Date.now() / 1000) - Date.now() / 1000;
  loadPlayer(r.save && r.save.data && Object.keys(r.save.data).length ? r.save.data : null);
}
function exportSave() {
  const blob = new Blob([JSON.stringify(P, null, 2)], { type: 'application/json' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `idle_mmo_${Net.user}.json` }); document.body.append(a); a.click(); a.remove();
  return null;
}
function importSave() {
  const inp = h('input', { type: 'file', accept: '.json,application/json' });
  inp.addEventListener('change', async () => {
    const f = inp.files[0]; if (!f) return;
    try {
      const obj = JSON.parse(await f.text());
      if (!obj || typeof obj !== 'object' || !obj.xp || !obj.inventory) throw new Error('not an Idle MMO save');
      if (!window.confirm('Replace your current progress on this account with this file?')) return;
      loadPlayer(obj); afterAction(); await saveNow(); say('Save imported!', GOOD);
      if (UI.panel) UI.panel.refresh();
    } catch (e) { window.alert('Could not import that file: ' + e.message); }
  });
  inp.click(); return null;
}
async function changePassword() {
  const oldp = window.prompt('Current password:'); if (oldp === null) return null;
  const newp = window.prompt('New password (at least 8 characters):'); if (newp === null) return null;
  try { await Net.call('change_password', { old: oldp, 'new': newp }); say('Password changed.', GOOD); }
  catch (e) { window.alert(e.message); }
  return null;
}
async function logout() {
  await saveNow();
  try { await Net.call('logout'); } catch (e) { /* ignore */ }
  location.reload(); return null;
}
function bMenu() {
  return { header: `Account: ${Net.user}`, rows: [
    { title: 'Your progress is stored on the server', sub: `Status: ${UI.saveState || 'ok'}. It also saves automatically every few seconds.` },
    { title: `Update log   (version ${CHANGELOG[0].v})`, sub: 'See what changed in each update.', buttons: [['Open', () => { openChangelog(); return null; }, true]] },
    { title: 'Save now', buttons: [['Save', () => { saveNow(); return null; }, true]] },
    { title: 'Fullscreen (F11)', buttons: [['Toggle', () => { toggleFullscreen(); return null; }, true]] },
    { section: 'Account' },
    { title: 'Export a backup file', buttons: [['Export', exportSave, true]] },
    { title: 'Import a save file', sub: 'Works with idle_mmo_save.json from the desktop version, or an exported backup.', buttons: [['Import', importSave, true]] },
    { title: 'Change password', buttons: [['Change', changePassword, true]] },
    { title: 'Log out', buttons: [['Log out', logout, true]] }] };
}
const openMenu = () => openPanel('menu', 'Menu', bMenu);
const openBag = () => openPanel('bag', 'Backpack', bBag);
const openStats = () => openPanel('stats', 'Character', bStats);

/* one-time "What's new" popup per player per version (brand-new accounts skip it) */
function showWhatsNew() {
  const latest = CHANGELOG[0].v; let seen = null;
  try { seen = localStorage.getItem('idlemmo_seen_ver'); } catch (e) { /* ignore */ }
  if (seen === latest) return;
  try { localStorage.setItem('idlemmo_seen_ver', latest); } catch (e) { /* ignore */ }
  const fresh = P.stats.kills === 0 && P.stats.gold_earned === 0 && Object.values(P.xp).every(x => !x);
  if (!fresh) openChangelog();
}

/* ---------------- startup ---------------- */
let world = null;
function startGame() {
  $('auth').hidden = true; $('wrap').hidden = false;
  if (!world) {
    world = new WorldView($('world'));
    UI.onAfterAction = () => updateHud();
    UI.onAscend = () => { updateHud(true); };
    setInterval(idleTick, 1000);
    setInterval(() => { if (UI.dirty) saveNow(); }, 15000);
    setInterval(() => { Net.ensureToken().catch(() => {}); }, 600000);
    setInterval(() => updateHud(), 250);
    document.addEventListener('visibilitychange', () => { if (document.hidden && UI.dirty) saveNow({ keepalive: true }); });
    window.addEventListener('pagehide', () => { if (UI.dirty) saveNow({ keepalive: true }); });
    for (const [id, fn] of [['btn-bag', openBag], ['btn-stats', openStats], ['btn-full', toggleFullscreen], ['btn-menu', openMenu], ['btn-eat', quickEat]]) $(id).addEventListener('click', ev => { if (ev && ev.currentTarget && ev.currentTarget.blur) ev.currentTarget.blur(); fn(); });
  }
  if (IS_TOUCH && !world.touchUi) setupTouch(world);
  applyUiIcons(); world.resize();
  const report = processIdleTime(); refreshMaxHp(); ensureQuests();
  showWhatsNew();
  say(IS_TOUCH ? 'Welcome! Drag the stick to walk and tap USE at a building.' : 'Welcome! Walk with WASD / arrow keys and press E at a building.', INFO);
  if (report.length) openPanel('away', 'While you were away', () => ({ header: '', rows: report.map(t => ({ title: t })) }));
  updateHud(true); UI.dirty = true;
}
function idleTick() {
  if (!P) return;
  const report = processIdleTime(); refreshMaxHp(); ensureQuests();
  for (const line of report) say(line, '#9be37e');
  if (report.length) UI.dirty = true;
  if (UI.panel && (report.length || UI.panel.live)) UI.panel.refresh();
}

function showAuth(msg) {
  $('auth').hidden = false; $('wrap').hidden = true;
  setAuthMsg(msg || '', !!msg);
}
function setAuthMsg(text, bad) { const m = $('auth-msg'); m.textContent = text; m.className = bad ? 'bad' : 'good'; }
let authMode = 'login';
function setMode(mode) {
  authMode = mode;
  $('tab-login').classList.toggle('on', mode === 'login'); $('tab-register').classList.toggle('on', mode === 'register');
  $('confirm-row').hidden = mode !== 'register';
  $('auth-submit').textContent = mode === 'login' ? 'Log in' : 'Create account & play';
  $('auth-hint').textContent = mode === 'login' ? 'New here? Choose "Create account" and pick your own username and password.'
    : 'Pick a username (3-20 letters, numbers or _) and a password of at least 8 characters.';
  setAuthMsg('', false);
}
async function submitAuth(ev) {
  ev.preventDefault();
  const username = $('f-user').value.trim(), password = $('f-pass').value;
  if (authMode === 'register') {
    if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) return setAuthMsg('Username must be 3-20 letters, numbers or _.', true);
    if (password.length < 8) return setAuthMsg('Password must be at least 8 characters.', true);
    if (password !== $('f-pass2').value) return setAuthMsg('The two passwords do not match.', true);
  }
  $('auth-submit').disabled = true; setAuthMsg('Please wait...', false);
  try {
    const r = await Net.call(authMode, { username, password });
    $('f-pass').value = ''; $('f-pass2').value = '';
    applyAuth(r); startGame();
  } catch (e) { setAuthMsg(e.message, true); }
  finally { $('auth-submit').disabled = false; }
}
async function boot() {
  $('tab-login').addEventListener('click', () => setMode('login'));
  $('tab-register').addEventListener('click', () => setMode('register'));
  $('auth-form').addEventListener('submit', submitAuth);
  setMode('login');
  try {
    const r = await Net.call('me');
    if (r.user) { applyAuth(r); startGame(); } else showAuth();
  } catch (e) { showAuth(e.message); }
}
if (typeof window !== 'undefined' && document.getElementById('auth-form')) boot();
