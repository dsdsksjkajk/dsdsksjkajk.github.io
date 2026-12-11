// FlatMMO live map viewer. Listens to /players in Firebase Realtime Database.
const C = window.LIVE_CONFIG || {};
const FB = C.firebase || {};
const MAP_BASE = C.mapImageBase || 'https://flatmmo.com/images/maps/';
const PX_PER_TILE = C.imagePxPerTile || 64;
const OFFLINE_S = C.offlineAfterSeconds || 30;
const HIDE_MIN = C.hideAfterMinutes || 60;

const ACCENT = '#E8A33D', OTHER = '#6FB7E8', OFF = '#8B8F98';

const canvas = document.getElementById('map');
const ctx = canvas.getContext('2d');
const listEl = document.getElementById('list');
const bannerEl = document.getElementById('banner');
const followBtn = document.getElementById('follow');

// ---------- State ----------
const players = new Map();   // user_id -> { data, from, to, disp, start, dur, trail, lastArrival }
const mapImages = new Map(); // map name -> { img, ok, w, h } (w/h in tiles)
let selected = null;
let userPicked = false;   // once someone clicks a name, stop auto-switching
let follow = true;
let errorText = null;
const cam = { x: 12, y: 7, zoom: 40, fittedFor: null };
let W = 0, H = 0, DPR = 1;

const DEMO = new URLSearchParams(location.search).has('demo') || !FB.apiKey || FB.apiKey.startsWith('PASTE');
let serverOffset = 0;   // Firebase server clock minus ours

// ---------- Data in ----------
// d = { name, map, x, y, tx, ty, online, t (ms epoch) }
function upsert(key, d) {
    if (typeof d.x !== 'number' || typeof d.y !== 'number') return;
    const now = performance.now();
    let p = players.get(key);
    if (!p) {
        p = { data: d, from: { x: d.x, y: d.y }, to: { x: d.x, y: d.y }, disp: { x: d.x, y: d.y }, start: now, dur: 1, trail: [], lastArrival: now };
        players.set(key, p);
    } else {
        const gap = now - p.lastArrival;
        const last = p.trail[p.trail.length - 1];
        const jumped = p.data.map !== d.map || (last && Math.hypot(last.x - d.x, last.y - d.y) > 3);
        if (jumped) {   // changed map or teleported: snap, don't draw a line across the map
            p.trail = []; p.disp = { x: d.x, y: d.y };
            if (key === selected) cam.fittedFor = null;
        }
        p.from = { ...p.disp };
        p.to = { x: d.x, y: d.y };
        p.start = now;
        p.dur = Math.max(80, Math.min(400, gap));   // animate over about the time between updates
        p.lastArrival = now;
        p.data = d;
    }
    const last = p.trail[p.trail.length - 1];
    if (!last || Math.hypot(last.x - d.x, last.y - d.y) > 0.4) {
        p.trail.push({ x: d.x, y: d.y });
        if (p.trail.length > 60) p.trail.shift();
    }
    if (!selected || (!userPicked && !isOnline(players.get(selected)?.data) && isOnline(d))) selected = key;
}

function fromFb(v) {
    return {
        name: v.name || 'player', map: v.map, x: Number(v.x), y: Number(v.y),
        tx: v.tx, ty: v.ty, online: v.online, t: (v.t || 0) - serverOffset,   // t in our own clock
    };
}

function isOnline(d) {
    if (!d || d.online === false) return false;
    return (Date.now() - d.t) / 1000 < OFFLINE_S;
}

function ago(ms) {
    const s = Math.max(0, ms) / 1000;
    if (s < 10) return s.toFixed(1) + 's ago';
    if (s < 90) return Math.round(s) + 's ago';
    if (s < 5400) return Math.round(s / 60) + 'm ago';
    return Math.round(s / 3600) + 'h ago';
}

function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

function renderList() {
    // drop people who haven't been seen for a long time
    for (const [k, p] of players) if (Date.now() - p.data.t > HIDE_MIN * 60000) players.delete(k);
    if (selected && !players.has(selected)) selected = players.keys().next().value || null;

    if (!players.size) {
        listEl.innerHTML = `<div class="empty">${errorText ? esc(errorText) : 'No one is sharing right now.'}</div>`;
        return;
    }
    const rows = [...players.entries()].sort((a, b) => (isOnline(b[1].data) - isOnline(a[1].data)) || (b[1].data.t - a[1].data.t));
    listEl.innerHTML = '';
    for (const [key, p] of rows) {
        const d = p.data, on = isOnline(d);
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'row' + (key === selected ? ' sel' : '');
        b.innerHTML = `<span class="dot" style="background:${on ? 'var(--good)' : 'var(--bad)'}"></span>
            <span><span class="name">${esc(d.name)}</span>
            <span class="meta">${esc(d.map || '?')} (${d.tx ?? Math.floor(d.x)}, ${d.ty ?? Math.floor(d.y)}) · ${on ? '' : 'offline · '}${ago(Date.now() - d.t)}</span></span>`;
        b.onclick = () => { selected = key; userPicked = true; follow = true; followBtn.classList.add('on'); cam.fittedFor = null; renderList(); };
        listEl.appendChild(b);
    }
}
setInterval(renderList, 250);

