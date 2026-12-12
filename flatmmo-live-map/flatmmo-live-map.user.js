// ==UserScript==
// @name         FlatMMO live map
// @namespace    https://dsdsksjkajk.github.io/
// @version      4.8.0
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

    /* ---------------- version ----------------
       Keep VERSION the same as @version above. MIN_VERSION in the copy hosted on GitHub decides who must update:
       scripts older than it stop sharing and show "Update needed". Raise it when an old version causes problems. */
    const VERSION = '4.8.0';
    const MIN_VERSION = '4.5.0';
    const vcode = v => String(v).split('.').map(Number).reduce((a, n, i) => a + (n || 0) * [10000, 100, 1][i], 0);   // "4.4.0" -> 40400

    /* ---------------- config (same values as config.js on the site) ---------------- */
    const API_KEY = 'AIzaSyCgRZrkeWgvkj_qXhnu8gZMIs0ItpVXgQ0';
    const DB_URL = 'https://flatmmo-live-map-default-rtdb.europe-west1.firebasedatabase.app';
    const MAP_URL = 'https://dsdsksjkajk.github.io/flatmmo-live-map/';
    const SCRIPT_URL = MAP_URL + 'flatmmo-live-map.user.js';
    const SEND_EVERY_MS = 200;     // fastest send rate while moving (5 per second)
    const HEARTBEAT_MS = 20000;    // while standing still, one update every 20 s so the map knows you're online
    const HEAT_EVERY_MS = 30000;   // save "where I've been today" at most every 30 s
    const SCENE_EVERY_MS = 1000;   // NPCs and other players on your map: at most once a second
    const OBJECTS_EVERY_MS = 10000; // trees, rocks, ladders… on your map: at most every 10 s, only when they change
    const RT_KEY = 'dsLiveMap_fb_rt', PAUSE_KEY = 'dsLiveMap_paused', HEAT_KEY = 'dsLiveMap_heat';
    const CLEAN_KEY = 'dsLiveMap_cleaned', HEATLOG_KEY = 'dsLiveMap_heatlog', DOORS_KEY = 'dsLiveMap_doors';
    const CLEAN_EVERY_MS = 6 * 3600 * 1000;     // each browser tidies the database at most every 6 hours
    const LIVE_STALE_MS = 2 * 60 * 1000;        // live scenes nobody has updated for 2 minutes
    const PLAYER_GONE_MS = 14 * 24 * 3600 * 1000; // players not seen for 14 days (frees their name)
    const HEAT_KEEP_DAYS = 3;                   // your own heatmap days older than this

    const DB = DB_URL.replace(/\/+$/, '');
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

    function readState() {
        try {
            if (typeof Globals === 'undefined' || !Globals.local_username || typeof players === 'undefined') return null;
            const name = Globals.local_username;
            const me = players[name];
            if (!me) return null;
            const ts = (typeof TILE_SIZE === 'number' && TILE_SIZE > 0) ? TILE_SIZE : 64;
            let x, y;
            if (typeof me.client_x === 'number' && typeof me.client_y === 'number') { x = me.client_x / ts; y = me.client_y / ts; }
            else { x = parseFloat(me.x); y = parseFloat(me.y); }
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
                tx: parseInt(me.x, 10) || 0, ty: parseInt(me.y, 10) || 0,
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
            const label = String(n.label || '').replace(/[^A-Za-z0-9_.' -]/g, '').slice(0, 30);
            const hp = Math.max(0, Math.min(999999, parseInt(n.hp, 10) || 0)), mhp = Math.max(0, Math.min(999999, parseInt(n.max_hp, 10) || 0));
            return [label, hp, mhp, (n.is_aggressive ? 'a' : '') + (n.in_combat ? 'c' : '') + (n.is_shiny ? 's' : '')];
        } catch (e) { return ['', 0, 0, '']; }
    }
    function sceneOf(me) {
        const ts = (typeof TILE_SIZE === 'number' && TILE_SIZE > 0) ? TILE_SIZE : 64;
        let npcList = '', others = '';
        try {
            npcList = Object.values(npcs).filter(n => n && !n.is_hidden).slice(0, 80).map(n => [
                String(n.uuid).slice(0, 8), n.name, r2(n.client_x / ts), r2(n.client_y / ts), n.width || 1, n.height || 1, n.is_facing_left ? 1 : 0,
                ...npcAnim(n), ...npcInfo(n),
            ].join('|')).join(';').slice(0, 12000);
        } catch (e) { /* no npcs */ }
        try {
            others = Object.keys(players).filter(u => u !== me && players[u] && typeof players[u].client_x === 'number').slice(0, 50).map(u => [
                String(u).slice(0, 30), r2(players[u].client_x / ts), r2(players[u].client_y / ts), players[u].face_left ? 1 : 0, lookOf(u),
            ].join('|')).join(';').slice(0, 20000);
        } catch (e) { /* no players */ }
        return { npcs: npcList, others };
    }
    function objectsOf() {
        try {
            return map_objects.slice(0, 600).map(o => [
                o.filename, o.x, o.y,
                (o.contains_shadow_layer_images ? 's' : '') + (o.contains_lower_layer_images ? 'l' : '') + (o.contains_upper_layer_images ? 'u' : ''),
            ].join('|')).join(';').slice(0, 30000);
        } catch (e) { return ''; }
    }
    // Self-learning map: every map you visit is remembered on the website for everyone (world/maps).
    const mapsNoted = new Set();
    async function noteMap(s, token) {
        const key = s.map + '|' + s.area;
        if (mapsNoted.has(key)) return;
        const r = await writeWithThrottle('maps', `world/maps/${keyFor(s.map)}`, { t: SV, area: s.area || '' });
        if (r.ok) mapsNoted.add(key);
    }
    let sceneAt = 0, sceneLast = '', sceneInFlight = false, lookLast = '', objectsSent = {}, objectsAt = 0;
    // When you go through a door, the game swaps the map name and the room's objects at slightly different moments.
    // So after a map change, wait until the objects have really switched over (or long enough that they must have).
    let curMap = null, mapSince = 0, objectsAtChange = '', objsLast = '', objsSince = 0;
    async function shareScene(s) {
        if (sceneInFlight) return;
        sceneInFlight = true;
        try {
            if (s.map !== curMap) { curMap = s.map; mapSince = Date.now(); objectsAtChange = objectsOf(); }
            const since = Date.now() - mapSince;
            if (since < 1500) return;   // let the new map finish loading before sharing anything about it
            const token = await A.getToken();
            const mapKey = encodeURIComponent(keyFor(s.map));
            await noteMap(s, token);
            const look = lookOf(Globals.local_username);
            if (look && look !== lookLast) {
                const r = await fetch(`${DB}/looks/${encodeURIComponent(keyFor(s.name))}.json?auth=${token}`, { method: 'PUT', body: JSON.stringify(look) });
                if (r.ok) lookLast = look;
            }
            const sc = sceneOf(Globals.local_username), key = sc.npcs + '#' + sc.others;
            if (Date.now() - sceneAt > SCENE_EVERY_MS && (key !== sceneLast || Date.now() - sceneAt > 10000)) {
                sceneAt = Date.now();
                const r = await writeWithThrottle('live', `world/live/${keyFor(s.map)}`, { t: SV, v: vcode(VERSION), npcs: sc.npcs, others: sc.others });
                if (r.ok) sceneLast = key;
            }
            const objs = objectsOf();
            if (objs !== objsLast) { objsLast = objs; objsSince = Date.now(); }
            const steady = Date.now() - objsSince > 2500;              // a door swap never sits still this long
            const switched = objs !== objectsAtChange || since > 8000;   // same list as the map we just left? not yet
            if (objs && steady && switched && since > 3000 && objectsSent[s.map] !== objs && Date.now() - objectsAt > OBJECTS_EVERY_MS) {
                objectsAt = Date.now();
                const r = await writeWithThrottle('props', `world/props/${keyFor(s.map)}`, objs);
                if (r.ok) objectsSent[s.map] = objs;
            }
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
            // 3. the old map objects (world/objects), replaced by world/props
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
    try { paused = localStorage.getItem(PAUSE_KEY) === '1'; } catch (e) { /* ignore */ }

    async function put(state, retried) {
        const token = await A.getToken();
        const body = Object.assign({}, state, { uid: A.uid, online: true, v: vcode(VERSION), t: { '.sv': 'timestamp' } });
        const r = await fetch(`${DB}/players/${encodeURIComponent(keyFor(state.name))}.json?auth=${token}`, { method: 'PUT', body: JSON.stringify(body) });
        if (r.status === 401 && !retried) {
            const j = await r.json().catch(() => ({}));
            if (/expired/i.test(j.error || '')) { A.expires = 0; return put(state, true); }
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
         - your position didn't jump around on the old map first.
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
        const h = { map: s.map, tx: s.tx, ty: s.ty, t: now,
            walk: Array.isArray(me.client_pathing) && me.client_pathing.length > 0,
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
            if (from && now - from.t < 1500 && walked && !jumped && !fought && !(last.map === 'unknown' || h.map === 'unknown'))
                doorPending = { a: last.map, f: [from.tx, from.ty], b: h.map, at: now };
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
        if (c.n >= 2 && (!c.sent || c.n >= c.sent * 2)) doorDirty.add(key);   // share at 2, 4, 8… uses
    }
    async function shareDoors() {
        if (!lastSent || !doorDirty.size || Date.now() - doorLastWrite < 6000) return;
        const key = doorDirty.values().next().value;
        const [a, b] = key.split('>');
        const good = (doorBook[key] || []).filter(q => q.n >= 2).slice(0, 4);
        doorDirty.delete(key);
        if (!good.length || !A.uid) return;
        doorLastWrite = Date.now();
        const val = good.map(q => [q.f[0], q.f[1], q.to[0], q.to[1], Math.min(q.n, 9999)].join('|')).join(';');
        try {
            const r = await writeWithThrottle('links', `world/links/${keyFor(a)}/${keyFor(b)}/${A.uid}`, val);
            if (r.ok) { for (const q of good) q.sent = q.n; try { localStorage.setItem(DOORS_KEY, JSON.stringify(doorBook)); } catch (e) { /* fine */ } }
            else doorDirty.add(key);
        } catch (e) { doorDirty.add(key); }
    }
    for (const [key, list] of Object.entries(doorBook)) if (list.some(q => q.n >= 2 && (!q.sent || q.n >= q.sent * 2))) doorDirty.add(key);

    const changed = (a, b) => !b || a.x !== b.x || a.y !== b.y || a.map !== b.map || a.path !== b.path
        || a.act !== b.act || a.area !== b.area || a.hp !== b.hp || a.lvl !== b.lvl || a.fl !== b.fl;

    async function tick() {
        if (paused || updateRequired || inFlight || Date.now() < backoffUntil) return;
        const s = readState();
        if (!s) return setStatus('wait', 'Waiting for the game to load…');
        noteHeat(s);
        if (lastSent) shareScene(s);   // after we own our name, so the look can be saved
        if (!changed(s, lastSent) && Date.now() - lastSentAt < HEARTBEAT_MS) { saveHeat(s.name); return; }

        inFlight = true;
        try {
            await put(s);
            lastSent = s; lastSentAt = Date.now();
            setStatus('live', `Live · ${s.area || s.map} (${s.tx}, ${s.ty})`);
            saveHeat(s.name);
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
        <p class="m upd" hidden></p>
        <div style="margin-top:8px"><button data-a="pause"></button><button data-a="open">Open map</button><button data-a="update" hidden>Update</button></div>
        <h5>Moving to another browser or PC?</h5>
        <div><button data-a="copy">Copy transfer code</button><button data-a="use">Use a code</button></div>
        <div class="usebox" hidden><input class="code" placeholder="Paste the code from your other browser"><button data-a="apply">Apply</button></div>
        <p class="m tmsg"></p>
      </div>
      <div class="pill" title="FlatMMO live map"><span class="d"></span><span class="t">Live map</span></div>`;
    const $ = sel => root.querySelector(sel);
    const tmsg = (t, cls) => { $('.tmsg').textContent = t; $('.tmsg').className = 'm tmsg ' + (cls || ''); };
    $('.pill').onclick = () => {
        if (updateRequired) { window.open(SCRIPT_URL, '_blank', 'noopener'); return; }   // Tampermonkey shows its update page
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
    $('[data-a=update]').onclick = () => window.open(SCRIPT_URL, '_blank', 'noopener');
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
        $('.status').textContent = statusText;
    }

    /* ---------------- start ---------------- */
    document.body.appendChild(root);
    if (API_KEY.startsWith('PASTE')) { setStatus('bad', 'Live map: fill in the config'); return; }
    setStatus(paused ? 'off' : 'wait', paused ? 'Hidden from the map' : 'Starting…');
    renderBox();
    setInterval(tick, SEND_EVERY_MS);
    setInterval(doorSample, DOOR_SAMPLE_MS);
    setInterval(shareDoors, 2000);
    window.addEventListener('pagehide', markOffline);
    checkVersion(); setInterval(checkVersion, 30 * 60 * 1000);
    // tidy the database a few minutes in (random, so not everyone does it at once)
    setTimeout(function tryClean() { if (lastSent) cleanUp(lastSent.name); else setTimeout(tryClean, 60000); }, (2 + Math.random() * 4) * 60000);

    // Debug: type dsLiveMap.state() in the console to see what would be sent.
    window.dsLiveMap = { state: readState };
})();
