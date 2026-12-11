import { FIREBASE_CONFIG, MAP_IMAGE_BASE, IMAGE_PX_PER_TILE, OFFLINE_AFTER_SECONDS } from './config.js';

const canvas = document.getElementById('map');
const ctx = canvas.getContext('2d');
const listEl = document.getElementById('list');
const bannerEl = document.getElementById('banner');
const followBtn = document.getElementById('follow');

// ---------- State ----------
const players = new Map();          // key -> { data, from, to, start, dur, disp, trail, lastArrival }
const mapImages = new Map();        // mapName -> { img, ok, w, h } (w/h in tiles)
let serverOffset = 0;               // ms, server time - local time
let selected = null;
let follow = true;
const cam = { x: 12, y: 7, zoom: 40, fittedFor: null };
let W = 0, H = 0, DPR = 1;

const params = new URLSearchParams(location.search);
const DEMO = params.has('demo') || FIREBASE_CONFIG.apiKey.startsWith('PASTE');

// ---------- Data in ----------
function onPlayers(all) {
    const now = performance.now();
    const seen = new Set();
    for (const [key, d] of Object.entries(all || {})) {
        if (typeof d?.x !== 'number' || typeof d?.y !== 'number') continue;
        seen.add(key);
        let p = players.get(key);
        if (!p) {
            p = { data: d, from: { x: d.x, y: d.y }, to: { x: d.x, y: d.y }, disp: { x: d.x, y: d.y }, start: now, dur: 1, trail: [], lastArrival: now };
            players.set(key, p);
        } else {
            const mapChanged = p.data.map !== d.map;
            const gap = now - p.lastArrival;
            if (mapChanged) {
                p.from = { x: d.x, y: d.y }; p.disp = { x: d.x, y: d.y }; p.trail = [];
            } else {
                p.from = { ...p.disp };
            }
            p.to = { x: d.x, y: d.y };
            p.start = now;
            // Animate over roughly the time between updates, so movement looks continuous.
            p.dur = Math.max(80, Math.min(400, gap));
            p.lastArrival = now;
            p.data = d;
            const last = p.trail[p.trail.length - 1];
            if (last && Math.hypot(last.x - d.x, last.y - d.y) > 3) {  // teleport: don't draw a line across the map
                p.trail = []; p.from = { x: d.x, y: d.y }; p.disp = { x: d.x, y: d.y };
            }
            if (!p.trail.length || !last || Math.hypot(last.x - d.x, last.y - d.y) > 0.4) {
                p.trail.push({ x: d.x, y: d.y });
                if (p.trail.length > 60) p.trail.shift();
            }
        }
        if (!selected) selected = key;
    }
    for (const key of [...players.keys()]) if (!seen.has(key)) players.delete(key);
    if (selected && !players.has(selected)) selected = players.keys().next().value || null;
    renderList();
}

function isOnline(d) {
    if (!d || d.online === false) return false;
    const age = (Date.now() + serverOffset - (d.t || 0)) / 1000;
    return age < OFFLINE_AFTER_SECONDS;
}

function ago(ms) {
    const s = ms / 1000;
    if (s < 10) return s.toFixed(1) + 's ago';
    if (s < 90) return Math.round(s) + 's ago';
    if (s < 5400) return Math.round(s / 60) + 'm ago';
    return Math.round(s / 3600) + 'h ago';
}

function renderList() {
    if (!players.size) { listEl.innerHTML = '<div id="empty">No one is sharing right now.</div>'; return; }
    const now = Date.now() + serverOffset;
    listEl.innerHTML = '';
    for (const [key, p] of players) {
        const d = p.data, on = isOnline(d);
        const row = document.createElement('div');
        row.className = 'row' + (key === selected ? ' sel' : '');
        row.innerHTML = `<span class="dot" style="background:${on ? 'var(--live)' : 'var(--off)'}"></span>
            <div><div class="name">${escapeHtml(d.name || key)}</div>
            <div class="meta">${escapeHtml(d.map || '?')} · (${d.tx ?? Math.floor(d.x)}, ${d.ty ?? Math.floor(d.y)}) · ${on ? 'updated ' : 'offline, last seen '}${ago(Math.max(0, now - (d.t || now)))}</div></div>`;
        row.onclick = () => { selected = key; follow = true; followBtn.classList.add('on'); cam.fittedFor = null; renderList(); };
        listEl.appendChild(row);
    }
}
setInterval(renderList, 250);

function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