// ---------- Map images ----------
function getMapImage(name) {
    if (!name) return null;
    let m = mapImages.get(name);
    if (!m) {
        m = { img: new Image(), ok: false, failed: false, w: 0, h: 0 };
        m.img.onload = () => { m.ok = true; m.w = m.img.naturalWidth / PX_PER_TILE; m.h = m.img.naturalHeight / PX_PER_TILE; };
        m.img.onerror = () => { m.failed = true; };
        m.img.src = MAP_BASE + encodeURIComponent(name) + '.png';
        mapImages.set(name, m);
    }
    return m;
}

// ---------- Rendering ----------
function resize() {
    DPR = window.devicePixelRatio || 1;
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    cam.fittedFor = null;
}
window.addEventListener('resize', resize);

const ease = t => t < 0 ? 0 : t > 1 ? 1 : t * (2 - t);
const toScreen = (x, y) => [(x - cam.x) * cam.zoom + W / 2, (y - cam.y) * cam.zoom + H / 2];

function frame() {
    const now = performance.now();
    for (const p of players.values()) {
        const k = ease((now - p.start) / p.dur);
        p.disp.x = p.from.x + (p.to.x - p.from.x) * k;
        p.disp.y = p.from.y + (p.to.y - p.from.y) * k;
    }

    const sel = selected && players.get(selected);
    const mapName = sel ? sel.data.map : null;
    const mi = getMapImage(mapName);

    if (mi && mi.ok && cam.fittedFor !== mapName) {   // fit the zoom once per map
        cam.zoom = Math.max(12, Math.min(96, Math.min(W / mi.w, H / mi.h) * 0.92));
        cam.fittedFor = mapName;
        if (sel) { cam.x = sel.disp.x + .5; cam.y = sel.disp.y + .5; }
    }
    if (follow && sel) {
        cam.x += (sel.disp.x + .5 - cam.x) * 0.15;
        cam.y += (sel.disp.y + .5 - cam.y) * 0.15;
    }

    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.fillStyle = '#0E1013';
    ctx.fillRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = false;

    if (mi && mi.ok) {
        const [sx, sy] = toScreen(0, 0);
        ctx.drawImage(mi.img, sx, sy, mi.w * cam.zoom, mi.h * cam.zoom);
    }
    drawGrid(!!(mi && mi.ok));

    for (const p of players.values()) if (p.data.map === mapName) drawTrail(p);
    for (const [key, p] of players) if (p.data.map === mapName && key !== selected) drawPlayer(p, false, now);
    if (sel) drawPlayer(sel, true, now);   // selected on top

    if (errorText && players.size) banner(errorText);
    else if (sel && mi && mi.failed) banner(`No map picture for “${mapName}”, showing a grid instead.`);
    else if (DEMO) banner('Demo mode: a made-up player walking around.');
    else banner(null);

    requestAnimationFrame(frame);
}

function drawGrid(onImage) {
    if (cam.zoom < 10) return;
    const x0 = Math.floor(cam.x - W / 2 / cam.zoom), x1 = Math.ceil(cam.x + W / 2 / cam.zoom);
    const y0 = Math.floor(cam.y - H / 2 / cam.zoom), y1 = Math.ceil(cam.y + H / 2 / cam.zoom);
    ctx.strokeStyle = onImage ? 'rgba(0,0,0,.10)' : 'rgba(255,255,255,.05)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = x0; x <= x1; x++) { const [sx] = toScreen(x, 0); ctx.moveTo(Math.round(sx) + .5, 0); ctx.lineTo(Math.round(sx) + .5, H); }
    for (let y = y0; y <= y1; y++) { const [, sy] = toScreen(0, y); ctx.moveTo(0, Math.round(sy) + .5); ctx.lineTo(W, Math.round(sy) + .5); }
    ctx.stroke();
}

function drawTrail(p) {
    if (p.trail.length < 2) return;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(2, cam.zoom * 0.08);
    for (let i = 1; i < p.trail.length; i++) {
        const a = p.trail[i - 1], b = p.trail[i];
        const [ax, ay] = toScreen(a.x + .5, a.y + .5), [bx, by] = toScreen(b.x + .5, b.y + .5);
        ctx.strokeStyle = `rgba(232,163,61,${(i / p.trail.length) * 0.6})`;
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    }
}

