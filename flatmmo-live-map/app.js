// FlatMMO live map viewer. Listens to /players (and /heat when the heatmap is on) in Firebase Realtime Database.
const C = window.LIVE_CONFIG || {};
const FB = C.firebase || {};
const MAP_BASE = C.mapImageBase || 'https://flatmmo.com/images/maps/';
const PX_PER_TILE = C.imagePxPerTile || 64;
const OFFLINE_S = C.offlineAfterSeconds || 45;
const HIDE_MIN = C.hideAfterMinutes || 60;
const WORLD = Object.assign({ origin: [1000, 1000], yUp: true, mapW: 24, mapH: 14, maps: [] }, C.world || {});
const TRAIL_MAX = 400;

const ACCENT = '#E8A33D', OTHER = '#6FB7E8', OFF = '#8B8F98', BG = '#0E1013';

const $ = id => document.getElementById(id);
const canvas = $('map');
const ctx = canvas.getContext('2d');
const listEl = $('list'), bannerEl = $('banner'), followBtn = $('follow'), heatBtn = $('heat'), countEl = $('count');

// ---------- World / map spaces ----------
// Overworld maps (mXXXX_YYYY) share one big "world" coordinate space; anything else (houses, dungeons) is its own space.
const GRID_RE = /^m(\d+)_(\d+)$/;          // the game drops leading zeros, e.g. m1011_972 (desert)
const PARENT_RE = /^(m\d+_\d+)_(.+)$/;     // indoor / layered maps: m1000_1000_hell2, m1008_1003_thieves_hideout
const SHIFTS = C.shifts || [];
// grid position of a map, after moving blocks that are numbered far away but really join on (config "shifts")
function gridXY(map) {
    const m = GRID_RE.exec(map || '');
    if (!m) return null;
    let gx = +m[1], gy = +m[2];
    for (const s of SHIFTS) {
        if (gx >= s.x[0] && gx <= s.x[1] && gy >= s.y[0] && gy <= s.y[1]) { gx += s.dx || 0; gy += s.dy || 0; break; }
    }
    return [gx, gy];
}
function gridOffset(map) {
    const p = gridXY(map);
    if (!p) return null;
    const row = WORLD.yUp ? WORLD.origin[1] - p[1] : p[1] - WORLD.origin[1];   // higher y number = further north
    return { x: (p[0] - WORLD.origin[0]) * WORLD.mapW, y: row * WORLD.mapH };
}
// Grid maps form separate regions (mainland, Frostvale, …) with big empty gaps between them.
// Maps whose grid positions are within 3 of each other belong to the same region; each region is its own view.
const REGION_NAMES = C.regionNames || {};
const JOIN = WORLD.joinWithin || 12;   // maps this close (in grid steps) share a view, sea gaps included
const PLACES = C.places || [];
const PLACE_NAMES = C.placeNames || {};   // labels for underground maps        // single maps listed in the dropdown: hell levels, hideouts…
const gridMaps = new Set();
const regionOf = new Map();   // map -> region id ("R:…")
let regions = [];             // [{ id, maps, x0, y0, x1, y1, fixedName }]
const isRegion = s => typeof s === 'string' && s.startsWith('R:');
// Underground layers: hell levels, hideouts, sewers… drawn at the spot of the map above them ("U:1" = layer 1).
const UNDER = C.underground || {};
const knownUnder = new Set(Object.keys(UNDER));
// A layer is "1", "2", … or "1 sewers" for a second set of places at the same depth that would otherwise overlap.
function layerOf(map) {
    if (UNDER[map] != null) return String(UNDER[map]);
    const m = PARENT_RE.exec(map || ''); if (!m) return null;
    const h = /^hell(\d*)$/.exec(m[2]); if (h) return String(h[1] || 1);
    if (/^inside\d*$/.test(m[2])) return null;   // house interiors get their own little view
    if (/sewer/.test(m[2])) return '1 sewers';
    return '1';                                  // anything else under a map (mines, caves…) starts on layer 1
}
function layerLabel(L) {
    const m = /^(\d+)\s*(.*)$/.exec(String(L));
    return m ? 'Layer ' + m[1] + (m[2] ? ' · ' + m[2][0].toUpperCase() + m[2].slice(1) : '') : 'Layer ' + L;
}
const isLayer = s => typeof s === 'string' && s.startsWith('U:');
const isArea = s => isRegion(s) || isLayer(s);   // a view made of several maps
function addGridMaps(list) {
    let added = false;
    for (const m of list) if (GRID_RE.test(m) && !gridMaps.has(m)) { gridMaps.add(m); getMapImage(m); added = true; }
    if (added) rebuildRegions();
}
function rebuildRegions() {
    const list = [...gridMaps].sort();
    const xy = gridXY;
    const parent = new Map(list.map(m => [m, m]));
    const find = m => { while (parent.get(m) !== m) m = parent.get(m); return m; };
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const [ax, ay] = xy(list[i]), [bx, by] = xy(list[j]);
        if (Math.max(Math.abs(ax - bx), Math.abs(ay - by)) <= JOIN) parent.set(find(list[j]), find(list[i]));
    }
    const groups = new Map();
    for (const m of list) { const r = find(m); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(m); }
    regions = [...groups.values()].map(maps => {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const m of maps) { const o = gridOffset(m); x0 = Math.min(x0, o.x); y0 = Math.min(y0, o.y); x1 = Math.max(x1, o.x + WORLD.mapW); y1 = Math.max(y1, o.y + WORLD.mapH); }
        const named = maps.find(m => REGION_NAMES[m]);
        return { id: 'R:' + maps[0], maps, x0, y0, x1, y1, fixedName: named ? REGION_NAMES[named] : null };
    }).sort((a, b) => b.maps.length - a.maps.length);
    regionOf.clear();
    for (const r of regions) for (const m of r.maps) regionOf.set(m, r.id);
    for (const p of players.values()) if (gridOffset(p.data.map)) p.space = regionOf.get(p.data.map);   // ids can change when regions merge
}
const regionById = id => regions.find(r => r.id === id);
// region of a map, or of the nearest known map (for building entrances that have no picture of their own)
function regionNear(map) {
    if (!map) return null;
    if (regionOf.has(map)) return regionOf.get(map);
    const p = gridXY(map); if (!p) return null;
    let best = null, bd = Infinity;
    for (const m of gridMaps) { const q = gridXY(m), d = Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1])); if (d < bd) { bd = d; best = m; } }
    return bd <= JOIN ? regionOf.get(best) : null;
}
function regionName(r) {
    if (!r) return '?';
    if (r.fixedName) return r.fixedName;
    const counts = new Map();
    for (const m of r.maps) { const a = areaByMap.get(m); if (a) counts.set(a, (counts.get(a) || 0) + 1); }
    const best = [...counts].sort((a, b) => b[1] - a[1])[0];
    return best ? best[0] : 'New area';
}
const mainRegion = () => regionOf.get('m1000_1000') || (regions[0] && regions[0].id) || 'R:none';
function spaceOf(map) {
    const L = layerOf(map);
    if (L) { knownUnder.add(map); getMapImage(map); return 'U:' + L; }
    if (!gridOffset(map)) return map || '?';
    addGridMaps([map]);   // a map nobody has seen before: it appears on the map automatically
    return regionOf.get(map);
}
function toSpace(map, x, y) { const o = gridOffset(map) || (layerOf(map) && gridOffset(parentMap(map))); return o ? { x: o.x + x, y: o.y + y } : { x, y }; }
function parentMap(map) { const m = PARENT_RE.exec(map || ''); return m && gridOffset(m[1]) ? m[1] : null; }