// ---------- Map images ----------
function getMapImage(name) {
    if (!name) return null;
    let m = mapImages.get(name);
    if (!m) {
        m = { img: new Image(), ok: false, w: 0, h: 0 };
        m.img.onload = () => { m.ok = true; m.w = m.img.naturalWidth / IMAGE_PX_PER_TILE; m.h = m.img.naturalHeight / IMAGE_PX_PER_TILE; };
        m.img.src = MAP_IMAGE_BASE + encodeURIComponent(name) + '.png';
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

    // Fit the zoom to the map once per map (or after resize)
    if (mi && mi.ok && cam.fittedFor !== mapName) {
        cam.zoom = Math.max(12, Math.min(96, Math.min(W / mi.w, H / mi.h) * 0.92));
        cam.fittedFor = mapName;
        if (!follow) { cam.x = mi.w / 2; cam.y = mi.h / 2; }
    }
    if (follow && sel) {
        const tx = sel.disp.x + 0.5, ty = sel.disp.y + 0.5;
        cam.x += (tx - cam.x) * 0.15; cam.y += (ty - cam.y) * 0.15;
    }

    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.fillStyle = '#12141a';
    ctx.fillRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = false;

    if (mi && mi.ok) {
        const [sx, sy] = toScreen(0, 0);
        ctx.drawImage(mi.img, sx, sy, mi.w * cam.zoom, mi.h * cam.zoom);
    }
    drawGrid(mi && mi.ok ? mi : null);

    for (const [key, p] of players) {
        if (p.data.map !== mapName) continue;
        drawTrail(p);
    }
    for (const [key, p] of players) {
        if (p.data.map !== mapName) continue;
        drawPlayer(p, key === selected, now);
    }

    if (sel && mi && !mi.ok && mi.img.complete) {
        banner(`No map image found for "${mapName}" — showing grid only.`);
    } else if (DEMO) {
        banner('Demo mode — fill in config.js to see real data.');
    } else banner(null);

    requestAnimationFrame(frame);
}

function drawGrid(mi) {
    if (cam.zoom < 10) return;
    const x0 = Math.floor(cam.x - W / 2 / cam.zoom), x1 = Math.ceil(cam.x + W / 2 / cam.zoom);
    const y0 = Math.floor(cam.y - H / 2 / cam.zoom), y1 = Math.ceil(cam.y + H / 2 / cam.zoom);
    ctx.strokeStyle = mi ? 'rgba(0,0,0,.12)' : 'rgba(255,255,255,.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = x0; x <= x1; x++) { const [sx] = toScreen(x, 0); ctx.moveTo(Math.round(sx) + .5, 0); ctx.lineTo(Math.round(sx) + .5, H); }
    for (let y = y0; y <= y1; y++) { const [, sy] = toScreen(0, y); ctx.moveTo(0, Math.round(sy) + .5); ctx.lineTo(W, Math.round(sy) + .5); }
    ctx.stroke();
}

function drawTrail(p) {
    if (p.trail.length < 2) return;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (let i = 1; i < p.trail.length; i++) {
        const a = p.trail[i - 1], b = p.trail[i];
        const [ax, ay] = toScreen(a.x + .5, a.y + .5), [bx, by] = toScreen(b.x + .5, b.y + .5);
        ctx.strokeStyle = `rgba(255,204,51,${(i / p.trail.length) * 0.55})`;
        ctx.lineWidth = Math.max(2, cam.zoom * 0.08);
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    }
}

function drawPlayer(p, isSel, now) {
    const on = isOnline(p.data);
    const [x, y] = toScreen(p.disp.x + .5, p.disp.y + .5);
    const r = Math.max(6, cam.zoom * 0.28);
    const color = on ? (isSel ? '#ffcc33' : '#4fc3f7') : '#9e9e9e';

    if (on) { // pulse ring
        const t = (now % 1600) / 1600;
        ctx.strokeStyle = color; ctx.globalAlpha = 1 - t; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, r + t * r * 1.8, 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha = 1;
    }
    ctx.fillStyle = color; ctx.strokeStyle = '#111'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

    const label = (p.data.name || '?') + (on ? '' : ' (offline)');
    ctx.font = '600 13px system-ui, sans-serif';
    const tw = ctx.measureText(label).width;
    const lx = x - tw / 2 - 6, ly = y - r - 26;
    ctx.fillStyle = 'rgba(10,12,18,.8)';
    roundRect(lx, ly, tw + 12, 20, 6); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle';
    ctx.fillText(label, lx + 6, ly + 10);
}

function roundRect(x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

let lastBanner = undefined;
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
    if (follow && Math.hypot(dx, dy) > 4) { follow = false; followBtn.classList.remove('on'); }
    if (!follow) { cam.x = drag.cx - dx / cam.zoom; cam.y = drag.cy - dy / cam.zoom; }
});
canvas.addEventListener('pointerup', () => { drag = null; canvas.classList.remove('dragging'); });

// ---------- Data sources ----------
async function startFirebase() {
    const { initializeApp } = await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js');
    const { getDatabase, ref, onValue } = await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js');
    const db = getDatabase(initializeApp(FIREBASE_CONFIG));
    onValue(ref(db, '.info/serverTimeOffset'), s => { serverOffset = s.val() || 0; });
    onValue(ref(db, 'players'), s => onPlayers(s.val()),
        err => banner('Could not read the database: ' + err.message));
}

function startDemo() {
    // A walk around a real map, sent 5 times a second like the real userscript.
    const path = [[4, 8], [11, 8], [11, 5], [17, 5], [17, 10], [8, 10], [4, 8]];
    let seg = 0, t = 0;
    setInterval(() => {
        let [ax, ay] = path[seg], [bx, by] = path[seg + 1];
        t += 0.8 / Math.hypot(bx - ax, by - ay);  // ~4 tiles per second
        if (t >= 1) {
            t = 0; seg = (seg + 1) % (path.length - 1);
            [ax, ay] = path[seg]; [bx, by] = path[seg + 1];
        }
        const x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
        onPlayers({
            demo: { name: 'You (demo)', map: 'm1000_1000', x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100,
                    tx: Math.round(x), ty: Math.round(y), online: true, t: Date.now() },
        });
    }, 200);
}

resize();
requestAnimationFrame(frame);
if (DEMO) startDemo(); else startFirebase().catch(e => banner('Failed to start: ' + e.message));
