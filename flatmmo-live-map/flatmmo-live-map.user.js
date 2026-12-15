// ==UserScript==
// @name         FlatMMO live map
// @namespace    https://dsdsksjkajk.github.io/
// @version      4.24.0
// @description  Shows your FlatMMO position on https://dsdsksjkajk.github.io/flatmmo-live-map/ in real time. No account needed.
// @match        *://flatmmo.com/play.php*
// @grant        none
// @run-at       document-idle
// @noframes
// @downloadURL  https://dsdsksjkajk.github.io/flatmmo-live-map/flatmmo-live-map.user.js
// @updateURL    https://dsdsksjkajk.github.io/flatmmo-live-map/flatmmo-live-map.user.js
// ==/UserScript==

(function () {
    'use strict';
    if (window.__dsLiveMap) return;
    window.__dsLiveMap = true;

    /* FlatMMO defines its own `class Map` (for game maps), which hides JavaScript's built-in Map inside the game page:
       `new Map()` there makes a game map, not a lookup table. Use the browser's real one everywhere in this script. */
    const Map = (() => {
        const ok = M => M && M.prototype && typeof M.prototype.get === 'function' && typeof M.prototype.set === 'function';
        if (ok(globalThis.Map)) return globalThis.Map;   // a `class` declaration doesn't replace window.Map
        try { const f = document.createElement('iframe'); f.style.display = 'none'; document.documentElement.appendChild(f); const M = f.contentWindow.Map; f.remove(); if (ok(M)) return M; } catch (e) { /* fall through */ }
        return globalThis.Map;
    })();

    /* ---------------- version ----------------
       Keep VERSION the same as @version above. MIN_VERSION in the copy hosted on GitHub decides who must update:
       scripts older than it stop sharing and show "Update needed". Raise it when an old version causes problems. */
    const VERSION = '4.24.0';
    const MIN_VERSION = '4.23.0';   // older scripts don't keep the mob visit counts (and saved things onto the wrong maps)
    const vcode = v => String(v).split('.').map(Number).reduce((a, n, i) => a + (n || 0) * [10000, 100, 1][i], 0);   // "4.4.0" -> 40400

    /* ---------------- config (same values as config.js on the site) ---------------- */
    const API_KEY = 'AIzaSyCgRZrkeWgvkj_qXhnu8gZMIs0ItpVXgQ0';
    const DB_URL = 'https://flatmmo-live-map-default-rtdb.europe-west1.firebasedatabase.app';
    const MAP_URL = 'https://dsdsksjkajk.github.io/flatmmo-live-map/';
    const SCRIPT_URL = MAP_URL + 'flatmmo-live-map.user.js';
    // updates open Tampermonkey's own install page, which works even when it doesn't catch a plain .user.js link
    const INSTALL_URL = 'https://www.tampermonkey.net/script_installation.php#url=' + SCRIPT_URL;
    const SEND_EVERY_MS = 200;     // fastest send rate while moving (5 per second)
    const HEARTBEAT_MS = 20000;    // while standing still, one update every 20 s so the map knows you're online
    const HEAT_EVERY_MS = 30000;   // save "where I've been today" at most every 30 s
    const SCENE_EVERY_MS = 700;    // NPCs and other players on your map: at most every 0.7 s (smoother for runners)
    const OBJECTS_EVERY_MS = 10000; // trees, rocks, ladders… on your map: at most every 10 s, only when they change
    const RT_KEY = 'dsLiveMap_fb_rt', PAUSE_KEY = 'dsLiveMap_paused', HEAT_KEY = 'dsLiveMap_heat';
    const CLEAN_KEY = 'dsLiveMap_cleaned', HEATLOG_KEY = 'dsLiveMap_heatlog', DOORS_KEY = 'dsLiveMap_doors2';   // v2: door spots were recorded wrong before 4.14 (start of the walk, not the door)
    const CLEAN_EVERY_MS = 6 * 3600 * 1000;     // each browser tidies the database at most every 6 hours
    const LIVE_STALE_MS = 2 * 60 * 1000;        // live scenes nobody has updated for 2 minutes
    const PLAYER_GONE_MS = 14 * 24 * 3600 * 1000; // players not seen for 14 days (frees their name)
    const HEAT_KEEP_DAYS = 3;                   // your own heatmap days older than this

    const DB = DB_URL.replace(/\/+$/, '');
    // used by the map-objects code and the respawn timers (declared up here so they exist before anything reads them)
    const DEPLETED_RE = /(_stump|_depleted|_empty|^empty_rock|^empty_[a-z_]+)$/;
    const origByMap = new Map();     // map -> Map("x_y" -> resource name seen there)
    let objectsError = '';
    const keyFor = s => String(s).replace(/[.#$\[\]\/]/g, '_').slice(0, 60);

    /* ---------------- invisible anonymous sign-in (no account, nothing to type) ----------------
       Each browser gets its own random ID, so nobody else can move your dot. */
    const A = {
        token: null, refresh: null, uid: null, expires: 0, _p: null,
        save() { try { localStorage.setItem(RT_KEY, this.refresh); } catch (e) { /* ignore */ } },
        async post(url, body, form) {
            const r = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' },
                body: form ? body : JSON.stringify(body),
            });
            const j = await r.json().catch(() => ({}));
            if (!r.ok) { const e = new Error((j.error && j.error.message) || ('HTTP ' + r.status)); e.status = r.status; throw e; }
            return j;
        },
        async signUp() {
            const j = await this.post(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${API_KEY}`, { returnSecureToken: true });
            this.token = j.idToken; this.refresh = j.refreshToken; this.uid = j.localId;
            this.expires = Date.now() + (parseInt(j.expiresIn, 10) - 120) * 1000;
            this.save();
        },
        async refreshNow() {
            const j = await this.post(`https://securetoken.googleapis.com/v1/token?key=${API_KEY}`,
                'grant_type=refresh_token&refresh_token=' + encodeURIComponent(this.refresh), true);
            this.token = j.id_token; this.refresh = j.refresh_token; this.uid = j.user_id;
            this.expires = Date.now() + (parseInt(j.expires_in, 10) - 120) * 1000;
            this.save();
        },
        getToken() {   // one sign-in/refresh at a time
            if (this.token && Date.now() < this.expires) return Promise.resolve(this.token);
            if (!this._p) {
                this._p = (async () => {
                    if (!this.refresh) { try { this.refresh = localStorage.getItem(RT_KEY); } catch (e) { /* ignore */ } }
                    if (this.refresh) { try { await this.refreshNow(); return; } catch (e) { this.refresh = null; } }
                    await this.signUp();
                })().finally(() => { this._p = null; });
            }
            return this._p.then(() => this.token);
        },
        // Transfer code = this browser's login token. Using it in another browser makes that browser "you".
        async useCode(code) {
            const old = this.refresh;
            this.refresh = code.trim(); this.token = null; this.expires = 0;
            try { await this.refreshNow(); } catch (e) { this.refresh = old; throw new Error("That code didn't work."); }
        },
    };

    // Shared writes go out together with this browser's "last write" time, which the database rules use as a rate limit.
    const SV = { '.sv': 'timestamp' };
    async function writeWithThrottle(kind, path, value) {
        const token = await A.getToken();
        const body = { [path]: value, [`throttle/${A.uid}/${kind}`]: SV };
        return fetch(`${DB}/.json?auth=${token}`, { method: 'PATCH', body: JSON.stringify(body) });
    }

    /* ---------------- read state from the game ----------------
       Game globals (flatmmo.com/js/*.js): Globals.local_username, players[name], current_map,
       current_town_label, active_animations[name].animation_name, TILE_SIZE (64).
       players[name]: x/y = tile, client_x/client_y = pixels following the walk,
       client_pathing = remaining walk waypoints (pixels), hp/max_hp, total_level, in_combat_ticker. */
    const g = (fn, fallback) => { try { const v = fn(); return v === undefined ? fallback : v; } catch (e) { return fallback; } };

    /* Where a character really is. The game moves characters on screen only while it's drawing (2 px a frame walking,
       4 px running, about 60 frames a second), and browsers stop that in background tabs, so positions would freeze and
       then jump. When this tab is hidden, work it out instead: from the tile the server last gave (where the current
       walk started) along the walk's path, at the game's own speed. */
    const walkTrack = new Map();   // name -> { key, t0, sx, sy, path }
    function truePos(name, p, ts) {
        const visible = !document.hidden;
        if (visible && typeof p.client_x === 'number') return [p.client_x / ts, p.client_y / ts];
        const path = (Array.isArray(p.client_pathing) ? p.client_pathing : []).map(q => [q.x / ts, q.y / ts]);
        const sx = parseFloat(p.x), sy = parseFloat(p.y);
        const key = sx + ',' + sy + '|' + path.map(q => q.join(',')).join(' ');
        let tr = walkTrack.get(name);
        if (!tr || tr.key !== key) {   // a new walk (or new server tile): start from the server's tile now
            tr = { key, t0: Date.now(), sx: isFinite(sx) ? sx : (p.client_x || 0) / ts, sy: isFinite(sy) ? sy : (p.client_y || 0) / ts, path };
            walkTrack.set(name, tr);
            if (walkTrack.size > 300) walkTrack.delete(walkTrack.keys().next().value);
        }
        const speed = (p.is_running ? 4 : 2) * 60 / ts;   // tiles per second
        let left = speed * (Date.now() - tr.t0) / 1000, x = tr.sx, y = tr.sy;
        for (const [nx, ny] of tr.path) {   // like the game: both axes step toward the next point at the same time
            const need = Math.max(Math.abs(nx - x), Math.abs(ny - y));
            if (left >= need) { x = nx; y = ny; left -= need; continue; }
            x += Math.sign(nx - x) * Math.min(Math.abs(nx - x), left); y += Math.sign(ny - y) * Math.min(Math.abs(ny - y), left);
            break;
        }
        return [x, y];
    }
    function readState() {
        try {
            if (typeof Globals === 'undefined' || !Globals.local_username || typeof players === 'undefined') return null;
            const name = Globals.local_username;
            const me = players[name];
            if (!me) return null;
            const ts = (typeof TILE_SIZE === 'number' && TILE_SIZE > 0) ? TILE_SIZE : 64;
            let x, y;
            [x, y] = truePos(name, me, ts);
            if (!isFinite(x) || !isFinite(y)) return null;

            let area = g(() => current_town_label, '');
            if (!area || area === 'None' || area === 'n/a') area = '';

            let act = g(() => active_animations[name].animation_name, '') || '';
            if (me.in_combat_ticker > 0 && (act === '' || act === 'stand')) act = 'fight';

            const path = Array.isArray(me.client_pathing)
                ? me.client_pathing.slice(0, 60).map(p => Math.round(p.x / ts) + ',' + Math.round(p.y / ts)).join(' ')
                : '';

            const s = {
                name: String(name).slice(0, 40),
                map: String((typeof current_map === 'string' && current_map) || me.current_map_name || 'unknown').slice(0, 60),
                x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100,
                tx: Math.round(x), ty: Math.round(y),
                area: String(area).slice(0, 40),
                act: String(act).slice(0, 24),
                path: path.slice(0, 600),
                fl: !!me.face_left,
            };
            if (isFinite(+me.hp)) s.hp = +me.hp;
            if (isFinite(+me.max_hp)) s.mhp = +me.max_hp;
            if (isFinite(+me.total_level)) s.lvl = +me.total_level;
            return s;
        } catch (e) { return null; }
    }

    /* ---------------- "where I've been today" (for the heatmap) ---------------- */
    const today = () => new Date().toISOString().slice(0, 10);   // UTC day
    let heat = { day: today(), maps: {} };   // map -> Set of "x,y"
    try {
        const raw = JSON.parse(localStorage.getItem(HEAT_KEY) || 'null');
        if (raw && raw.day === today()) for (const [m, list] of Object.entries(raw.maps)) heat.maps[m] = new Set(list);
    } catch (e) { /* ignore */ }
    const heatDirty = new Set();
    let heatLastSave = 0, heatInFlight = false;

    function noteHeat(s) {
        if (heat.day !== today()) { heat = { day: today(), maps: {} }; heatDirty.clear(); }
        const set = heat.maps[s.map] || (heat.maps[s.map] = new Set());
        const k = Math.floor(s.x + 0.01) + ',' + Math.floor(s.y + 0.01);
        if (!set.has(k) && set.size < 600) { set.add(k); heatDirty.add(s.map); }
    }

    async function saveHeat(name) {
        if (heatInFlight || !heatDirty.size || Date.now() - heatLastSave < HEAT_EVERY_MS) return;
        heatInFlight = true; heatLastSave = Date.now();
        try {
            try { localStorage.setItem(HEAT_KEY, JSON.stringify({ day: heat.day, maps: Object.fromEntries(Object.entries(heat.maps).map(([m, s]) => [m, [...s]])) })); } catch (e) { /* ignore */ }
            const token = await A.getToken();
            for (const m of [...heatDirty]) {
                const val = [...heat.maps[m]].join(' ').slice(0, 4000);
                const r = await fetch(`${DB}/heat/${heat.day}/${encodeURIComponent(keyFor(m))}/${encodeURIComponent(keyFor(name))}.json?auth=${token}`,
                    { method: 'PUT', body: JSON.stringify(val) });
                if (r.ok) { heatDirty.delete(m); logHeat(heat.day, keyFor(m)); }
            }
        } catch (e) { /* try again later */ } finally { heatInFlight = false; }
    }

    /* ---------------- sprites: your look, map objects, NPCs and other players ----------------
       Character parts are drawn in this order; each comes from images/animations/<pose>/<part>1.png. */
    const PARTS = ['body', 'necklace', 'head', 'hair', 'hat', 'legs', 'boots', 'gloves', 'weapon'];
    const r2 = v => Math.round(v * 100) / 100;
    function lookOf(username) {
        try {
            const a = active_animations[username];
            if (!a) return '';
            let folder = '', frames = 1, speed = 50;
            const files = PARTS.map(p => {
                if (a[p] && a[p].FRAMES > frames) { frames = a[p].FRAMES; speed = a[p].SPEED; }
                const src = a[p] && a[p].images && a[p].images[0] && a[p].images[0].src || '';
                const m = /animations\/([^/]+)\/(.+?)1\.png/.exec(src);
                if (!m) return '';
                folder = folder || m[1];
                return m[2];
            });
            // "pose.frames.speed:part,part,…" (dots: the database rules allow them in live scenes) so the website can play the animation at the game's speed
            const anim = folder + (frames > 1 ? `.${Math.min(frames, 99)}.${Math.min(Math.max(+speed || 0, 0), 999)}` : '');
            return files.some(Boolean) ? (anim + ':' + files.join(',')).slice(0, 700) : '';
        } catch (e) { return ''; }
    }
    // what an NPC is doing right now: [animation, frames, speed], read from its animation sheet (images/npcs/<name>_<anim>1.png)
    function npcAnim(n) {
        try {
            const a = n.animation || {};
            const src = (a.images && a.images[0] && a.images[0].src) || '';
            const m = /npcs\/(.+?)1\.png/.exec(src);
            let anim = a.animation_name || (m && m[1].startsWith(n.name + '_') ? m[1].slice(n.name.length + 1) : 'stand');
            anim = String(anim).replace(/[^A-Za-z0-9_]/g, '').slice(0, 30) || 'stand';
            const frames = Math.min(Math.max(parseInt(a.FRAMES, 10) || 2, 1), 99), speed = Math.min(Math.max(parseInt(a.SPEED, 10) || 50, 0), 999);
            return [anim, frames, speed];
        } catch (e) { return ['stand', 2, 50]; }
    }
    // for the hover card on the website: shown name, hp, max hp, and flags (a = aggressive, c = in combat, s = shiny)
    function npcInfo(n) {
        try {
            const label = String(n.label || '').replace(/[^A-Za-z0-9_. -]/g, '').slice(0, 30);
            const hp = Math.max(0, Math.min(999999, parseInt(n.hp, 10) || 0)), mhp = Math.max(0, Math.min(999999, parseInt(n.max_hp, 10) || 0));
            return [label, hp, mhp, (n.is_aggressive ? 'a' : '') + (n.in_combat ? 'c' : '') + (n.is_shiny ? 's' : '')];
        } catch (e) { return ['', 0, 0, '']; }
    }
    function sceneOf(me) {
        const ts = (typeof TILE_SIZE === 'number' && TILE_SIZE > 0) ? TILE_SIZE : 64;
        let npcList = '', others = '';
        try {
            npcList = Object.values(npcs).filter(n => n && !n.is_hidden).slice(0, 80).map(n => [
                String(n.uuid).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 8), String(n.name).replace(/[^A-Za-z0-9_.-]/g, ''), r2(n.client_x / ts), r2(n.client_y / ts), n.width || 1, n.height || 1, n.is_facing_left ? 1 : 0,
                ...npcAnim(n), ...npcInfo(n),
            ].join('|')).join(';').slice(0, 12000);
        } catch (e) { /* no npcs */ }
        try {
            others = Object.keys(players).filter(u => u !== me && players[u] && typeof players[u].client_x === 'number').slice(0, 50).map(u => [
                String(u).replace(/[^A-Za-z0-9_. -]/g, '').slice(0, 30), ...truePos(u, players[u], ts).map(r2), players[u].face_left ? 1 : 0, lookOf(u),
            ].join('|')).join(';').slice(0, 20000);
        } catch (e) { /* no players */ }
        return { npcs: npcList, others };
    }
    function objectsOf() {
        try {
            const orig = origByMap.get(g(() => current_map, '')) || new Map();
            // Every entry must pass the database's format check, or the whole map's objects are refused: so round the
            // position (the server sends it as text, sometimes with decimals), keep names to letters/digits/_ , skip
            // anything broken, and stop at a whole entry before the 30000-character limit (never cut one in half).
            const recs = [];
            for (const o of map_objects.slice(0, 800)) {
                // unusual characters are encoded: '-' becomes '_x2d_' (the website turns it back)
                const raw = DEPLETED_RE.test(o.filename) && orig.get(o.x + '_' + o.y) || o.filename;   // a mined rock is saved as the rock
                const name = String(raw || '').replace(/[^A-Za-z0-9_]/g, c => '_x' + c.charCodeAt(0).toString(16) + '_').slice(0, 60), x = Math.round(Number(o.x)), y = Math.round(Number(o.y));
                if (!name || !/[A-Za-z0-9]/.test(name) || !Number.isFinite(x) || !Number.isFinite(y)) continue;
                const rec = [name, x, y, (o.contains_shadow_layer_images ? 's' : '') + (o.contains_lower_layer_images ? 'l' : '') + (o.contains_upper_layer_images ? 'u' : '')].join('|');
                recs.push(rec);
            }
            recs.sort();   // the game resends objects in any order: sorted, the same objects give the same list
            const out = []; let len = 0;
            for (const rec of recs) { if (len + rec.length + 1 > 29900) break; out.push(rec); len += rec.length + 1; }
            objectsError = '';
            return out.join(';');
        } catch (e) { objectsError = String(e && e.message || e).slice(0, 120); console.warn('[live map] reading map objects failed:', e); return ''; }
    }
    // Self-learning map: every map you visit is remembered on the website for everyone (world/maps).
    const mapsNoted = new Set();
    const mapped = { places: 0, doors: 0 };   // what this session added to the map (shown in the panel)
    async function noteMap(s, token) {
        const key = s.map + '|' + s.area;
        if (mapsNoted.has(key)) return;
        let known = true;
        try { known = (await (await fetch(`${DB}/world/maps/${keyFor(s.map)}.json?auth=${token}`)).json()) !== null; } catch (e) { /* assume known */ }
        const r = await writeWithThrottle('maps', `world/maps/${keyFor(s.map)}`, { t: SV, area: s.area || '' });
        if (r.ok) { mapsNoted.add(key); if (!known) { mapped.places++; renderBox(); } }
    }
    // Mobs and NPCs: which ones live on each map and where they stand, remembered for everyone (world/mobs/<map>), so the
    // website can show them and find them by name even when nobody is there. Per type: name|shown name|max hp|flags|spots,
    // flags a = aggressive, f = can be fought; up to 10 spots a tile or more apart. Merged with what's already saved.
    const MOBS_EVERY_MS = 30000;
    // Spots are clusters: sightings of one kind within 4 tiles are one spot (placed at their average), so a mob wandering
    // around doesn't leave a trail. A kind keeps at most as many spots as the most of it ever seen at once, the most-seen
    // spots first, so a one-off glitch spot from lag drops out. And after 30 s on a map, saved spots of a kind we can see
    // elsewhere but never near that spot are removed; a kind not seen at all in 45 s is removed (it comes back when seen).
    // Spawn points are fixed and each belongs to one mob, so every mob we see gets its own spot and keeps it while it
    // wanders (two mobs seen at once never share one, however close their spawns are). A mob that appears while we watch
    // shows its exact spawn tile: the spot is pinned there, and pinned spots win over guessed ones.
    // Each spot counts the separate visits it was confirmed on (saved as x.y.count): the website only shows spots seen on
    // 2+ visits (config mobMinSeen), so a one-off glitch never makes it onto the map. A respawn seen happening counts extra.
    const MOB_R = 4, MOB_TRIM_MS = 30000, MOB_GONE_MS = 45000;
    const mobMem = new Map();   // map -> { types: Map(name -> { label, mhp, flags:Set, cl:[{x,y,n,hit}], most, seen }), state, sent, at, visitAt }
    let mobMap = null, mobUuids = new Set();
    // the mobs on screen the moment the map changes belong to the map we left: never recorded on the new one
    let staleMobIds = new Set(), staleFor = null;
    function markStaleMobs(newMap) {
        staleFor = newMap; staleMobIds = new Set();
        // only ones we'd already seen on the old map (if the new map's mobs turn up a moment early, they're not stale)
        for (const n of Object.values(g(() => npcs, {}) || {})) {
            const id = n && String(n.uuid || n.id || ''); if (!id) continue;
            if (!mobUuids || mobUuids.has(id)) staleMobIds.add(id);
        }
    }
    function mobStr(types) {
        const out = []; let len = 0;
        for (const [name, t] of [...types].sort((p, q) => p[0].localeCompare(q[0]))) {
            const seen = new Set(), spots = [];
            for (const c of rankSpots(t.cl)) {
                const at = c.sx != null ? c.sx + '.' + c.sy : Math.round(c.x) + '.' + Math.round(c.y);
                if (seen.has(at) || spots.length >= 10) continue; seen.add(at);
                spots.push(at + '.' + Math.min(99, c.c || 0));
            }
            if (!spots.length) continue;
            const rec = [name, t.label, Math.min(t.mhp, 999999), [...t.flags].sort().join(''), spots.join(',')].join('|');
            if (len + rec.length + 1 > 9500) break;
            out.push(rec); len += rec.length + 1;
        }
        return out.join(';');
    }
    const rankSpots = cl => [...cl].sort((p, q) => (q.c || 0) - (p.c || 0) || (q.sx != null) - (p.sx != null) || q.n - p.n);   // most visits, pinned spawns, then most seen
    function mobType(types, name, label, mhp, flags) {
        let t = types.get(name);
        if (!t) { if (types.size >= 60) return null; types.set(name, t = { label: '', mhp: 0, flags: new Set(), cl: [], most: 0, seen: false }); }
        if (label) t.label = label;
        t.mhp = Math.max(t.mhp, mhp);
        for (const f of flags) t.flags.add(f);
        return t;
    }
    async function noteMobs(s, token) {
        let rec = mobMem.get(s.map);
        if (!rec) { rec = { types: new Map(), state: 'new', sent: '', at: 0, visitAt: 0 }; mobMem.set(s.map, rec); }
        if (mobMap !== s.map) {   // arrived (again): start this visit's checks afresh
            mobMap = s.map; rec.visitAt = Date.now(); mobUuids = null; rec.byId = new Map(); rec.counted = false;
            for (const t of rec.types.values()) { t.seen = false; for (const c of t.cl) c.hit = false; }
        }
        if (rec.state === 'new') {   // what's already saved for this map, once
            rec.state = 'loading';
            try {
                const old = await (await fetch(`${DB}/world/mobs/${encodeURIComponent(keyFor(s.map))}.json?auth=${token}`)).json();
                for (const r of String(old || '').split(';').filter(Boolean)) {
                    const [name, label, mhp, flags, spots] = r.split('|');
                    const t = mobType(rec.types, name, label, +mhp || 0, flags || ''); if (!t) continue;
                    for (const sp of new Set(String(spots || '').split(',').filter(Boolean))) {
                        const [x, y, cnt] = sp.split('.').map(Number);
                        if (Number.isFinite(x) && Number.isFinite(y) && t.cl.length < 12 && !t.cl.some(c => Math.round(c.x) === x && Math.round(c.y) === y)) t.cl.push({ x, y, n: 3, hit: false, c: Number.isFinite(cnt) ? cnt : 0 });
                    }
                }
                rec.sent = mobStr(rec.types);
            } catch (e) { /* start fresh */ }
            rec.state = 'ready';
        }
        if (rec.state !== 'ready') return;
        const ts = (typeof TILE_SIZE === 'number' && TILE_SIZE > 0) ? TILE_SIZE : 64;
        const counts = new Map(), firstScan = !mobUuids, nowUuids = new Set(), byKind = new Map();
        for (const n of Object.values(g(() => npcs, {}) || {})) {
            if (!n || n.is_hidden || !n.name) continue;
            const name = String(n.name).replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 40); if (!name) continue;
            if (/_pet$/i.test(name)) continue;   // players' pets follow their owner around: not worth remembering
            const nid = String(n.uuid || n.id || '');
            if (nid && staleFor === s.map && staleMobIds.has(nid)) continue;   // still on screen from the map we left
            const [label, , mhp] = npcInfo(n);
            const t = mobType(rec.types, name, label, mhp, (n.is_aggressive ? 'a' : '') + (mhp > 0 ? 'f' : '')); if (!t) continue;
            t.seen = true; counts.set(name, (counts.get(name) || 0) + 1);
            const x = Math.round(n.client_x / ts), y = Math.round(n.client_y / ts), id = String(n.uuid || n.id || '');
            if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) >= 1000 || Math.abs(y) >= 1000) continue;
            if (id) nowUuids.add(id);
            if (!byKind.has(name)) byKind.set(name, []);
            byKind.get(name).push({ x, y, id, spawned: !!id && !firstScan && !mobUuids.has(id) });
        }
        if (!rec.byId) rec.byId = new Map();   // mob id -> its spot, for as long as we watch it
        for (const [name, list] of byKind) {
            const t = rec.types.get(name), used = new Set();
            const settle = (c, m) => {
                used.add(c); c.hit = true; c.n = Math.min(c.n + 1, 1000);
                if (m.spawned) { if (c.sx == null) c.c = (c.c || 0) + 1; c.sx = m.x; c.sy = m.y; c.x = m.x; c.y = m.y; c.n = Math.min(c.n + 5, 1000); }
                else if (c.sx == null) { const w = Math.min(c.n, 30); c.x = (c.x * w + m.x) / (w + 1); c.y = (c.y * w + m.y) / (w + 1); }
                if (m.id) rec.byId.set(m.id, c);
            };
            // 1. mobs we've been following keep their spot; a fresh spawn claims the spot at its tile
            const rest = [];
            for (const m of list) {
                const c = m.id && !m.spawned && rec.byId.get(m.id);
                if (c && t.cl.includes(c) && !used.has(c)) settle(c, m); else rest.push(m);
            }
            // 2. the others go to the nearest free spot within reach (spawns: within 1 tile), closest pairs first
            const pairs = [];
            for (const m of rest) for (const c of t.cl) {
                const d = Math.max(Math.abs(c.x - m.x), Math.abs(c.y - m.y));
                if (d <= (m.spawned ? 1 : MOB_R)) pairs.push([d, m, c]);
            }
            pairs.sort((p, q) => p[0] - q[0]);
            const done = new Set();
            for (const [, m, c] of pairs) { if (done.has(m) || used.has(c)) continue; settle(c, m); done.add(m); }
            // 3. no free spot near: a new one (two mobs seen at once never share a spot)
            for (const m of rest) if (!done.has(m) && t.cl.length < 12) { const c = { x: m.x, y: m.y, n: 0, hit: false }; t.cl.push(c); settle(c, m); }
        }
        mobUuids = nowUuids;
        for (const id of [...rec.byId.keys()]) if (!nowUuids.has(id)) rec.byId.delete(id);
        for (const [name, k] of counts) { const t = rec.types.get(name); t.most = Math.max(t.most, k); }
        // tidy up once we've been here long enough to have seen every real spot
        const stay = Date.now() - rec.visitAt;
        if (stay > MOB_TRIM_MS) {
            if (!rec.counted) {   // one more visit for every spot confirmed on this one (once per visit)
                rec.counted = true;
                for (const t of rec.types.values()) if (t.seen) for (const c of t.cl) if (c.hit) c.c = (c.c || 0) + 1;
            }
            for (const [name, t] of rec.types) {
                if (t.seen) {
                    t.cl = t.cl.filter(c => c.hit);   // spots nobody has seen it near this visit
                    if (t.cl.length > Math.max(1, t.most)) t.cl = rankSpots(t.cl).slice(0, Math.max(1, t.most));   // no more spots than the most seen at once
                } else if (stay > MOB_GONE_MS) rec.types.delete(name);
            }
        }
        const str = mobStr(rec.types);
        if (!str || str === rec.sent || Date.now() - rec.at < MOBS_EVERY_MS) return;   // (players can't delete a map's list: admins can)
        rec.at = Date.now();
        const r = await writeWithThrottle('mobs', `world/mobs/${keyFor(s.map)}`, str);
        if (r.ok) rec.sent = str;
    }
    let crowd = 0, mobNoteAt = 0;
    let sceneAt = 0, sceneLast = '', sceneInFlight = false, lookLast = '', objectsSent = {}, objectsAt = 0;
    // When you go through a door, the game swaps the map name and the room's objects at slightly different moments.
    // So after a map change, wait until the objects have really switched over (or long enough that they must have).
    let curMap = null, mapSince = 0, objectsAtChange = '', objsLast = '', objsSince = 0, propsNote = '', propsShown = '';
    // Teleports and map edges can leave the old map's objects in place for a while after the name changes, so a list is
    // never saved for a map if it's (nearly) the same as the list of the map we came from, or one seen on another map.
    let prevMapObjs = '', curMapWasSet = false;
    const objsSeenOn = new Map();   // objects list -> the map it was saved for
    const sameObjs = (x, y) => {
        if (!x || !y) return false; if (x === y) return true;
        const a = new Set(x.split(';')), b = y.split(';'); if (Math.min(a.size, b.length) < 5) return false;
        return b.filter(q => a.has(q)).length >= 0.9 * Math.min(a.size, b.length);
    };
    async function shareScene(s) {
        if (sceneInFlight) return;
        sceneInFlight = true;
        try {
            if (s.map !== curMap) {
                if (curMap) prevMapObjs = objectsSent[curMap] || objsLast || '';   // what the map we're leaving had (saved list first)
                curMapWasSet = !!curMap;   // the first map after loading the page: nothing to wait for
                if (curMap) markStaleMobs(s.map);
                curMap = s.map; mapSince = Date.now();
            }
            const since = Date.now() - mapSince;
            if (since < 1500) return;   // let the new map finish loading before sharing anything about it
            const token = await A.getToken();
            const mapKey = encodeURIComponent(keyFor(s.map));
            await noteMap(s, token);
            if (lite) return;   // lite mode: position and map name only
            const look = lookOf(Globals.local_username);
            if (look && look !== lookLast) {
                const r = await fetch(`${DB}/looks/${encodeURIComponent(keyFor(s.name))}.json?auth=${token}`, { method: 'PUT', body: JSON.stringify(look) });
                if (r.ok) lookLast = look;
            }
            const sc = sceneOf(Globals.local_username), key = sc.npcs + '#' + sc.others;
            // busy maps (events like crab rave): the scene is big, so share it less often to keep the connection free
            crowd = (sc.npcs ? sc.npcs.split(';').length : 0) + (sc.others ? sc.others.split(';').length : 0);
            const sceneGap = crowd > 100 ? 4000 : crowd > 40 ? 2000 : SCENE_EVERY_MS;
            if (Date.now() - sceneAt > sceneGap && (key !== sceneLast || Date.now() - sceneAt > 10000)) {
                sceneAt = Date.now();
                const r = await writeWithThrottle('live', `world/live/${keyFor(s.map)}`, { t: SV, v: vcode(VERSION), npcs: sc.npcs, others: sc.others });
                if (r.ok) sceneLast = key;
            }
            const objs = objectsOf();
            if (objs !== objsLast) { objsLast = objs; objsSince = Date.now(); }
            // Busy towns resend their objects all the time (trees chopped, rocks mined…), so don't wait for a long quiet
            // spell: a short one is enough to be past a door swap, and after 10 s on a map save it regardless.
            const steady = Date.now() - objsSince > 1200 || since > 10000;
            // still the list of the map we just left (or of another map we've seen)? then the new one hasn't arrived
            const otherMap = [...objsSeenOn].find(([o, m]) => m !== s.map && sameObjs(o, objs));
            const knownHere = !!objs && (objectsSent[s.map] === objs || objsSeenOn.get(objs) === s.map);   // the list we saved for this very map
            const switched = knownHere || (!!objs && !sameObjs(objs, prevMapObjs) && !otherMap) || (!curMapWasSet && !!objs);
            const n = objs ? objs.split(';').length : 0;
            // mobs too: after a teleport the old map's mobs stay on screen for a moment, so only note them once this map's
            // objects have really arrived (or the map has none at all)
            if ((switched || (!objs && since > 4000)) && steady && Date.now() - mobNoteAt > (crowd > 100 ? 3000 : crowd > 40 ? 1500 : 0)) {
                mobNoteAt = Date.now(); await noteMobs(s, token).catch(() => {});
            }
            if (!objs) propsNote = objectsError ? 'error: ' + objectsError + ' (tell the map owner)'
                : `no objects found (game list: ${(() => { try { return Array.isArray(map_objects) ? map_objects.length + ' items' : typeof map_objects; } catch (e) { return 'missing'; } })()})`;
            else if (objectsSent[s.map] === objs) propsNote = `saved (${n})`;
            else if (!switched || since <= 3000 || !steady) propsNote = 'waiting for the map to settle…';
            if (objs && steady && switched && since > 3000 && objectsSent[s.map] !== objs && Date.now() - objectsAt > OBJECTS_EVERY_MS) {
                objectsAt = Date.now();
                const r = await writeWithThrottle('props', `world/props/${keyFor(s.map)}`, objs);
                if (r.ok) { objectsSent[s.map] = objs; objsSeenOn.set(objs, s.map); if (objsSeenOn.size > 60) objsSeenOn.delete(objsSeenOn.keys().next().value); propsNote = `saved (${n})`; }
                else propsNote = `refused by the database (${r.status}), ${n} objects. Tell the map owner.`;
            }
            if (propsNote !== propsShown) { propsShown = propsNote; renderBox(); }
        } catch (e) { /* try again next tick */ } finally { sceneInFlight = false; }
    }

    /* ---------------- update check: compare with the copy hosted on GitHub ---------------- */
    let updateRequired = false, latestVersion = null;
    async function checkVersion() {
        try {
            const txt = await (await fetch(SCRIPT_URL + '?t=' + Date.now(), { cache: 'no-store' })).text();
            const latest = (/@version\s+([\d.]+)/.exec(txt) || [])[1];
            const min = (/MIN_VERSION\s*=\s*'([\d.]+)'/.exec(txt) || [])[1];
            latestVersion = latest && vcode(latest) > vcode(VERSION) ? latest : null;
            const mustUpdate = !!(min && vcode(min) > vcode(VERSION));
            if (mustUpdate && !updateRequired) markOffline();
            updateRequired = mustUpdate;
            if (updateRequired) setStatus('bad', 'Update needed: click here');
            renderBox();
        } catch (e) { /* offline or GitHub down: try again later */ }
    }

    /* ---------------- tidying the database (the free plan has no server jobs, so the scripts do it) ---------------- */
    function logHeat(day, mapKey) {
        try {
            const log = JSON.parse(localStorage.getItem(HEATLOG_KEY) || '{}');
            (log[day] = log[day] || []).includes(mapKey) || log[day].push(mapKey);
            localStorage.setItem(HEATLOG_KEY, JSON.stringify(log));
        } catch (e) { /* ignore */ }
    }
    async function cleanUp(myName) {
        try {
            if (Date.now() - (+localStorage.getItem(CLEAN_KEY) || 0) < CLEAN_EVERY_MS) return;
            localStorage.setItem(CLEAN_KEY, String(Date.now()));
        } catch (e) { return; }
        try {
            const token = await A.getToken(), now = Date.now();
            const get = async q => { const r = await fetch(`${DB}/${q}${q.includes('?') ? '&' : '?'}auth=${token}`); return r.ok ? (await r.json()) || {} : {}; };
            const remove = async (path, keys) => {   // one request deletes many children
                if (!keys.length) return;
                const body = {}; for (const k of keys) body[k] = null;
                await fetch(`${DB}/${path}.json?auth=${token}`, { method: 'PATCH', body: JSON.stringify(body) });
            };
            const byTime = (path, before) => get(`${path}.json?orderBy=${encodeURIComponent('"t"')}&endAt=${before}`);
            // 1. live scenes for maps nobody is on any more
            await remove('world/live', Object.keys(await byTime('world/live', now - LIVE_STALE_MS)));
            // 2. players gone for two weeks (never yourself)
            await remove('players', Object.keys(await byTime('players', now - PLAYER_GONE_MS)).filter(k => k !== keyFor(myName)));
            // 3. world event sightings older than a day
            await remove('world/sightings', Object.keys(await byTime('world/sightings', now - 864e5)));
            // 2b. crowd heatmap days older than 3 days
            const days = Object.keys(await get('crowd.json?shallow=true')), cutoffDay = new Date(now - 3 * 864e5).toISOString().slice(0, 10), oldCrowd = {};
            for (const day of days.filter(d => d < cutoffDay).slice(0, 5)) for (const m of Object.keys(await get(`crowd/${day}.json?shallow=true`))) oldCrowd[`crowd/${day}/${m}`] = null;
            if (Object.keys(oldCrowd).length) await fetch(`${DB}/.json?auth=${token}`, { method: 'PATCH', body: JSON.stringify(oldCrowd) });
            // 3a. respawn timers older than 2 hours (the resource is surely back)
            const rs = await get('world/respawn.json'), oldRes = {};
            for (const [m, list] of Object.entries(rs)) for (const [pos, v] of Object.entries(list || {})) if (!v || v.t < now - 2 * 3600e3) oldRes[`world/respawn/${m}/${pos}`] = null;
            if (Object.keys(oldRes).length) await fetch(`${DB}/.json?auth=${token}`, { method: 'PATCH', body: JSON.stringify(oldRes) });
            // 3b. the old map objects (world/objects), replaced by world/props
            await remove('world/objects', Object.keys(await get('world/objects.json?shallow=true')));
            // 4. your own heatmap days older than a few days
            const log = JSON.parse(localStorage.getItem(HEATLOG_KEY) || '{}');
            const cutoff = new Date(now - HEAT_KEEP_DAYS * 864e5).toISOString().slice(0, 10);
            for (const day of Object.keys(log)) {
                if (day >= cutoff) continue;
                await remove(`heat/${day}`, log[day].map(m => `${m}/${keyFor(myName)}`));
                delete log[day];
            }
            localStorage.setItem(HEATLOG_KEY, JSON.stringify(log));
        } catch (e) { console.warn('[live map] clean-up', e); }
    }

    /* ---------------- send loop ---------------- */
    let paused = false, inFlight = false, lastSent = null, lastSentAt = 0, backoffUntil = 0;
    // lite mode: share only your position (no players, mobs, objects, doors or events from your screen), for slow
    // connections and busy events
    const LITE_KEY = 'dsLiveMap_lite';
    let lite = false;
    try { lite = localStorage.getItem(LITE_KEY) === '1'; } catch (e) { /* ignore */ }
    try { paused = localStorage.getItem(PAUSE_KEY) === '1'; } catch (e) { /* ignore */ }

    async function put(state, retried) {
        const token = await A.getToken();
        const body = Object.assign({}, state, { uid: A.uid, online: true, v: vcode(VERSION), t: { '.sv': 'timestamp' } });
        const r = await fetch(`${DB}/players/${encodeURIComponent(keyFor(state.name))}.json?auth=${token}`, { method: 'PUT', body: JSON.stringify(body) });
        if (r.status === 401 && !retried) {
            const j = await r.json().catch(() => ({}));
            if (/expired/i.test(j.error || '')) { A.expires = 0; return put(state, true); }
            // The map's owner can block a browser or hide a name: say so instead of "name taken".
            const flag = async p => (await fetch(`${DB}/${p}.json?auth=${token}`)).json().catch(() => null);
            if (await flag(`blocked/${A.uid}`) === true) { const e = new Error('This browser has been blocked from the live map by its owner.'); e.taken = true; throw e; }
            if (await flag(`hidden/${encodeURIComponent(keyFor(state.name))}`) === true) { const e = new Error('This name has been hidden from the live map by its owner.'); e.taken = true; throw e; }
            // A brand-new name has to be claimed together with the name rate limit (one new name per 10 minutes).
            const existing = await (await fetch(`${DB}/players/${encodeURIComponent(keyFor(state.name))}.json`)).json().catch(() => null);
            if (!existing) {
                const r2 = await writeWithThrottle('name', `players/${keyFor(state.name)}`, body);
                if (r2.ok) return;
                const e = new Error('You can only claim a new name every 10 minutes. Try again shortly.'); e.taken = true; throw e;
            }
            const e = new Error('That name is being used by another browser. Use a transfer code, or wait an hour.'); e.taken = true; throw e;
        }
        if (!r.ok) throw new Error('Map server said HTTP ' + r.status);
    }

    /* ---------------- doors: learn which spot leads where ----------------
       When the map changes while you're walking, note "tile on map A -> tile on map B". Teleports (scrolls, books,
       worship, /stuck) and deaths must not count, so a change only counts if:
         - you were walking in the second before it (teleports are cast standing still),
         - you weren't fighting or dead in the last few seconds,
         - your position didn't jump around on the old map first,
         - you'd reached the spot you were walking to (a teleport cast mid-walk leaves it tiles away).
       The website also ignores "doors" into a teleport landing spot (one tile reached from many different spots).
       It's kept in this browser and only shared once the same door has been seen twice; the website also wants a
       second player (or lots of uses) before it believes it. */
    const DOOR_SAMPLE_MS = 150;
    let doorBook = {};   // "A>B" -> [{ f: [x, y], to: [x, y], n, sent }]
    try { doorBook = JSON.parse(localStorage.getItem(DOORS_KEY) || '{}') || {}; } catch (e) { doorBook = {}; }
    const doorDirty = new Set();
    let hist = [], doorPending = null, doorLastWrite = 0;
    const near = (a, b) => Math.abs(a[0] - b[0]) <= 1 && Math.abs(a[1] - b[1]) <= 1;
    const tdist = (a, b) => Math.max(Math.abs(a.tx - b.tx), Math.abs(a.ty - b.ty));
    function doorSample() {
        if (paused || updateRequired) return;
        const s = readState(); if (!s) return;
        const me = g(() => players[Globals.local_username], null); if (!me) return;
        const now = Date.now();
        const ts = g(() => TILE_SIZE, 64) || 64, pth = Array.isArray(me.client_pathing) ? me.client_pathing : [];
        const h = { map: s.map, tx: s.tx, ty: s.ty, t: now,
            dest: pth.length ? [Math.round(pth[pth.length - 1].x / ts), Math.round(pth[pth.length - 1].y / ts)] : null,
            walk: pth.length > 0,
            fight: me.in_combat_ticker > 0 || (s.hp !== undefined && s.hp <= 0) };
        const last = hist[hist.length - 1];
        hist.push(h); hist = hist.filter(q => now - q.t < 6000);
        if (last && h.map !== last.map) {
            doorPending = null;
            const before = hist.filter(q => q.map === last.map && now - q.t < 2500);
            let i = before.length - 1;
            if (i > 0 && tdist(before[i], before[i - 1]) > 2) i--;   // the tile can switch a moment before the map name
            const from = before[i];
            const recent = before.slice(0, i + 1).filter(q => q.t >= from.t - 1200);
            const jumped = recent.some((q, k) => k > 0 && tdist(q, recent[k - 1]) > 2);
            const walked = recent.some((q, k) => q.walk || (k > 0 && tdist(q, recent[k - 1]) >= 1));
            const fought = hist.some(q => q.fight && now - q.t < 5000);
            // the door is where the walk was heading (the spot you clicked), else where you were last
            const dest = [...recent].reverse().find(q => q.dest);
            const f = dest && Math.max(Math.abs(dest.dest[0] - from.tx), Math.abs(dest.dest[1] - from.ty)) <= 6 ? dest.dest : [from.tx, from.ty];
            // a door switches the map as you step on it, so you're on (or next to) the spot you clicked; a teleport cast
            // mid-walk happens with the spot still tiles away
            const reached = !dest || Math.max(Math.abs(dest.dest[0] - from.tx), Math.abs(dest.dest[1] - from.ty)) <= 1;
            // going into / out of a building, cave or basement of the same map (m1002_1001 <-> m1002_1001_inside1) can't be a
            // teleport, so it counts even when you clicked the door while standing right next to it
            const base = m => (/^m\d+_\d+/.exec(m) || [''])[0];
            const sameSpot = base(last.map) && base(last.map) === base(h.map);
            if (from && now - from.t < 1500 && (walked || sameSpot) && (reached || sameSpot) && !jumped && !fought && !(last.map === 'unknown' || h.map === 'unknown'))
                doorPending = { a: last.map, f, b: h.map, at: now };
        }
        if (doorPending && h.map === doorPending.b && now - doorPending.at >= 350) {   // where you came out, once it has settled
            noteDoor(doorPending.a, doorPending.f, doorPending.b, [h.tx, h.ty]);
            doorPending = null;
        }
    }
    function noteDoor(a, f, b, to) {
        const key = a + '>' + b;
        const list = doorBook[key] || (doorBook[key] = []);
        let c = list.find(q => near(q.f, f) && near(q.to, to));
        if (c) c.n++; else { c = { f, to, n: 1 }; list.push(c); }
        list.sort((p, q) => q.n - p.n); list.length = Math.min(list.length, 6);
        const keys = Object.keys(doorBook);
        if (keys.length > 500) delete doorBook[keys.find(k => k !== key)];
        try { localStorage.setItem(DOORS_KEY, JSON.stringify(doorBook)); } catch (e) { /* storage full or blocked */ }
        if (!c.sent || c.n >= c.sent * 2) doorDirty.add(key);   // share at 1, 2, 4, 8… uses
    }
    async function shareDoors() {
        if (!lastSent || !doorDirty.size || Date.now() - doorLastWrite < 6000) return;
        const key = doorDirty.values().next().value;
        const [a, b] = key.split('>');
        // maps 2+ apart (not a building and its own map): a teleport rarely repeats from the same spot, so wait for 2 uses
        const ra = /^m(\d+)_(\d+)/.exec(a), rb = /^m(\d+)_(\d+)/.exec(b);
        const far = ra && rb && Math.max(Math.abs(ra[1] - rb[1]), Math.abs(ra[2] - rb[2])) >= 2;
        const good = (doorBook[key] || []).filter(q => q.n >= (far ? 2 : 1)).slice(0, 4);
        doorDirty.delete(key);
        if (!good.length || !A.uid) return;
        doorLastWrite = Date.now();
        const val = good.map(q => [q.f[0], q.f[1], q.to[0], q.to[1], Math.min(q.n, 9999)].join('|')).join(';');
        try {
            const r = await writeWithThrottle('links', `world/links/${keyFor(a)}/${keyFor(b)}/${A.uid}`, val);
            if (r.ok) { for (const q of good) { if (!q.sent) mapped.doors++; q.sent = q.n; } renderBox(); try { localStorage.setItem(DOORS_KEY, JSON.stringify(doorBook)); } catch (e) { /* fine */ } }
            else doorDirty.add(key);
        } catch (e) { doorDirty.add(key); }
    }
    for (const [key, list] of Object.entries(doorBook)) if (list.some(q => !q.sent || q.n >= q.sent * 2)) doorDirty.add(key);

    /* ---------------- sightings: world events ----------------
       Things that turn up for everyone and are worth walking to: meteors (and gem meteors), the alien that can break
       out of one, evil trees (each one separately), the bondfire and the super storm. Bosses and shinies are left out on purpose: a boss
       is different for everyone, and a shiny belongs to whoever found it. Each event on your screen goes to
       world/sightings (what, where, who saw it) at most once a minute; when one disappears while you're on its map (a
       meteor moves on, the alien leaves) it's marked gone, so nobody walks to an empty spot. Mobs and map objects both count. */
    const EVENTS = [
        { kind: 'meteor', re: /meteor/, label: f => /gem/.test(f) ? 'Gem meteor' : 'Meteor' },
        { kind: 'alien', re: /^alien(?!_fossil)/, label: () => 'Alien' },
        { kind: 'evil_tree', re: /evil_tree/, label: () => 'Evil tree' },
        { kind: 'bondfire', re: /bon_?d?_?fire/, label: f => /unlit|_out\b|_off\b|dead|empty|ash/.test(f) ? 'Bondfire (out)' : 'Bondfire' },
        // the super storm: the "Climb to Storm Event" way up in Everbrook, and the Giant Cloud up in the event sky maps
        { kind: 'storm', re: /storm_event|event_storm|super_storm|giant_cloud/, label: f => /giant_cloud/.test(f) ? 'Super storm (Giant Cloud)' : 'Super storm' },
    ];
    const NOT_EVENT = /_pet$|logs?$|artifact|fossil|scroll|pickaxe|fragment|nest|teleport|key$/;
    const norm = v => String(v || '').toLowerCase().replace(/\(.*?\)/g, '').trim().replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '');
    const eventOf = (...names) => {
        for (const n of names.map(norm)) { if (!n || NOT_EVENT.test(n)) continue; const ev = EVENTS.find(q => q.re.test(n)); if (ev) return { ev, n }; }
        return null;
    };
    const sightSent = new Map();   // id -> time reported
    const sightHere = new Map();   // id -> { map, last, v, gone } for events reported this visit
    let sightQueue = [], sightLast = 0;
    // Arriving on a map: events saved for it that we don't see within 12 s are marked gone too (the alien left, the
    // meteor moved on while nobody was looking). Aliens and evil trees count as still there within 4 tiles of the spot.
    let visit = { map: null }, recentSights = [];   // recentSights: every event saved in the last 2 hours (refreshed per map)
    async function loadVisit(v) {
        try {
            const token = await A.getToken();
            const r = await fetch(`${DB}/world/sightings.json?auth=${token}&orderBy=%22t%22&startAt=${Date.now() - 2 * 3600e3}`);
            const all = r.ok ? (await r.json()) || {} : {};
            recentSights = Object.entries(all).filter(([, q]) => q && q.kind && !q.gone).map(([id, q]) => ({ id, q }));
            v.cands = recentSights.filter(c => c.q.map === v.map);
        } catch (e) { v.cands = []; }
    }
    function lookForSightings() {
        if (paused || updateRequired || !lastSent) return;
        const s = readState(); if (!s || s.map === 'unknown') return;
        const ts = g(() => TILE_SIZE, 64) || 64, now = Date.now();
        const by = String(s.name).replace(/[^A-Za-z0-9_ -]/g, '').slice(0, 30) || 'someone';
        const found = [];
        for (const n of Object.values(g(() => npcs, {}) || {})) {
            if (!n || n.is_hidden) continue;
            const hit = eventOf(n.name, n.label); if (!hit) continue;
            found.push({ id: s.map + '_' + String(n.uuid), kind: hit.ev.kind, name: norm(n.name) || hit.ev.kind, label: hit.ev.label(hit.n),
                x: Math.round(n.client_x / ts), y: Math.round(n.client_y / ts), hp: parseInt(n.hp, 10) || 0, mhp: parseInt(n.max_hp, 10) || 0 });
        }
        const objs = g(() => map_objects, []) || [];
        for (const o of objs) {
            if (!o) continue;
            let hit = eventOf(o.filename);
            if (!hit) { try { hit = eventOf(...Object.values(o).filter(v => typeof v === 'string').slice(0, 12)); } catch (e) { /* odd object */ } }
            if (!hit) continue;
            const x = Math.round(Number(o.x)), y = Math.round(Number(o.y)); if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
            found.push({ id: `${s.map}_${hit.ev.kind}_${x}_${y}`, kind: hit.ev.kind, name: hit.n, label: hit.ev.label(hit.n), x, y, hp: 0, mhp: 0 });
        }
        if (visit.map !== s.map) { visit = { map: s.map, at: now, cands: null, seen: [], done: false }; loadVisit(visit); }
        for (const f of found) visit.seen.push({ kind: f.kind, x: f.x, y: f.y });
        if (visit.seen.length > 400) visit.seen = visit.seen.slice(-400);
        if (!visit.done && visit.cands && now - visit.at > 12000 && objs.length) {
            visit.done = true;
            for (const { id, q } of visit.cands) {
                const R = q.kind === 'alien' || q.kind === 'evil_tree' ? 4 : 1;
                if (visit.seen.some(f => f.kind === q.kind && Math.abs(f.x - q.x) <= R && Math.abs(f.y - q.y) <= R)) continue;
                if (sightHere.has(id) || sightQueue.some(x => x.id === id)) continue;
                const goneRec = (gid, g) => sightQueue.push({ id: gid, v: { t: SV, map: g.map, x: +g.x || 0, y: +g.y || 0, kind: g.kind, name: String(g.name || g.kind).replace(/[^A-Za-z0-9_]/g, '').slice(0, 40) || g.kind,
                    label: String(g.label || '').replace(/[^A-Za-z0-9_. -]/g, '').slice(0, 40), hp: Math.max(0, +g.hp || 0), mhp: Math.max(0, +g.mhp || 0), gone: true, by } });
                goneRec(id, q); q.gone = true;
                // the way up to the storm is gone: the whole storm is over, the Giant Cloud up in the sky too
                if (q.kind === 'storm' && !found.some(f => f.kind === 'storm')) for (const c of recentSights) {
                    if (c.q.kind !== 'storm' || c.q.gone || c.id === id || sightQueue.some(x => x.id === c.id)) continue;
                    c.q.gone = true; goneRec(c.id, c.q);
                }
            }
        }
        for (const f of found) {
            const id = f.id.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
            const v = { t: SV, map: s.map, x: Math.max(-5, Math.min(200, f.x)), y: Math.max(-5, Math.min(200, f.y)), kind: f.kind,
                name: String(f.name).replace(/[^A-Za-z0-9_]/g, '').slice(0, 40) || f.kind, label: f.label.replace(/[^A-Za-z0-9_. -]/g, '').slice(0, 40),
                hp: Math.max(0, f.hp), mhp: Math.max(0, f.mhp), by };
            const was = sightHere.get(id);
            sightHere.set(id, { map: s.map, last: now, v, gone: false });
            const changed = was && (was.gone || was.v.label !== v.label);   // came back, or the bondfire went out / was lit
            if (!changed && (now - (sightSent.get(id) || 0) < 60000 || sightQueue.some(q => q.id === id))) continue;
            sightQueue = sightQueue.filter(q => q.id !== id);
            sightQueue.push({ id, v });

        }
        // only one meteor falls at a time: seeing one means every other meteor saved is gone
        const meteorHere = found.find(f => f.kind === 'meteor');
        if (meteorHere) {
            const keep = meteorHere.id.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
            for (const c of recentSights) {
                if (c.q.kind !== 'meteor' || c.id === keep || c.q.gone) continue;
                c.q.gone = true;
                sightQueue = sightQueue.filter(x => x.id !== c.id);
                sightQueue.push({ id: c.id, v: { t: SV, map: c.q.map, x: +c.q.x || 0, y: +c.q.y || 0, kind: 'meteor', name: String(c.q.name || 'meteor').replace(/[^A-Za-z0-9_]/g, '').slice(0, 40) || 'meteor',
                    label: String(c.q.label || '').replace(/[^A-Za-z0-9_. -]/g, '').slice(0, 40), hp: 0, mhp: 0, gone: true, by } });
            }
        }
        // gone: reported on this map, not seen for 12 s while we're still here (and the map's objects have loaded)
        for (const [id, h] of sightHere) {
            if (h.map !== s.map) { sightHere.delete(id); continue; }
            if (h.gone || now - h.last < 12000 || !objs.length) continue;
            h.gone = true;
            sightQueue = sightQueue.filter(q => q.id !== id);
            sightQueue.push({ id, v: { ...h.v, t: SV, gone: true, by } });
        }
        if (sightQueue.length > 20) sightQueue = sightQueue.slice(-20);
    }
    async function shareSightings() {
        if (!sightQueue.length || Date.now() - sightLast < 3500 || !A.uid) return;
        const q = sightQueue.shift(); sightLast = Date.now();
        try { const r = await writeWithThrottle('sight', `world/sightings/${q.id}`, q.v); if (r.ok) sightSent.set(q.id, Date.now()); }
        catch (e) { /* skip this one */ }
    }

    /* ---------------- respawn timers ----------------
       Watches the resources on your map. When a rock, tree, plant or spot turns into its used-up version (empty_rock,
       oak_tree_stump, sunflower_depleted…) the spot goes to world/respawn/<map>/<x_y> with the time; when it comes back the
       spot is cleared and the time it took is learned. Your own typical time per resource goes to world/respawnTimes, so
       the website can say "back in about 20 s". Only changes you actually watch happen count. */
    const downAt = new Map();        // "map|x_y" -> { orig, at }
    const resTimes = {};             // resource -> [ms, …] (this browser)
    try { Object.assign(resTimes, JSON.parse(localStorage.getItem('dsLiveMap_respawn') || '{}')); } catch (e) { /* fresh */ }
    let resQueue = {}, resTimesDirty = new Set(), resLast = 0, resMap = null;
    function watchResources() {
        if (paused || updateRequired || !lastSent) return;
        const map = g(() => current_map, ''); if (!map) return;
        if (map !== resMap) { resMap = map; return; }   // just arrived: let the object list settle first
        if (!origByMap.has(map)) origByMap.set(map, new Map());
        const orig = origByMap.get(map), now = Date.now(), here = new Set();
        for (const o of g(() => map_objects, []) || []) {
            const pos = o.x + '_' + o.y, key = map + '|' + pos, name = String(o.filename || '');
            here.add(pos);
            if (DEPLETED_RE.test(name)) {
                const was = orig.get(pos);
                if (was && !downAt.has(key)) { downAt.set(key, { orig: was, at: now }); resQueue[`world/respawn/${keyFor(map)}/${pos}`] = { f: was.replace(/[^A-Za-z0-9_]/g, '').slice(0, 50), t: SV }; }
            } else {
                const d = downAt.get(key);
                if (d) {
                    downAt.delete(key);
                    resQueue[`world/respawn/${keyFor(map)}/${pos}`] = null;
                    const took = now - d.at;
                    if (d.orig === name && took > 2000 && took < 7200000) {
                        const list = resTimes[name] = (resTimes[name] || []).concat(took).slice(-15);
                        if (list.length >= 2) resTimesDirty.add(name);
                        try { localStorage.setItem('dsLiveMap_respawn', JSON.stringify(resTimes)); } catch (e) { /* fine */ }
                    }
                }
                orig.set(pos, name);
            }
        }
    }
    async function shareResources() {
        if (Date.now() - resLast < 1500 || !A.uid) return;
        const body = resQueue; resQueue = {};
        for (const name of [...resTimesDirty].slice(0, 5)) {
            const list = [...resTimes[name]].sort((a, b) => a - b), med = list[Math.floor(list.length / 2)];
            body[`world/respawnTimes/${name.replace(/[^A-Za-z0-9_]/g, '').slice(0, 50)}/${A.uid}`] = Math.round(Math.min(7200000, Math.max(1000, med)));
            resTimesDirty.delete(name);
        }
        if (!Object.keys(body).length) return;
        resLast = Date.now();
        try {
            const t = await A.getToken();
            body['throttle/' + A.uid + '/res'] = SV;
            const r = await fetch(`${DB}/.json?auth=${t}`, { method: 'PATCH', body: JSON.stringify(body) });
            if (!r.ok) for (const [k, v] of Object.entries(body)) if (k.startsWith('world/respawn/') && resQueue[k] === undefined) resQueue[k] = v;
        } catch (e) { for (const [k, v] of Object.entries(body)) if (k.startsWith('world/respawn/') && resQueue[k] === undefined) resQueue[k] = v; }
    }

    /* ---------------- crowd heatmap ----------------
       Once a minute: how many players (everyone the game shows you, not only script users) stand in each 2x2-tile patch
       of your map, added to today's totals in crowd/<day>/<map>. The database takes one count per map per minute, from
       whichever script gets there first, so a map with several script users isn't counted twice. */
    let crowdLast = 0;
    async function countCrowd() {
        if (paused || updateRequired || !lastSent || !A.uid || Date.now() - crowdLast < 60000) return;
        const s = readState(); if (!s || s.map === 'unknown') return;
        crowdLast = Date.now();
        const ts = g(() => TILE_SIZE, 64) || 64, cells = {};
        for (const p of Object.values(g(() => players, {}) || {})) {
            if (!p || typeof p.client_x !== 'number') continue;
            const k = Math.floor(p.client_x / ts / 2) + '_' + Math.floor(p.client_y / ts / 2);
            cells[k] = (cells[k] || 0) + 1;
        }
        if (!Object.keys(cells).length) return;
        const base = `crowd/${new Date().toISOString().slice(0, 10)}/${keyFor(s.map)}`, body = { [base + '/_t']: SV, ['throttle/' + A.uid + '/crowd']: SV };
        for (const [k, n] of Object.entries(cells)) body[`${base}/${k}`] = { '.sv': { increment: Math.min(n, 100) } };
        try { const t = await A.getToken(); await fetch(`${DB}/.json?auth=${t}`, { method: 'PATCH', body: JSON.stringify(body) }); }
        catch (e) { /* next minute */ }
    }

    const changed = (a, b) => !b || a.x !== b.x || a.y !== b.y || a.map !== b.map || a.path !== b.path
        || a.act !== b.act || a.area !== b.area || a.hp !== b.hp || a.lvl !== b.lvl || a.fl !== b.fl;

    async function tick() {
        if (paused || updateRequired || inFlight || Date.now() < backoffUntil) return;
        const s = readState();
        if (!s) return setStatus('wait', 'Waiting for the game to load…');
        if (lastSent) shareScene(s);   // after we own our name, so the look can be saved
        if (!changed(s, lastSent) && Date.now() - lastSentAt < HEARTBEAT_MS) { return; }

        inFlight = true;
        try {
            await put(s);
            lastSent = s; lastSentAt = Date.now();
            setStatus('live', `Live · ${s.area || s.map} (${s.tx}, ${s.ty})`);
        } catch (e) {
            console.warn('[live map]', e);
            const m = e.message || '';
            setStatus('bad', /Failed to fetch|NetworkError/i.test(m) ? "Can't reach the map server."
                : /ADMIN_ONLY_OPERATION|OPERATION_NOT_ALLOWED/i.test(m) ? 'Turn on Anonymous sign-in in Firebase' : m);
            backoffUntil = Date.now() + (e.taken ? 30000 : 3000);
        } finally { inFlight = false; }
    }

    function markOffline() {
        if (!A.token || !lastSent) return;
        try {
            fetch(`${DB}/players/${encodeURIComponent(keyFor(lastSent.name))}.json?auth=${A.token}`, {
                method: 'PATCH', keepalive: true, body: JSON.stringify({ online: false, path: '', t: { '.sv': 'timestamp' } }),
            }).catch(() => {});
        } catch (e) { /* page closing */ }
    }

    /* ---------------- little in-game pill + panel (bottom-left, next to the Art button) ---------------- */
    const css = `
      #dslm{position:fixed;left:68px;bottom:23px;z-index:99999;font:13px/1.45 Inter,system-ui,-apple-system,'Segoe UI',sans-serif;color:#ECE9E4}
      #dslm *{box-sizing:border-box}
      #dslm .pill{display:inline-flex;align-items:center;gap:7px;background:rgba(14,16,19,.9);border:1px solid #2A2E35;border-radius:999px;
        padding:5px 11px;cursor:pointer;user-select:none;max-width:320px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      #dslm .pill:hover{border-color:#E8A33D}
      #dslm .d{width:8px;height:8px;border-radius:50%;flex:none;background:#8B8F98}
      #dslm .box{position:absolute;left:0;bottom:36px;width:270px;background:#171A1F;border:1px solid #2A2E35;border-radius:12px;padding:12px}
      #dslm h4{margin:0 0 8px;font:700 13px/1.2 'JetBrains Mono',ui-monospace,monospace;color:#E8A33D}
      #dslm h5{margin:12px 0 4px;font:600 12px/1.2 Inter,sans-serif;color:#8B8F98;border-top:1px solid #2A2E35;padding-top:10px}
      #dslm button{font:inherit;color:#ECE9E4;background:transparent;border:1px solid #2A2E35;border-radius:999px;padding:5px 11px;cursor:pointer;margin:2px 4px 2px 0}
      #dslm button:hover{border-color:#E8A33D;color:#E8A33D}
      #dslm input{width:100%;margin:4px 0;padding:6px 9px;border-radius:8px;border:1px solid #2A2E35;background:#0E1013;color:#ECE9E4;font:12px monospace}
      #dslm .m{color:#8B8F98;font-size:12px;margin:6px 0 0}
      #dslm .bad{color:#FF7B7B} #dslm .good{color:#7CD992}
    `;
    const root = document.createElement('div');
    root.id = 'dslm';
    root.innerHTML = `<style>${css}</style>
      <div class="box" hidden>
        <h4>live map</h4>
        <div>Your dot is <b class="state"></b> on the public map.</div>
        <p class="m status"></p>
        <p class="m mapped" hidden style="color:#7CD992"></p>
        <p class="m objs" hidden></p>
        <p class="m upd" hidden></p>
        <div style="margin-top:8px"><button data-a="pause"></button><button data-a="open">Open map</button><button data-a="mini"></button><button data-a="lite"></button><button data-a="update" hidden>Update</button></div>
        <p class="m litenote" hidden>Lite mode: only your position is shared. Use it if the game feels laggy.</p>
        <h5>Moving to another browser or PC?</h5>
        <div><button data-a="copy">Copy transfer code</button><button data-a="use">Use a code</button></div>
        <div class="usebox" hidden><input class="code" placeholder="Paste the code from your other browser"><button data-a="apply">Apply</button></div>
        <p class="m tmsg"></p>
      </div>
      <div class="pill" title="FlatMMO live map"><span class="d"></span><span class="t">Live map</span></div>`;
    const $ = sel => root.querySelector(sel);
    const tmsg = (t, cls) => { $('.tmsg').textContent = t; $('.tmsg').className = 'm tmsg ' + (cls || ''); };
    $('.pill').onclick = () => {
        if (updateRequired) { window.open(INSTALL_URL, '_blank', 'noopener'); return; }   // Tampermonkey shows its update page
        $('.box').hidden = !$('.box').hidden; renderBox();
    };
    $('[data-a=open]').onclick = () => {
        const name = g(() => Globals.local_username, '');
        window.open(MAP_URL + (name ? '?follow=' + encodeURIComponent(name) : ''), '_blank', 'noopener');
    };
    $('[data-a=pause]').onclick = () => {
        paused = !paused;
        try { localStorage.setItem(PAUSE_KEY, paused ? '1' : '0'); } catch (e) { /* ignore */ }
        if (paused) { markOffline(); setStatus('off', 'Hidden from the map'); } else { lastSent = null; backoffUntil = 0; setStatus('wait', 'Starting…'); }
        renderBox();
    };
    $('[data-a=copy]').onclick = async () => {
        try {
            await A.getToken();
            await navigator.clipboard.writeText(A.refresh);
            tmsg('Copied. Paste it with "Use a code" in the other browser. Keep it private: it lets that browser move your dot.', 'good');
        } catch (e) { tmsg("Couldn't copy: " + e.message, 'bad'); }
    };
    $('[data-a=update]').onclick = () => window.open(INSTALL_URL, '_blank', 'noopener');
    $('[data-a=mini]').onclick = () => { setMini(!mini.on); renderBox(); };
    $('[data-a=lite]').onclick = () => { lite = !lite; try { localStorage.setItem(LITE_KEY, lite ? '1' : '0'); } catch (e) { /* ignore */ } renderBox(); };
    $('[data-a=use]').onclick = () => { $('.usebox').hidden = !$('.usebox').hidden; };
    $('[data-a=apply]').onclick = async () => {
        const code = $('.code').value;
        if (!code.trim()) return tmsg('Paste a code first.', 'bad');
        tmsg('Checking…');
        try {
            await A.useCode(code);
            $('.code').value = ''; $('.usebox').hidden = true;
            lastSent = null; backoffUntil = 0;
            tmsg('Done. This browser now owns your name.', 'good');
        } catch (e) { tmsg(e.message, 'bad'); }
    };

    let statusText = '';
    function setStatus(kind, text) {
        $('.d').style.background = { live: '#7CD992', wait: '#E8A33D', bad: '#FF7B7B', off: '#8B8F98' }[kind] || '#8B8F98';
        $('.t').textContent = text;
        statusText = text;
        $('.status').textContent = text;
    }
    function renderBox() {
        const upd = updateRequired ? 'This version is too old to share. Update to keep your dot on the map.'
            : latestVersion ? `Update available: ${VERSION} → ${latestVersion}` : '';
        $('.upd').textContent = upd; $('.upd').hidden = !upd; $('.upd').className = 'm upd ' + (updateRequired ? 'bad' : 'good');
        $('[data-a=update]').hidden = !upd;
        $('.state').textContent = updateRequired ? 'not shared' : paused ? 'hidden' : 'shown';
        $('[data-a=pause]').textContent = paused ? 'Show me' : 'Hide me';
        $('[data-a=mini]').textContent = mini.on ? 'Hide mini-map' : 'Mini-map';
        $('[data-a=lite]').textContent = lite ? 'Lite mode: on' : 'Lite mode: off';
        $('.litenote').hidden = !lite;
        $('.status').textContent = statusText;
        $('.objs').textContent = propsNote ? 'Buildings and objects here: ' + propsNote : ''; $('.objs').hidden = !propsNote;
        const mp = $('.mapped'), parts = [];
        if (mapped.places) parts.push(`${mapped.places} new place${mapped.places > 1 ? 's' : ''}`);
        if (mapped.doors) parts.push(`${mapped.doors} door${mapped.doors > 1 ? 's' : ''}`);
        mp.hidden = !parts.length; mp.textContent = parts.length ? 'Mapped this session: ' + parts.join(', ') : '';
    }


    /* ---------------- mini-map (in the game) ----------------
       A small map in a corner: your map and its neighbours, you, players and monsters near you (straight from the game),
       doors players have mapped, and recent world events (meteors, aliens, evil trees, bondfire). It doesn't keep a connection open (Firebase's free
       plan only allows 100 at once): doors are fetched once per map, sightings once a minute. Off until you turn it on
       (panel button or Alt+M); drag it by its top bar. */
    const MINI_KEY = 'dsLiveMap_mini';
    const SIZES = [[210, 130, 4], [290, 180, 5], [400, 250, 6]];   // width, height, pixels per tile
    let mini = { on: false, size: 1, x: null, y: null };
    try { mini = Object.assign(mini, JSON.parse(localStorage.getItem(MINI_KEY) || '{}')); } catch (e) { /* defaults */ }
    const saveMini = () => { try { localStorage.setItem(MINI_KEY, JSON.stringify(mini)); } catch (e) { /* fine */ } };
    const miniEl = document.createElement('div');
    miniEl.id = 'dslm-mini';
    miniEl.innerHTML = `<style>
      #dslm-mini{position:fixed;z-index:99998;background:rgba(14,16,19,.92);border:1px solid #2A2E35;border-radius:10px;overflow:hidden;
        font:12px/1.3 Inter,system-ui,sans-serif;color:#ECE9E4;box-shadow:0 6px 24px rgba(0,0,0,.45);user-select:none}
      #dslm-mini .bar{display:flex;align-items:center;gap:6px;padding:4px 6px 4px 9px;cursor:move;border-bottom:1px solid #2A2E35}
      #dslm-mini .ttl{flex:1;font:600 11px/1 'JetBrains Mono',ui-monospace,monospace;color:#E8A33D;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      #dslm-mini button{font:600 12px/1 Inter,sans-serif;color:#8B8F98;background:none;border:0;cursor:pointer;padding:2px 4px}
      #dslm-mini button:hover{color:#E8A33D}
      #dslm-mini canvas{display:block;cursor:pointer}
      #dslm-mini .foot{padding:4px 9px;color:#8B8F98;font:500 10.5px/1.35 'JetBrains Mono',ui-monospace,monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      #dslm-mini .foot b{color:#E8A33D;font-weight:500}
    </style><div class="bar"><span class="ttl">map</span><button class="sz" title="Size">⤢</button><button class="op" title="Open the live map">↗</button><button class="cl" title="Hide (Alt+M)">×</button></div>
    <canvas></canvas><div class="foot"></div>`;
    const mq = q => miniEl.querySelector(q), mcv = mq('canvas'), mctx = mcv.getContext('2d');
    function placeMini() {
        const [w, h] = SIZES[mini.size] || SIZES[1], dpr = window.devicePixelRatio || 1;
        mcv.style.width = w + 'px'; mcv.style.height = h + 'px'; mcv.width = w * dpr; mcv.height = h * dpr;
        miniEl.style.width = w + 'px';
        const x = mini.x == null ? innerWidth - w - 14 : Math.max(0, Math.min(innerWidth - w, mini.x));
        const y = mini.y == null ? 14 : Math.max(0, Math.min(innerHeight - 60, mini.y));
        miniEl.style.left = x + 'px'; miniEl.style.top = y + 'px';
    }
    function setMini(on) {
        mini.on = on; saveMini();
        if (on) { if (!miniEl.isConnected) document.body.appendChild(miniEl); placeMini(); loadAreas(); fetchSightings(); }
        else miniEl.remove();
    }
    mq('.cl').onclick = () => { setMini(false); renderBox(); };
    mq('.sz').onclick = () => { mini.size = (mini.size + 1) % SIZES.length; saveMini(); placeMini(); };
    const openSite = () => { const n = g(() => Globals.local_username, ''); window.open(MAP_URL + (n ? '?follow=' + encodeURIComponent(n) : ''), '_blank', 'noopener'); };
    mq('.op').onclick = openSite; mcv.onclick = openSite;
    mq('.bar').addEventListener('pointerdown', e => {
        if (e.target.tagName === 'BUTTON') return;
        const r = miniEl.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
        const move = ev => { mini.x = ev.clientX - dx; mini.y = ev.clientY - dy; placeMini(); };
        const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); saveMini(); };
        addEventListener('pointermove', move); addEventListener('pointerup', up);
    });
    addEventListener('keydown', e => { if (e.altKey && (e.key === 'm' || e.key === 'M' || e.code === 'KeyM')) { e.preventDefault(); setMini(!mini.on); renderBox(); } });
    addEventListener('resize', () => { if (mini.on) placeMini(); });
    // small public reads (no live connection)
    const pubGet = async (path, q = '') => { const t = await A.getToken(); const r = await fetch(`${DB}/${path}.json?auth=${t}${q}`); return r.ok ? r.json() : null; };
    let areas = null, doorsFor = new Map(), miniSights = [];
    async function loadAreas() { if (areas) return; areas = {}; try { for (const [k, v] of Object.entries((await pubGet('world/maps')) || {})) if (v && v.area) areas[k] = v.area; } catch (e) { /* names are optional */ } }
    async function loadDoors(map) {
        if (doorsFor.has(map)) return; doorsFor.set(map, []);
        try {
            const v = (await pubGet(`world/links/${keyFor(map)}`)) || {};
            const out = [];
            for (const [b, votes] of Object.entries(v)) {
                const cl = [];
                for (const [uid, str] of Object.entries(votes || {})) for (const part of String(str).split(';')) {
                    const [fx, fy, tx, ty, n] = part.split('|').map(Number); if (![fx, fy, n].every(Number.isFinite)) continue;
                    let c = cl.find(q => Math.abs(q.fx - fx) <= 1 && Math.abs(q.fy - fy) <= 1);
                    if (!c) cl.push(c = { b, fx, fy, tx, ty, uids: new Set(), n: 0 });
                    c.uids.add(uid); c.n = Math.max(c.n, n);
                }
                for (const c of cl) if ((c.uids.size >= 2 || c.n >= 1) && !(/^m\d+_\d+$/.test(b) && /^m\d+_\d+$/.test(map) && (c.fx <= 1 || c.fy <= 1 || c.fx >= 22 || c.fy >= 12) && (c.tx <= 1 || c.ty <= 1 || c.tx >= 22 || c.ty >= 12))) out.push(c);
            }
            doorsFor.set(map, out);
        } catch (e) { doorsFor.delete(map); }
    }
    async function fetchSightings() {
        try { const v = (await pubGet('world/sightings', `&orderBy=${encodeURIComponent('"t"')}&startAt=${Date.now() - 600000}`)) || {}; miniSights = Object.values(v).filter(q => q && q.map && q.kind && !q.gone); }
        catch (e) { /* next minute */ }
    }
    setInterval(() => { if (mini.on && !document.hidden) fetchSightings(); }, 60000);
    const titleCase = t => String(t).replace(/\d+$/, '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()).trim();
    const placeOf = m => { const sm = /^m\d+_\d+_(.+)$/.exec(m); return sm ? titleCase(sm[1]) : (areas && areas[m]) || m; };
    const mimg = new Map();
    function mapImg(name) {
        let im = mimg.get(name);
        if (!im) { im = new Image(); im.onerror = () => { im.bad = true; }; im.src = `${location.origin}/images/maps/${name}.png`; mimg.set(name, im); }
        return im.complete && !im.bad && im.naturalWidth ? im : null;
    }
    function drawMini() {
        if (!mini.on || document.hidden || !miniEl.isConnected) return;
        const s = readState(); if (!s) return;
        const me = g(() => players[Globals.local_username], null), ts = g(() => TILE_SIZE, 64) || 64;
        const [w, h, pp] = SIZES[mini.size] || SIZES[1], dpr = window.devicePixelRatio || 1;
        const cx = me ? me.client_x / ts + .5 : s.tx, cy = me ? me.client_y / ts + .5 : s.ty;
        mctx.setTransform(dpr, 0, 0, dpr, 0, 0); mctx.imageSmoothingEnabled = false;
        mctx.fillStyle = '#0E1013'; mctx.fillRect(0, 0, w, h);
        const scr = (x, y) => [(x - cx) * pp + w / 2, (y - cy) * pp + h / 2];
        loadDoors(s.map);
        const grid = /^m(\d+)_(\d+)$/.exec(s.map);
        const tiles = [];   // [map, ox, oy] in tiles relative to the current map
        if (grid) for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) tiles.push([`m${+grid[1] + dx}_${+grid[2] + dy}`, dx * 24, -dy * 14]);
        else tiles.push([s.map, 0, 0]);
        for (const [m, ox, oy] of tiles) { const im = mapImg(m); if (!im) continue; const [x, y] = scr(ox, oy); mctx.drawImage(im, x, y, 24 * pp, 14 * pp); }
        mctx.strokeStyle = 'rgba(232,163,61,.35)'; mctx.lineWidth = 1;
        { const [x, y] = scr(0, 0); mctx.strokeRect(x + .5, y + .5, 24 * pp - 1, 14 * pp - 1); }
        const dot = (x, y, r, fill, line) => { const [sx, sy] = scr(x, y); mctx.beginPath(); mctx.arc(sx, sy, r, 0, Math.PI * 2); mctx.fillStyle = fill; mctx.fill(); if (line) { mctx.strokeStyle = line; mctx.lineWidth = 1.5; mctx.stroke(); } };
        // monsters and people (same map, from the game)
        for (const n of Object.values(g(() => npcs, {}) || {})) {
            if (!n || n.is_hidden) continue;
            const x = n.client_x / ts + (n.width || 1) / 2, y = n.client_y / ts + .5;
            if (n.is_shiny) dot(x, y, 3.5, '#E8A33D', '#0E1013'); else dot(x, y, 2, n.is_aggressive ? '#FF7B7B' : '#C9B48A');
        }
        for (const [name, p] of Object.entries(g(() => players, {}) || {})) {
            if (!p || name === Globals.local_username) continue;
            dot(p.client_x / ts + .5, p.client_y / ts + .5, 3, '#7FB4FF', '#0E1013');
        }
        // doors
        mctx.font = "500 9.5px 'JetBrains Mono',monospace"; mctx.textAlign = 'center'; mctx.textBaseline = 'top';
        for (const d of doorsFor.get(s.map) || []) {
            const [x, y] = scr(d.fx + .5, d.fy + .5);
            mctx.strokeStyle = '#E8A33D'; mctx.lineWidth = 2; mctx.beginPath(); mctx.arc(x, y, 4, 0, Math.PI * 2); mctx.stroke();
            if (mini.size > 0) { const t = placeOf(d.b), tw = mctx.measureText(t).width + 6; mctx.fillStyle = 'rgba(14,16,19,.8)'; mctx.fillRect(x - tw / 2, y + 6, tw, 12); mctx.fillStyle = '#E8A33D'; mctx.fillText(t, x, y + 7); }
        }
        // sightings on these maps
        const now = Date.now();
        for (const q of miniSights) {
            const t = tiles.find(tt => tt[0] === q.map); if (!t || now - q.t > 600000) continue;
            const [x, y] = scr(t[1] + q.x + .5, t[2] + q.y + .5), col = '#E8A33D', r = 6;
            mctx.fillStyle = col; mctx.beginPath();
            for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * .45 : r; mctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
            mctx.closePath(); mctx.fill();
        }
        dot(cx, cy, 4, '#E8A33D', '#0E1013');   // you
        mq('.ttl').textContent = `${s.area || placeOf(s.map)} (${s.tx}, ${s.ty})`;
        const fresh = miniSights.filter(q => now - q.t < 600000).sort((a, b) => b.t - a.t)[0];
        mq('.foot').innerHTML = fresh ? `<b>✦ ${String(fresh.label || fresh.name).replace(/[<>&]/g, '')}</b> · ${placeOf(fresh.map).replace(/[<>&]/g, '')} · ${Math.max(1, Math.round((now - fresh.t) / 60000))}m ago`
            : 'no world events seen in the last 10 min';
    }
    setInterval(drawMini, 100);

    /* ---------------- start ---------------- */
    document.body.appendChild(root);
    if (mini.on) setMini(true);
    if (API_KEY.startsWith('PASTE')) { setStatus('bad', 'Live map: fill in the config'); return; }
    setStatus(paused ? 'off' : 'wait', paused ? 'Hidden from the map' : 'Starting…');
    renderBox();
    setInterval(tick, SEND_EVERY_MS);
    const full = fn => () => { if (!lite) fn(); };   // these are skipped in lite mode
    setInterval(full(doorSample), DOOR_SAMPLE_MS);
    setInterval(full(shareDoors), 2000);
    setInterval(full(lookForSightings), 3000);
    setInterval(full(watchResources), 1000);
    setInterval(full(countCrowd), 5000);
    setInterval(full(shareResources), 500);
    setInterval(full(shareSightings), 1000);
    window.addEventListener('pagehide', markOffline);
    checkVersion(); setInterval(checkVersion, 30 * 60 * 1000);
    // tidy the database a few minutes in (random, so not everyone does it at once)
    setTimeout(function tryClean() { if (lastSent) cleanUp(lastSent.name); else setTimeout(tryClean, 60000); }, (2 + Math.random() * 4) * 60000);

    // Debug: type dsLiveMap.state() in the console to see what would be sent.
    window.dsLiveMap = { state: readState };
})();