function drawPlayer(p, isSel, now) {
    const on = isOnline(p.data);
    const [x, y] = toScreen(p.disp.x + .5, p.disp.y + .5);
    const r = Math.max(6, cam.zoom * 0.26);
    const color = on ? (isSel ? ACCENT : OTHER) : OFF;

    if (on) {
        const t = (now % 1600) / 1600;
        ctx.strokeStyle = color; ctx.globalAlpha = 1 - t; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, r + t * r * 1.8, 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha = 1;
    }
    ctx.fillStyle = color; ctx.strokeStyle = '#0E1013'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

    const label = p.data.name + (on ? '' : ' · offline');
    ctx.font = '600 13px Inter, system-ui, sans-serif';
    const tw = ctx.measureText(label).width;
    const lx = x - tw / 2 - 7, ly = y - r - 27;
    ctx.fillStyle = 'rgba(14,16,19,.86)';
    roundRect(lx, ly, tw + 14, 21, 999); ctx.fill();
    ctx.strokeStyle = isSel ? 'rgba(232,163,61,.6)' : 'rgba(42,46,53,1)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = '#ECE9E4'; ctx.textBaseline = 'middle';
    ctx.fillText(label, lx + 7, ly + 11);
}

function roundRect(x, y, w, h, r) {
    r = Math.min(r, h / 2, w / 2);
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

let lastBanner;
function banner(text) {
    if (text === lastBanner) return;
    lastBanner = text;
    bannerEl.hidden = !text; bannerEl.textContent = text || '';
}

// ---------- Controls ----------
function setZoom(z) { cam.zoom = Math.max(6, Math.min(160, z)); }
document.getElementById('zoomIn').onclick = () => setZoom(cam.zoom * 1.25);
document.getElementById('zoomOut').onclick = () => setZoom(cam.zoom / 1.25);
followBtn.onclick = () => { follow = !follow; followBtn.classList.toggle('on', follow); };
canvas.addEventListener('wheel', e => { e.preventDefault(); setZoom(cam.zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12)); }, { passive: false });

let drag = null;
canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y }; canvas.classList.add('dragging'); canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (follow && Math.hypot(dx, dy) > 4) { follow = false; followBtn.classList.remove('on'); drag.cx = cam.x; drag.cy = cam.y; drag.x = e.clientX; drag.y = e.clientY; }
    if (!follow) { cam.x = drag.cx - (e.clientX - drag.x) / cam.zoom; cam.y = drag.cy - (e.clientY - drag.y) / cam.zoom; }
});
const endDrag = () => { drag = null; canvas.classList.remove('dragging'); };
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

// ---------- Data sources ----------
async function startFirebase() {
    const V = '10.12.2';
    const { initializeApp } = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
    const { getDatabase, ref, query, orderByChild, startAt, onValue, onChildAdded, onChildChanged, onChildRemoved } =
        await import(`https://www.gstatic.com/firebasejs/${V}/firebase-database.js`);
    const db = getDatabase(initializeApp(FB));

    onValue(ref(db, '.info/serverTimeOffset'), s => { serverOffset = s.val() || 0; });
    onValue(ref(db, '.info/connected'), s => { errorText = s.val() ? null : (players.size ? 'Reconnecting…' : null); });

    const recent = query(ref(db, 'players'), orderByChild('t'), startAt(Date.now() - HIDE_MIN * 60000));
    const onErr = e => { errorText = "Can't read the map data: " + e.message; };
    onChildAdded(recent, s => upsert(s.key, fromFb(s.val())), onErr);
    onChildChanged(recent, s => upsert(s.key, fromFb(s.val())), onErr);
    onChildRemoved(recent, s => players.delete(s.key), onErr);
}

function startDemo() {
    const path = [[4, 8], [11, 8], [11, 5], [17, 5], [17, 10], [8, 10], [4, 8]];
    let seg = 0, t = 0;
    setInterval(() => {
        let [ax, ay] = path[seg], [bx, by] = path[seg + 1];
        t += 0.8 / Math.hypot(bx - ax, by - ay);   // ~4 tiles per second, 5 updates per second
        if (t >= 1) { t = 0; seg = (seg + 1) % (path.length - 1); [ax, ay] = path[seg]; [bx, by] = path[seg + 1]; }
        const x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
        upsert('demo', { name: 'demo_player', map: 'm1000_1000', x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100,
            tx: Math.round(x), ty: Math.round(y), online: true, t: Date.now() });
    }, 200);
    upsert('demo', { name: 'demo_player', map: 'm1000_1000', x: 4, y: 8, tx: 4, ty: 8, online: true, t: Date.now() });
    upsert('demo2', { name: 'afk_fisher', map: 'm1000_1000', x: 19, y: 11, tx: 19, ty: 11, online: true, t: Date.now() });
    setInterval(() => { const p = players.get('demo2'); if (p) p.data.t = Date.now(); }, 1000);
}

resize();
requestAnimationFrame(frame);
if (DEMO) startDemo();
else startFirebase().catch(e => { errorText = 'Failed to start: ' + e.message; });