// ---------- State ----------
const players = new Map();   // key -> { data, space, from, to, disp, start, dur, trail, lastArrival, path }
const mapImages = new Map(); // map -> { img, ok, failed, w, h }
const areaByMap = new Map(); // map -> area name, learned from players
// Sprites (shared by everyone running the userscript): character looks, map objects, NPCs and nearby players
const IMG_BASE = MAP_BASE.replace(/maps\/?$/, '');          // https://flatmmo.com/images/
const lookByName = new Map();    // player key -> "pose:part,part,…"
const objectsByMap = new Map();  // map -> [{ f, x, y, layers }]
const liveByMap = new Map();     // map -> { t, npcs: [...], others: [...] }
const ents = new Map();          // "map|id" -> { from, to, disp, start, seen } for smooth NPC / nearby-player movement
const imgCache = new Map();
function img(url) {
    let i = imgCache.get(url);
    if (!i) { i = new Image(); i.onerror = () => { i.bad = true; }; i.src = url; imgCache.set(url, i); }
    return i.complete && !i.bad && i.naturalWidth ? i : null;
}
function parseObjects(str) {
    return String(str || '').split(';').filter(Boolean).map(r => { const [f, x, y, layers] = r.split('|'); return { f, x: +x, y: +y, layers: layers || 'l' }; });
}
function parseLive(map, v) {
    const now = performance.now();
    const npcList = String(v.npcs || '').split(';').filter(Boolean).map(r => { const [id, name, x, y, w, h, left] = r.split('|'); return { id: 'n' + id, name, x: +x, y: +y, w: +w || 1, h: +h || 1, left: left === '1' }; });
    const others = String(v.others || '').split(';').filter(Boolean).map(r => { const [name, x, y, left, ...rest] = r.split('|'); return { id: 'p' + name, name, x: +x, y: +y, left: left === '1', look: rest.join('|') }; });
    for (const e of [...npcList, ...others]) {
        const k = map + '|' + e.id, pos = toSpace(map, e.x, e.y);
        let st = ents.get(k);
        if (!st || Math.hypot(st.to.x - pos.x, st.to.y - pos.y) > 3) st = { from: { ...pos }, to: { ...pos }, disp: { ...pos }, start: now };
        else { st.from = { ...st.disp }; st.to = { ...pos }; st.start = now; }
        st.seen = now; ents.set(k, st); e.k = k;
    }
    liveByMap.set(map, { t: (v.t || 0) - serverOffset, npcs: npcList, others });
}
let heatData = null;         // { mapKey: { name: "x,y x,y" } } for today
let showHeat = false;
let selected = null, userPicked = false, follow = true, viewRegion = null;   // viewRegion: looking at a region instead of following someone
let errorText = null;
let serverOffset = 0;
const cam = { x: 12, y: 7, zoom: 40 };
let viewSpace = 'R:none', fittedFor = null;
let W = 0, H = 0, DPR = 1;

const params = new URLSearchParams(location.search);
const DEMO = params.has('demo') || !FB.apiKey || FB.apiKey.startsWith('PASTE');
let wantFollow = (params.get('follow') || '').toLowerCase() || null;

// ---------- Data in ----------
function parsePath(map, s) {
    if (!s) return [];
    const out = [];
    for (const pair of String(s).split(' ')) {
        const [a, b] = pair.split(',').map(Number);
        if (isFinite(a) && isFinite(b)) out.push(toSpace(map, a, b));
    }
    return out;
}

// d = { name, map, x, y, tx, ty, online, t (our clock), area, act, hp, mhp, lvl, path }
function upsert(key, d) {
    if (typeof d.x !== 'number' || typeof d.y !== 'number') return;
    const now = performance.now();
    const space = spaceOf(d.map);
    const pos = toSpace(d.map, d.x, d.y);
    if (d.area) areaByMap.set(d.map, d.area);
    let p = players.get(key);
    if (!p) {
        p = { data: d, space, from: { ...pos }, to: { ...pos }, disp: { ...pos }, start: now, dur: 1, trail: [], lastArrival: now, path: [] };
        players.set(key, p);
    } else {
        const gap = now - p.lastArrival;
        const jumped = p.space !== space || Math.hypot(p.to.x - pos.x, p.to.y - pos.y) > 3;
        if (jumped) {   // changed space or teleported: snap, and don't draw a line across the map
            p.disp = { ...pos };
            if (p.trail.length) p.trail.push(null);   // break in the trail
        }
        p.space = space;
        p.from = { ...p.disp };
        p.to = { ...pos };
        p.start = now;
        p.dur = Math.max(80, Math.min(400, gap));   // animate over about the time between updates
        p.lastArrival = now;
        p.data = d;
    }
    p.path = d.online === false ? [] : parsePath(d.map, d.path);
    const last = p.trail[p.trail.length - 1];
    if (!last || last.s !== space || Math.hypot(last.x - pos.x, last.y - pos.y) > 0.4) {
        p.trail.push({ s: space, x: pos.x, y: pos.y });
        while (p.trail.length > TRAIL_MAX) p.trail.shift();
    }

    if (wantFollow && (key.toLowerCase() === wantFollow || String(d.name).toLowerCase() === wantFollow)) {
        selected = key; userPicked = true; wantFollow = null; fittedFor = null;
    } else if (!selected || (!userPicked && !wantFollow && !isOnline(players.get(selected)?.data) && isOnline(d))) {
        selected = key;
    }
}

function fromFb(v) {
    return {
        name: v.name || 'player', map: v.map, x: Number(v.x), y: Number(v.y), tx: v.tx, ty: v.ty,
        online: v.online, t: (v.t || 0) - serverOffset, area: v.area || '', act: v.act || '',
        hp: v.hp, mhp: v.mhp, lvl: v.lvl, path: v.path || '', fl: !!v.fl,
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

function activity(raw) {
    const a = String(raw || '').toLowerCase();
    if (!a || a === 'stand' || a === 'idle') return '';
    if (a === 'walk' || a === 'run') return 'walking';
    const map = [[/fish/, 'fishing'], [/wood|chop|axe/, 'woodcutting'], [/min(e|ing)|pick/, 'mining'], [/cook/, 'cooking'],
        [/craft/, 'crafting'], [/smith|anvil|forge/, 'smithing'], [/magic|cast|spell/, 'casting'], [/dig/, 'digging'],
        [/fight|attack|punch|slash|stab|bow|shoot|arrow|kick|block/, 'fighting'], [/farm|harvest|plant/, 'farming'],
        [/brew|potion/, 'brewing'], [/fletch/, 'fletching']];
    for (const [re, label] of map) if (re.test(a)) return label;
    return a.replace(/_/g, ' ');
}

const placeName = d => PLACE_NAMES[d.map] || d.area || (PLACES.find(q => q.map === d.map) || {}).name || areaByMap.get(d.map) || (parentMap(d.map) && areaByMap.get(parentMap(d.map)) ? areaByMap.get(parentMap(d.map)) + ' (inside)' : d.map || '?');

const keyFor = n => String(n).replace(/[.#$\[\]\/]/g, '_').slice(0, 60);
function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

function select(key) {
    selected = key; userPicked = true; viewRegion = null; follow = true; followBtn.classList.add('on'); fittedFor = null;
    const p = players.get(key);
    if (p) history.replaceState(null, '', location.pathname + '?follow=' + encodeURIComponent(p.data.name) + (params.has('demo') ? '&demo' : ''));
    renderList();
}

function renderList() {
    for (const [k, p] of players) if (Date.now() - p.data.t > HIDE_MIN * 60000) players.delete(k);
    if (selected && !players.has(selected)) selected = players.keys().next().value || null;

    const online = [...players.values()].filter(p => isOnline(p.data)).length;
    countEl.textContent = online ? `${online} online` : '';

    if (!players.size) {
        listEl.innerHTML = `<div class="empty">${errorText ? esc(errorText) : 'No one is sharing right now.'}</div>`;
        return;
    }
    const rows = [...players.entries()].sort((a, b) => (isOnline(b[1].data) - isOnline(a[1].data)) || (b[1].data.t - a[1].data.t));
    listEl.innerHTML = '';
    for (const [key, p] of rows) {
        const d = p.data, on = isOnline(d);
        const act = on ? activity(d.act) : '';
        const stats = [d.lvl ? 'lvl ' + d.lvl : '', (d.hp != null && d.mhp) ? `hp ${d.hp}/${d.mhp}` : ''].filter(Boolean).join(' · ');
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'row' + (key === selected ? ' sel' : '');
        b.innerHTML = `<span class="dot" style="background:${on ? 'var(--good)' : 'var(--bad)'}"></span>
            <span class="who"><span class="name">${esc(d.name)}</span>${act ? `<span class="act">${esc(act)}</span>` : ''}
            <span class="meta">${esc(placeName(d))} (${d.tx ?? Math.floor(d.x)}, ${d.ty ?? Math.floor(d.y)}) · ${on ? '' : 'offline · '}${ago(Date.now() - d.t)}</span>
            ${stats ? `<span class="meta">${esc(stats)}</span>` : ''}</span>`;
        b.onclick = () => select(key);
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
addGridMaps(WORLD.maps);   // all known maps together are only ~1 MB

const mapsIn = space => (regionById(space) || { maps: [] }).maps;
// the maps that make up a multi-map view, with where each one goes
function placedMaps(space) {
    if (isRegion(space)) return mapsIn(space).map(m => ({ map: m, o: gridOffset(m) }));
    if (isLayer(space)) return [...knownUnder].filter(m => 'U:' + layerOf(m) === space && parentMap(m)).map(m => ({ map: m, o: gridOffset(parentMap(m)) }));
    return [];
}
function areaBounds(space) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const { map, o } of placedMaps(space)) {
        const mi = getMapImage(map), w = mi.ok ? mi.w : WORLD.mapW, h = mi.ok ? mi.h : WORLD.mapH;
        x0 = Math.min(x0, o.x); y0 = Math.min(y0, o.y); x1 = Math.max(x1, o.x + w); y1 = Math.max(y1, o.y + h);
    }
    return isFinite(x0) ? { x0, y0, x1, y1 } : null;
}
const layersKnown = () => [...new Set([...knownUnder].map(layerOf).filter(Boolean))].sort((a, b) => parseInt(a) - parseInt(b) || a.localeCompare(b));
knownUnder.forEach(getMapImage);

// ---------- Camera ----------
function fitRect(x, y, w, h, pad = 0.92, leaveRoomForPanel = false) {
    const box = $('info').getBoundingClientRect();
    const L = (leaveRoomForPanel && W > 640) ? box.right + 14 : 0;   // keep the list panel from covering the left edge
    cam.zoom = Math.max(0.4, Math.min(96, Math.min((W - L) / w, (H - 70) / h) * pad));
    cam.x = x + w / 2 - L / 2 / cam.zoom; cam.y = y + h / 2;
}
function fitRegion(id) {
    const r = areaBounds(id);
    if (r) fitRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0, 0.96, true);
}
function fitCurrentMap() {
    const sel = selected && players.get(selected);
    if (!sel) return fitRegion(mainRegion());
    const map = sel.data.map, o = toSpace(map, 0, 0), mi = getMapImage(map);
    const w = (mi && mi.ok) ? mi.w : WORLD.mapW, h = (mi && mi.ok) ? mi.h : WORLD.mapH;
    fitRect(o.x, o.y, w, h);
    cam.x = sel.disp.x + .5; cam.y = sel.disp.y + .5;
}

// ---------- Rendering ----------
function resize() {
    DPR = window.devicePixelRatio || 1;
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    fittedFor = null;
}
window.addEventListener('resize', resize);

const ease = t => t < 0 ? 0 : t > 1 ? 1 : t * (2 - t);
const toScreen = (x, y) => [(x - cam.x) * cam.zoom + W / 2, (y - cam.y) * cam.zoom + H / 2];
const inView = (x, y, w, h) => { const [a, b] = toScreen(x, y); return a < W && b < H && a + w * cam.zoom > 0 && b + h * cam.zoom > 0; };

function frame() {
    const now = performance.now();
    for (const p of players.values()) {
        const k = ease((now - p.start) / p.dur);
        p.disp.x = p.from.x + (p.to.x - p.from.x) * k;
        p.disp.y = p.from.y + (p.to.y - p.from.y) * k;
    }

    const sel = selected && players.get(selected);
    viewSpace = viewRegion || (sel ? sel.space : mainRegion());

    // Fit once per view (and after resize); while following, the camera glides after the player.
    const overview = !!viewRegion || !sel;
    const fitKey = viewSpace + (overview ? ':overview' : '');
    if (fittedFor !== fitKey) {
        const mi = !isArea(viewSpace) ? getMapImage(viewSpace) : null;
        if (overview && isArea(viewSpace)) { fitRegion(viewSpace); fittedFor = fitKey; }
        else if (overview) { if (mi.ok || mi.failed) { fitRect(0, 0, mi.ok ? mi.w : WORLD.mapW, mi.ok ? mi.h : WORLD.mapH); fittedFor = fitKey; } }
        else if (isArea(viewSpace) || (mi && (mi.ok || mi.failed))) { fitCurrentMap(); fittedFor = fitKey; }
    }
    if (follow && sel && sel.space === viewSpace) {
        cam.x += (sel.disp.x + .5 - cam.x) * 0.15;
        cam.y += (sel.disp.y + .5 - cam.y) * 0.15;
    }

    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = cam.zoom < 8;   // crisp pixels up close, smooth when zoomed out

    let missing = false;
    if (isLayer(viewSpace)) {   // faint surface underneath, so you can tell where underground places are
        ctx.globalAlpha = 0.13;
        for (const { map: m, o } of placedMaps(mainRegion())) {
            const mi = getMapImage(m);
            if (mi.ok && inView(o.x, o.y, WORLD.mapW, WORLD.mapH)) { const [sx, sy] = toScreen(o.x, o.y); ctx.drawImage(mi.img, sx, sy, mi.w * cam.zoom, mi.h * cam.zoom); }
        }
        ctx.globalAlpha = 1;
    }
    if (isArea(viewSpace)) {
        for (const { map: m, o } of placedMaps(viewSpace)) {
            const mi = getMapImage(m);
            if (!inView(o.x, o.y, WORLD.mapW, WORLD.mapH)) continue;
            if (mi.ok) { const [sx, sy] = toScreen(o.x, o.y); ctx.drawImage(mi.img, sx, sy, mi.w * cam.zoom, mi.h * cam.zoom); }
        }
        drawGrid(true);
        if (showHeat) drawHeatWorld();
        drawMapBorders();
        if (isLayer(viewSpace)) drawPlaceLabels(); else drawAreaLabels();
    } else {
        const mi = getMapImage(viewSpace);
        if (mi.ok) { const [sx, sy] = toScreen(0, 0); ctx.drawImage(mi.img, sx, sy, mi.w * cam.zoom, mi.h * cam.zoom); }
        missing = mi.failed;
        drawGrid(mi.ok);
        if (showHeat) drawHeatMap(viewSpace, 0, 0);
    }

    const scene = isArea(viewSpace) ? placedMaps(viewSpace) : [{ map: viewSpace, o: { x: 0, y: 0 } }];
    const sprites = cam.zoom >= 6;   // characters, NPCs and objects only when zoomed in enough to see them
    if (sprites) drawObjects(scene, 'shadow'), drawObjects(scene, 'lower');
    for (const p of players.values()) drawTrail(p);
    for (const p of players.values()) if (p.space === viewSpace && isOnline(p.data)) drawRoute(p);
    if (isRegion(viewSpace)) for (const p of players.values()) if (!isRegion(p.space) && parentMap(p.data.map) && regionNear(parentMap(p.data.map)) === viewSpace) drawInside(p, now);
    if (sprites) drawLive(scene, now);
    for (const [key, p] of players) if (p.space === viewSpace && key !== selected) drawPlayer(p, false, now, sprites);
    if (sel && sel.space === viewSpace) drawPlayer(sel, true, now, sprites);
    if (sprites) drawObjects(scene, 'upper');
    const tags = [];
    for (const [key, p] of players) if (p.space === viewSpace) { const t = playerTag(p, key === selected, sprites, key); if (t) tags.push(t); }
    if (sprites) tags.push(...nearbyTags(scene));
    drawTags(tags);

    if (errorText && players.size) banner(errorText);
    else if (!isArea(viewSpace) && missing) banner(`No map picture for “${viewSpace}”, showing a grid instead.`);
    else if (sel && sel.space === viewSpace && !isArea(viewSpace)) banner(`${sel.data.name} is in ${placeName(sel.data)}. Press “world” to see the area around it.`);
    else if (DEMO) banner('Demo mode: made-up players walking around.');
    else banner(null);

    requestAnimationFrame(frame);
}

function drawGrid(onImage) {
    if (cam.zoom < 12) return;
    const x0 = Math.floor(cam.x - W / 2 / cam.zoom), x1 = Math.ceil(cam.x + W / 2 / cam.zoom);
    const y0 = Math.floor(cam.y - H / 2 / cam.zoom), y1 = Math.ceil(cam.y + H / 2 / cam.zoom);
    ctx.strokeStyle = onImage ? 'rgba(0,0,0,.09)' : 'rgba(255,255,255,.05)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = x0; x <= x1; x++) { const [sx] = toScreen(x, 0); ctx.moveTo(Math.round(sx) + .5, 0); ctx.lineTo(Math.round(sx) + .5, H); }
    for (let y = y0; y <= y1; y++) { const [, sy] = toScreen(0, y); ctx.moveTo(0, Math.round(sy) + .5); ctx.lineTo(W, Math.round(sy) + .5); }
    ctx.stroke();
}

function drawMapBorders() {
    if (cam.zoom > 20) return;
    ctx.strokeStyle = 'rgba(14,16,19,.35)'; ctx.lineWidth = 1;
    for (const { o } of placedMaps(viewSpace)) {
        if (!inView(o.x, o.y, WORLD.mapW, WORLD.mapH)) continue;
        const [sx, sy] = toScreen(o.x, o.y);
        ctx.strokeRect(Math.round(sx) + .5, Math.round(sy) + .5, WORLD.mapW * cam.zoom, WORLD.mapH * cam.zoom);
    }
}

function drawAreaLabels() {
    if (cam.zoom > 12) return;
    // one label per area, placed at the middle of the maps that share that name
    const groups = new Map();
    for (const [m, area] of areaByMap) {
        const o = gridOffset(m); if (!o || regionOf.get(m) !== viewSpace) continue;
        const gr = groups.get(area) || { x: 0, y: 0, n: 0 }; gr.x += o.x + WORLD.mapW / 2; gr.y += o.y + WORLD.mapH / 2; gr.n++; groups.set(area, gr);
    }
    ctx.font = '600 12px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const placed = [];
    for (const [area, gr] of groups) {
        const [x, y] = toScreen(gr.x / gr.n, gr.y / gr.n);
        const tw = ctx.measureText(area).width;
        if (tw + 16 > WORLD.mapW * cam.zoom * gr.n * 0.95) continue;   // too zoomed out for this label to fit its area
        const r = { x0: x - tw / 2 - 8, x1: x + tw / 2 + 8, y0: y - 11, y1: y + 11 };
        if (placed.some(q => r.x0 < q.x1 && r.x1 > q.x0 && r.y0 < q.y1 && r.y1 > q.y0)) continue;
        placed.push(r);
        ctx.fillStyle = 'rgba(14,16,19,.72)'; roundRect(x - tw / 2 - 8, y - 11, tw + 16, 22, 999); ctx.fill();
        ctx.fillStyle = '#ECE9E4'; ctx.fillText(area, x, y + 1);
    }
    ctx.textAlign = 'left';
}

// names of underground places, so they're easy to find on a layer
function drawPlaceLabels() {
    ctx.font = '600 12px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const placed = [];
    for (const { map, o } of placedMaps(viewSpace)) {
        const name = PLACE_NAMES[map]; if (!name) continue;
        const close = cam.zoom > 14;   // up close: label at the top of the map, out of the way
        const [x, y] = toScreen(o.x + WORLD.mapW / 2, close ? o.y : o.y + WORLD.mapH / 2);
        const ly = close ? y + 16 : y;
        const tw = ctx.measureText(name).width;
        const r = { x0: x - tw / 2 - 8, x1: x + tw / 2 + 8, y0: ly - 11, y1: ly + 11 };
        if (placed.some(q => r.x0 < q.x1 && r.x1 > q.x0 && r.y0 < q.y1 && r.y1 > q.y0)) continue;
        placed.push(r);
        ctx.fillStyle = 'rgba(14,16,19,.8)'; roundRect(r.x0, r.y0, tw + 16, 22, 999); ctx.fill();
        ctx.strokeStyle = 'rgba(232,163,61,.45)'; ctx.lineWidth = 1; ctx.stroke();
        ctx.fillStyle = '#ECE9E4'; ctx.fillText(name, x, ly + 1);
    }
    ctx.textAlign = 'left';
}

function heatCounts(mapKey) {
    const byName = heatData && heatData[mapKey];
    const counts = new Map();
    if (!byName) return counts;
    for (const tiles of Object.values(byName)) {
        for (const t of String(tiles).split(' ')) if (t) counts.set(t, (counts.get(t) || 0) + 1);
    }
    return counts;
}
function drawHeatMap(map, ox, oy) {
    const counts = heatCounts(map.replace(/[.#$\[\]\/]/g, '_'));
    for (const [t, n] of counts) {
        const [a, b] = t.split(',').map(Number);
        const [sx, sy] = toScreen(ox + a, oy + b);
        ctx.fillStyle = `rgba(255,90,40,${Math.min(0.75, 0.22 + 0.14 * (n - 1))})`;
        ctx.fillRect(sx, sy, cam.zoom + .5, cam.zoom + .5);
    }
}
function drawHeatWorld() {
    if (!heatData) return;
    for (const { map: m, o } of placedMaps(viewSpace)) {
        if (heatData[m.replace(/[.#$\[\]\/]/g, '_')] && inView(o.x, o.y, WORLD.mapW, WORLD.mapH)) drawHeatMap(m, o.x, o.y);
    }
}

function drawTrail(p) {
    if (p.trail.length < 2) return;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(1.5, Math.min(6, cam.zoom * 0.08));
    const n = p.trail.length;
    for (let i = 1; i < n; i++) {
        const a = p.trail[i - 1], b = p.trail[i];
        if (!a || !b || a.s !== viewSpace || b.s !== viewSpace) continue;
        const [ax, ay] = toScreen(a.x + .5, a.y + .5), [bx, by] = toScreen(b.x + .5, b.y + .5);
        ctx.strokeStyle = `rgba(232,163,61,${0.08 + (i / n) * 0.55})`;
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    }
}

function drawRoute(p) {
    if (!p.path.length) return;
    const [x0, y0] = toScreen(p.disp.x + .5, p.disp.y + .5);
    ctx.save();
    ctx.setLineDash([6, 6]); ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(236,233,228,.75)';
    ctx.beginPath(); ctx.moveTo(x0, y0);
    for (const q of p.path) { const [x, y] = toScreen(q.x + .5, q.y + .5); ctx.lineTo(x, y); }
    ctx.stroke(); ctx.setLineDash([]);
    const end = p.path[p.path.length - 1];
    const [ex, ey] = toScreen(end.x + .5, end.y + .5);
    const r = Math.max(4, cam.zoom * 0.18);
    ctx.strokeStyle = '#ECE9E4'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(ex - r, ey - r); ctx.lineTo(ex + r, ey + r); ctx.moveTo(ex + r, ey - r); ctx.lineTo(ex - r, ey + r); ctx.stroke();
    ctx.restore();
}

const TAG_FONT = small => small ? '600 11px Inter, system-ui, sans-serif' : '600 13px Inter, system-ui, sans-serif';
const SUB_FONT = '500 11px Inter, system-ui, sans-serif';
function tagWidth(text, sub, small, more) {
    ctx.font = TAG_FONT(small); let w = ctx.measureText(text).width + 14;
    ctx.font = SUB_FONT;
    if (sub) w += ctx.measureText(sub).width + 8;
    if (more) w += ctx.measureText('+' + more).width + 14;
    return w;
}
// a name pill; "more" adds a "+N" chip when other names are folded into it
function label(text, sub, x, y, isSel, more = 0, small = false) {
    const h = small ? 18 : 21, w = tagWidth(text, sub, small, more), lx = x - w / 2, ly = y - h;
    ctx.fillStyle = small ? 'rgba(14,16,19,.72)' : 'rgba(14,16,19,.86)';
    roundRect(lx, ly, w, h, 999); ctx.fill();
    ctx.strokeStyle = isSel ? 'rgba(232,163,61,.6)' : more ? 'rgba(232,163,61,.35)' : '#2A2E35'; ctx.lineWidth = 1; ctx.stroke();
    ctx.textBaseline = 'middle';
    ctx.font = TAG_FONT(small); ctx.fillStyle = small ? '#C9CDD6' : '#ECE9E4'; ctx.fillText(text, lx + 7, ly + h / 2 + .5);
    let cx = lx + 7 + ctx.measureText(text).width;
    if (sub) { ctx.font = SUB_FONT; ctx.fillStyle = '#8B8F98'; ctx.fillText(sub, cx + 8, ly + h / 2 + .5); cx += 8 + ctx.measureText(sub).width; }
    if (more) {
        ctx.font = SUB_FONT; const bw = ctx.measureText('+' + more).width + 10;
        ctx.fillStyle = 'rgba(232,163,61,.18)'; roundRect(cx + 5, ly + 3, bw, h - 6, 999); ctx.fill();
        ctx.fillStyle = ACCENT; ctx.fillText('+' + more, cx + 10, ly + h / 2 + .5);
    }
}

function drawPlayer(p, isSel, now, sprites) {
    const on = isOnline(p.data);
    const look = lookByName.get(keyFor(p.data.name));
    const color = on ? (isSel ? ACCENT : OTHER) : OFF;
    if (sprites && look) {
        // a ring under the feet marks who's who, then the character itself
        const [fx, fy] = toScreen(p.disp.x + .5, p.disp.y + .92);
        const rx = cam.zoom * 0.42, ry = cam.zoom * 0.16;
        if (on) {
            const t = (now % 1600) / 1600;
            ctx.strokeStyle = color; ctx.globalAlpha = (1 - t) * 0.9; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.ellipse(fx, fy, rx * (1 + t * .8), ry * (1 + t * .8), 0, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.globalAlpha = .9; ctx.strokeStyle = color; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.ellipse(fx, fy, rx, ry, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha = on ? 1 : 0.45;
        drawLook(look, p.disp.x, p.disp.y, !!p.data.fl);
        ctx.globalAlpha = 1;
        return;
    }
    const [x, y] = toScreen(p.disp.x + .5, p.disp.y + .5);
    const r = Math.max(5, Math.min(18, cam.zoom * 0.26));
    if (on) {
        const t = (now % 1600) / 1600;
        ctx.strokeStyle = color; ctx.globalAlpha = 1 - t; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, r + t * r * 1.8, 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha = 1;
    }
    ctx.fillStyle = color; ctx.strokeStyle = BG; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
}
function playerTag(p, isSel, sprites, key) {
    const on = isOnline(p.data);
    if (!(cam.zoom >= 4 || isSel)) return null;
    const hasSprite = sprites && lookByName.get(keyFor(p.data.name));
    const [x, y] = toScreen(p.disp.x + .5, p.disp.y + .5);
    const top = hasSprite ? toScreen(0, p.disp.y - 1.05)[1] : y - Math.max(5, Math.min(18, cam.zoom * 0.26)) - 6;
    return { kind: 'player', key, x, y: top, text: p.data.name, sub: on ? activity(p.data.act) : 'offline', sel: isSel, prio: isSel ? 3 : on ? 2 : 1 };
}

// a mirrored copy of an image in the same rectangle, like the game does for things facing left
function blit(im, x, y, w, h, flip) {
    if (!flip) { ctx.drawImage(im, x, y, w, h); return; }
    ctx.save(); ctx.translate(x + w, y); ctx.scale(-1, 1); ctx.drawImage(im, 0, 0, w, h); ctx.restore();
}
// character: up to 9 layers from images/animations/<pose>/<part>1.png, drawn from half a tile left and one tile up
function drawLook(look, tx, ty, flip) {
    const i = look.indexOf(':'); if (i < 0) return;
    const pose = look.slice(0, i), z = cam.zoom / PX_PER_TILE;
    const [sx, sy] = toScreen(tx - 0.5, ty - 1);
    for (const part of look.slice(i + 1).split(',')) {
        if (!part) continue;
        const im = img(`${IMG_BASE}animations/${pose}/${part}1.png`);
        if (im) blit(im, sx, sy, im.naturalWidth * z, im.naturalHeight * z, flip);
    }
}
const fresh = live => live && Date.now() - live.t < 15000;
function drawObjects(scene, layer) {
    const z = cam.zoom / PX_PER_TILE, want = layer[0];
    for (const { map, o } of scene) {
        const objs = objectsByMap.get(map); if (!objs) continue;
        if (!inView(o.x - 4, o.y - 4, WORLD.mapW + 8, WORLD.mapH + 8)) continue;
        for (const ob of objs) {
            if (!ob.layers.includes(want)) continue;
            const im = img(`${IMG_BASE}objects/${ob.f}1_${layer}.png`); if (!im) continue;
            const [sx, sy] = toScreen(o.x + ob.x, o.y + ob.y);
            ctx.drawImage(im, sx, sy, im.naturalWidth * z, im.naturalHeight * z);
        }
    }
}
function sharingNames() {
    const s = new Set();
    for (const p of players.values()) if (isOnline(p.data)) s.add(String(p.data.name).toLowerCase());
    return s;
}
function liveEnts(scene) {
    const out = [], sharing = sharingNames(), now = performance.now();
    for (const { map } of scene) {
        const live = liveByMap.get(map); if (!fresh(live)) continue;
        for (const n of live.npcs) out.push({ kind: 'npc', e: n });
        for (const q of live.others) if (!sharing.has(String(q.name).toLowerCase())) out.push({ kind: 'player', e: q });
    }
    for (const it of out) {
        const st = ents.get(it.e.k); if (!st) continue;
        const k = ease((now - st.start) / 1000);
        st.disp.x = st.from.x + (st.to.x - st.from.x) * k; st.disp.y = st.from.y + (st.to.y - st.from.y) * k;
        it.st = st;
    }
    return out.filter(it => it.st).sort((a, b) => a.st.disp.y - b.st.disp.y);
}
function drawLive(scene) {
    const z = cam.zoom / PX_PER_TILE;
    for (const { kind, e, st } of liveEnts(scene)) {
        if (kind === 'npc') {
            const im = img(`${IMG_BASE}npcs/${e.name}_stand1.png`);
            if (!im) continue;
            const [sx, sy] = toScreen(st.disp.x, st.disp.y - (e.h - 1));
            ctx.globalAlpha = 0.18; ctx.fillStyle = '#000';
            const [cx, cy] = toScreen(st.disp.x + e.w / 2, st.disp.y + 0.9);
            ctx.beginPath(); ctx.ellipse(cx, cy, cam.zoom * 0.38 * e.w, cam.zoom * 0.2, 0, 0, Math.PI * 2); ctx.fill();
            ctx.globalAlpha = 1;
            blit(im, sx, sy, im.naturalWidth * z, im.naturalHeight * z, e.left);
        } else if (e.look) {
            drawLook(e.look, st.disp.x, st.disp.y, e.left);
        } else {
            const [x, y] = toScreen(st.disp.x + .5, st.disp.y + .5);
            ctx.fillStyle = OFF; ctx.beginPath(); ctx.arc(x, y, Math.max(4, cam.zoom * .18), 0, Math.PI * 2); ctx.fill();
        }
    }
}
// names of nearby players (not NPCs, the game doesn't show those either unless you hover)
function nearbyTags(scene) {
    if (cam.zoom < 10) return [];
    return liveEnts(scene).filter(it => it.kind === 'player').map(({ e, st }) => {
        const [x, y] = toScreen(st.disp.x + .5, st.disp.y - 0.95);
        return { kind: 'nearby', x, y, text: e.name, sub: '', small: true, prio: 0 };
    });
}

// ---------- Crowded spots: fold overlapping name tags into "name +N" ----------
let tagHits = [];   // what's on screen, for clicks: [{ x0, y0, x1, y1, members }]
function drawTags(tags) {
    const placed = [];
    tags.sort((a, b) => b.prio - a.prio || a.y - b.y);
    for (const t of tags) {
        const w = tagWidth(t.text, t.sub, t.small, 0), h = t.small ? 18 : 21;
        const r = { x0: t.x - w / 2 - 2, x1: t.x + w / 2 + 2, y0: t.y - h - 2, y1: t.y + 2 };
        const hit = t.sel ? null : placed.find(q => r.x0 < q.x1 && r.x1 > q.x0 && r.y0 < q.y1 && r.y1 > q.y0);
        if (hit) { hit.members.push(t); continue; }
        placed.push({ ...r, t, members: [t] });
    }
    for (const q of placed) {
        const more = q.members.length - 1;
        label(q.t.text, more ? '' : q.t.sub, q.t.x, q.t.y, q.t.sel, more, q.t.small && !more);
        const w = tagWidth(q.t.text, more ? '' : q.t.sub, q.t.small && !more, more);
        q.x0 = q.t.x - w / 2; q.x1 = q.t.x + w / 2;   // clickable area matches what's drawn
    }
    tagHits = placed;
}

const crowd = document.getElementById('crowd');
function closeCrowd() { crowd.hidden = true; }
function openCrowd(hit, x, y) {
    crowd.innerHTML = `<div class="crowd-h">${hit.members.length} here</div>`;
    const list = [...hit.members].sort((a, b) => b.prio - a.prio || a.text.localeCompare(b.text));
    for (const m of list) {
        const b = document.createElement('button');
        b.type = 'button';
        b.innerHTML = `<span>${esc(m.text)}</span><span class="crowd-s">${esc(m.kind === 'nearby' ? 'nearby' : m.sub || '')}</span>`;
        if (m.kind === 'player') b.onclick = () => { select(m.key); closeCrowd(); };
        else b.disabled = true;
        crowd.appendChild(b);
    }
    crowd.hidden = false;
    const r = crowd.getBoundingClientRect();
    crowd.style.left = Math.max(8, Math.min(W - r.width - 8, x - r.width / 2)) + 'px';
    crowd.style.top = Math.max(8, Math.min(H - r.height - 8, y + 12)) + 'px';
}
const tagAt = (x, y) => tagHits.find(q => x >= q.x0 && x <= q.x1 && y >= q.y0 && y <= q.y1);
function tapAt(x, y) {
    const hit = tagAt(x, y);
    if (!hit) return closeCrowd();
    if (hit.members.length > 1) return openCrowd(hit, x, y);
    closeCrowd();
    if (hit.t.kind === 'player') select(hit.t.key);   // clicking a name follows that player
}
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeCrowd(); });

function whereInside(map) {
    const place = PLACES.find(q => q.map === map);
    if (place) return place.name.toLowerCase();
    const suffix = (PARENT_RE.exec(map || '') || [])[2] || '';
    if (/^inside/.test(suffix)) return 'inside';
    return suffix.replace(/_/g, ' ').replace(/(\D)(\d+)$/, '$1 $2');
}
function drawInside(p, now) {   // someone inside a building: hollow marker in the middle of the map outside
    const o = gridOffset(parentMap(p.data.map));
    const [x, y] = toScreen(o.x + WORLD.mapW / 2, o.y + WORLD.mapH / 2);
    const r = Math.max(5, Math.min(14, cam.zoom * 0.22));
    ctx.strokeStyle = isOnline(p.data) ? OTHER : OFF; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
    if (cam.zoom >= 4) label(p.data.name, whereInside(p.data.map), x, y - r - 6, false);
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
function setZoom(z, cx = W / 2, cy = H / 2) {   // zoom around a screen point
    const nz = Math.max(0.4, Math.min(160, z));
    const wx = cam.x + (cx - W / 2) / cam.zoom, wy = cam.y + (cy - H / 2) / cam.zoom;
    cam.zoom = nz;
    if (!follow) { cam.x = wx - (cx - W / 2) / nz; cam.y = wy - (cy - H / 2) / nz; }
}
function stopFollow() { if (follow) { follow = false; followBtn.classList.remove('on'); } }
$('zoomIn').onclick = () => setZoom(cam.zoom * 1.3);
$('zoomOut').onclick = () => setZoom(cam.zoom / 1.3);
$('fitMap').onclick = () => { viewRegion = null; fittedFor = null; follow = true; followBtn.classList.add('on'); };
$('fitWorld').onclick = () => {
    const sel = selected && players.get(selected);
    // the region the selected player is in (or the one outside their building), else the mainland
    viewRegion = sel ? (isArea(sel.space) ? sel.space : regionNear(parentMap(sel.data.map)) || mainRegion()) : mainRegion();
    stopFollow(); fittedFor = null;
};
followBtn.onclick = () => { follow = !follow; followBtn.classList.toggle('on', follow); };
heatBtn.onclick = () => { showHeat = !showHeat; heatBtn.classList.toggle('on', showHeat); if (showHeat) startHeat(); };
$('copyLink').onclick = async () => {
    try { await navigator.clipboard.writeText(location.href); $('copyLink').textContent = 'copied!'; }
    catch (e) { $('copyLink').textContent = 'copy failed'; }
    setTimeout(() => { $('copyLink').textContent = 'copy link'; }, 1500);
};
const regionSel = $('region');
regionSel.onchange = () => { if (!regionSel.value) return; viewRegion = regionSel.value; stopFollow(); fittedFor = null; };
function renderRegions() {
    const count = test => [...players.values()].filter(p => isOnline(p.data) && test(p)).length;
    const opt = (value, label, n) => `<option value="${esc(value)}"${value === viewSpace ? ' selected' : ''}>${esc(label)}${n ? ` · ${n}` : ''}</option>`;
    const opts = regions.map(r => opt(r.id, regions.length > 1 ? `Surface · ${regionName(r)}` : 'Surface',
        count(p => p.space === r.id || (!isArea(p.space) && regionNear(parentMap(p.data.map)) === r.id))));
    for (const L of layersKnown()) opts.push(opt('U:' + L, layerLabel(L), count(p => p.space === 'U:' + L)));
    const known = isArea(viewSpace);
    const sel = selected && players.get(selected);
    const here = sel && sel.space === viewSpace ? placeName(sel.data) : viewSpace;
    const html = (known ? '' : `<option value="" selected>${esc(here)}</option>`) + opts.join('');
    if (regionSel.dataset.html !== html) { regionSel.innerHTML = html; regionSel.dataset.html = html; }
}
setInterval(renderRegions, 500);
$('collapse').onclick = () => {
    const box = $('info'); box.classList.toggle('collapsed');
    $('collapse').textContent = box.classList.contains('collapsed') ? 'show list' : 'hide list';
};
if (window.matchMedia('(max-width:640px)').matches) $('collapse').click();
canvas.addEventListener('wheel', e => { e.preventDefault(); setZoom(cam.zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12), e.clientX, e.clientY); }, { passive: false });

// drag to pan, two fingers to pinch-zoom
const pointers = new Map();
let drag = null, pinch = null;
canvas.addEventListener('pointerdown', e => {
    if (!crowd.hidden && !tagAt(e.clientX, e.clientY)) closeCrowd();
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) { drag = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y, moved: false }; canvas.classList.add('dragging'); }
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: cam.zoom }; drag = null; }
});
canvas.addEventListener('pointermove', e => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        setZoom(pinch.z * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d, (a.x + b.x) / 2, (a.y + b.y) / 2);
        return;
    }
    if (!drag) return;
    if (drag.moved) closeCrowd();
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) > 4) { drag.moved = true; stopFollow(); drag.cx = cam.x; drag.cy = cam.y; drag.x = e.clientX; drag.y = e.clientY; return; }
    if (drag.moved) { cam.x = drag.cx - dx / cam.zoom; cam.y = drag.cy - dy / cam.zoom; }
});
canvas.addEventListener('pointermove', e => { if (!pointers.size) canvas.style.cursor = tagAt(e.clientX, e.clientY) ? 'pointer' : ''; });
const endPointer = e => {
    if (e.type === 'pointerup' && drag && !drag.moved && !pinch && pointers.size === 1) tapAt(e.clientX, e.clientY);
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (!pointers.size) { drag = null; canvas.classList.remove('dragging'); }
};
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);

// a map someone has been to: put it on the surface or its layer for good (no player needs to be there)
function learnMap(map, area) {
    if (!map) return;
    if (area && area !== 'None' && area !== 'n/a') areaByMap.set(map, area);
    if (gridOffset(map)) { addGridMaps([map]); return; }
    if (layerOf(map) && parentMap(map)) { if (!knownUnder.has(map)) { knownUnder.add(map); getMapImage(map); } }
}

// ---------- Data sources ----------
let fb = null, heatStarted = false;
async function startFirebase() {
    const V = '10.12.2';
    const app = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
    const d = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-database.js`);
    const db = d.getDatabase(app.initializeApp(FB));
    fb = { db, ...d };

    d.onValue(d.ref(db, '.info/serverTimeOffset'), s => { serverOffset = s.val() || 0; });
    d.onValue(d.ref(db, '.info/connected'), s => { errorText = s.val() ? null : (players.size ? 'Reconnecting…' : null); });

    const recent = d.query(d.ref(db, 'players'), d.orderByChild('t'), d.startAt(Date.now() - HIDE_MIN * 60000));
    const onErr = e => { errorText = "Can't read the map data: " + e.message; };
    d.onChildAdded(recent, s => upsert(s.key, fromFb(s.val())), onErr);
    d.onChildChanged(recent, s => upsert(s.key, fromFb(s.val())), onErr);
    d.onChildRemoved(recent, s => players.delete(s.key), onErr);
    // sprites
    d.onValue(d.ref(db, 'looks'), s => { lookByName.clear(); for (const [k, v] of Object.entries(s.val() || {})) lookByName.set(k, String(v)); });
    d.onValue(d.ref(db, 'world/objects'), s => { objectsByMap.clear(); for (const [k, v] of Object.entries(s.val() || {})) { objectsByMap.set(k, parseObjects(v)); learnMap(k); } });
    // self-learning: every map anyone with the script has visited, with its area name
    d.onValue(d.ref(db, 'world/maps'), s => { for (const [k, v] of Object.entries(s.val() || {})) learnMap(k, v && v.area); });
    d.onValue(d.ref(db, 'world/live'), s => { for (const [k, v] of Object.entries(s.val() || {})) parseLive(k, v || {}); });
    if (showHeat) startHeat();
}

function startHeat() {
    if (heatStarted) return;
    if (DEMO) { heatStarted = true; return demoHeat(); }
    if (!fb) return;   // startFirebase calls this again once ready
    heatStarted = true;
    let day = null, unsub = null;
    const sub = () => {
        const today = new Date(Date.now() + serverOffset).toISOString().slice(0, 10);
        if (today === day) return;
        day = today; if (unsub) unsub();
        unsub = fb.onValue(fb.ref(fb.db, 'heat/' + today), s => { heatData = s.val() || {}; });
    };
    sub(); setInterval(sub, 60000);   // roll over at midnight (UTC)
}

// ---------- Demo ----------
function startDemo() {
    const areas = { m1000_1000: 'Starter Meadow', m1001_1000: 'Riverside', m1001_1001: 'Riverside', m1002_1000: 'Old Farm', m1002_1001: 'Old Farm' };
    // walker crosses from one map into the next, so you can see the world view in action
    const path = [[4, 8], [20, 8], [20, 5], [30, 5], [30, 11], [40, 11], [40, -6], [26, -6], [26, 8], [4, 8]];
    let seg = 0, t = 0;
    const local = (wx, wy) => {
        const gx = Math.floor(wx / WORLD.mapW), gy = Math.floor(wy / WORLD.mapH);
        const my = WORLD.yUp ? WORLD.origin[1] - gy : WORLD.origin[1] + gy;
        return { map: `m${WORLD.origin[0] + gx}_${my}`, x: wx - gx * WORLD.mapW, y: wy - gy * WORLD.mapH };
    };
    upsert('demo', { name: 'demo_player', map: 'm1000_1000', x: 4, y: 8, tx: 4, ty: 8, online: true, t: Date.now(), area: areas.m1000_1000, act: 'walk', hp: 23, mhp: 30, lvl: 142 });
    setInterval(() => {
        let [ax, ay] = path[seg], [bx, by] = path[seg + 1];
        t += 0.8 / Math.hypot(bx - ax, by - ay);
        if (t >= 1) { t = 0; seg = (seg + 1) % (path.length - 1); [ax, ay] = path[seg]; [bx, by] = path[seg + 1]; }
        const L = local(ax + (bx - ax) * t, ay + (by - ay) * t);
        const ahead = path.slice(seg + 1, seg + 3).map(([px, py]) => { const q = local(px, py); return q.map === L.map ? `${q.x},${q.y}` : ''; }).filter(Boolean).join(' ');
        upsert('demo', { name: 'demo_player', map: L.map, x: Math.round(L.x * 100) / 100, y: Math.round(L.y * 100) / 100,
            tx: Math.round(L.x), ty: Math.round(L.y), online: true, t: Date.now(), area: areas[L.map] || '', act: 'walk',
            hp: 23, mhp: 30, lvl: 142, path: ahead });
    }, 200);
    upsert('demo2', { name: 'afk_fisher', map: 'm1001_1000', x: 3, y: 10, tx: 3, ty: 10, online: true, t: Date.now(), area: 'Riverside', act: 'fishing', hp: 41, mhp: 41, lvl: 388 });
    upsert('demo3', { name: 'shopkeeper_fan', map: 'm1001_1001_inside1', x: 5, y: 5, tx: 5, ty: 5, online: true, t: Date.now(), act: 'stand', lvl: 77 });
    upsert('demo4', { name: 'snow_walker', map: 'm1013_1141', x: 10, y: 7, tx: 10, ty: 7, online: true, t: Date.now(), area: 'Frostvale', act: 'woodcutting', hp: 50, mhp: 60, lvl: 512 });
    upsert('demo5', { name: 'sand_digger', map: 'm1011_972', x: 8, y: 12, tx: 8, ty: 12, online: true, t: Date.now(), area: 'Desert', act: 'dig', lvl: 1303 });
    upsert('demo6', { name: 'demon_slayer', map: 'm1000_1000_hell2', x: 9, y: 8, tx: 9, ty: 8, online: true, t: Date.now(), area: 'Hell (Level 2)', act: 'attack', hp: 70, mhp: 89, lvl: 999 });
    upsert('demo7', { name: 'sneaky_pete', map: 'm1008_1003_thieves_hideout', x: 11, y: 7, tx: 11, ty: 7, online: true, t: Date.now(), area: 'Thieves Hideout', act: 'stand', lvl: 640 });
    upsert('demo8', { name: 'iron_miner', map: 'm1002_1000_inside1', x: 6, y: 5, tx: 6, ty: 5, online: true, t: Date.now(), area: 'Town: Everbrook', act: 'mining', lvl: 820 });
    // a crowd at the Riverside bank, to show how overlapping names fold together
    const crowdNames = ['bank_stander', 'tradez', 'noob_fisher', 'xXslayerXx', 'mia', 'grandpa_joe'];
    crowdNames.forEach((n, i) => upsert('crowd' + i, { name: n, map: 'm1001_1000', x: 12 + (i % 3) * 0.3, y: 6 + Math.floor(i / 3) * 0.3, tx: 12, ty: 6, online: true, t: Date.now(), area: 'Riverside', act: i % 2 ? 'stand' : 'fishing', lvl: 100 + i * 37 }));
    setInterval(() => { for (const k of ['demo2', 'demo3', 'demo4', 'demo5', 'demo6', 'demo7', 'demo8', ...crowdNames.map((_, i) => 'crowd' + i)]) { const p = players.get(k); if (p) p.data.t = Date.now(); } }, 1000);
}
function demoHeat() {
    heatData = {};
    const add = (m, n, tiles) => { (heatData[m] = heatData[m] || {})[n] = tiles.join(' '); };
    const line = (x0, y0, x1, y1) => { const o = []; for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) o.push(`${x},${y}`); return o; };
    add('m1000_1000', 'a', [...line(2, 8, 23, 8), ...line(10, 3, 10, 12)]);
    add('m1000_1000', 'b', line(4, 8, 16, 8));
    add('m1001_1000', 'a', [...line(0, 8, 8, 8), ...line(3, 9, 3, 11)]);
}

resize();
fitRegion(mainRegion());
requestAnimationFrame(frame);
if (DEMO) startDemo();
else startFirebase().catch(e => { errorText = 'Failed to start: ' + e.message; });
