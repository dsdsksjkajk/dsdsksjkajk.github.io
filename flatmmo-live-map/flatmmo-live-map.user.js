// ==UserScript==
// @name         FlatMMO live map
// @namespace    https://dsdsksjkajk.github.io/
// @version      4.1.0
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

    /* ---------------- config (same values as config.js on the site) ---------------- */
    const API_KEY = 'AIzaSyCgRZrkeWgvkj_qXhnu8gZMIs0ItpVXgQ0';
    const DB_URL = 'https://flatmmo-live-map-default-rtdb.europe-west1.firebasedatabase.app';
    const MAP_URL = 'https://dsdsksjkajk.github.io/flatmmo-live-map/';
    const SEND_EVERY_MS = 200;     // fastest send rate while moving (5 per second)
    const HEARTBEAT_MS = 20000;    // while standing still, one update every 20 s so the map knows you're online
    const HEAT_EVERY_MS = 30000;   // save "where I've been today" at most every 30 s
    const SCENE_EVERY_MS = 1000;   // NPCs and other players on your map: at most once a second
    const OBJECTS_EVERY_MS = 10000; // trees, rocks, ladders… on your map: at most every 10 s, only when they change
    const RT_KEY = 'dsLiveMap_fb_rt', PAUSE_KEY = 'dsLiveMap_paused', HEAT_KEY = 'dsLiveMap_heat';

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
                if (r.ok) heatDirty.delete(m);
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
            let folder = '';
            const files = PARTS.map(p => {
                const src = a[p] && a[p].images && a[p].images[0] && a[p].images[0].src || '';
                const m = /animations\/([^/]+)\/(.+?)1\.png/.exec(src);
                if (!m) return '';
                folder = folder || m[1];
                return m[2];
            });
            return files.some(Boolean) ? (folder + ':' + files.join(',')).slice(0, 700) : '';
        } catch (e) { return ''; }
    }
    function sceneOf(me) {
        const ts = (typeof TILE_SIZE === 'number' && TILE_SIZE > 0) ? TILE_SIZE : 64;
        let npcList = '', others = '';
        try {
            npcList = Object.values(npcs).filter(n => n && !n.is_hidden).slice(0, 80).map(n => [
                String(n.uuid).slice(0, 8), n.name, r2(n.client_x / ts), r2(n.client_y / ts), n.width || 1, n.height || 1, n.is_facing_left ? 1 : 0,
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
        const r = await fetch(`${DB}/world/maps/${encodeURIComponent(keyFor(s.map))}.json?auth=${token}`,
            { method: 'PUT', body: JSON.stringify({ t: { '.sv': 'timestamp' }, area: s.area || '' }) });
        if (r.ok) mapsNoted.add(key);
    }
    let sceneAt = 0, sceneLast = '', sceneInFlight = false, lookLast = '', objectsSent = {}, objectsAt = 0;
    async function shareScene(s) {
        if (sceneInFlight) return;
        sceneInFlight = true;
        try {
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
                const r = await fetch(`${DB}/world/live/${mapKey}.json?auth=${token}`,
                    { method: 'PUT', body: JSON.stringify({ t: { '.sv': 'timestamp' }, npcs: sc.npcs, others: sc.others }) });
                if (r.ok) sceneLast = key;
            }
            const objs = objectsOf();
            if (objs && objectsSent[s.map] !== objs && Date.now() - objectsAt > OBJECTS_EVERY_MS) {
                objectsAt = Date.now();
                const r = await fetch(`${DB}/world/objects/${mapKey}.json?auth=${token}`, { method: 'PUT', body: JSON.stringify(objs) });
                if (r.ok) objectsSent[s.map] = objs;
            }
        } catch (e) { /* try again next tick */ } finally { sceneInFlight = false; }
    }

    /* ---------------- send loop ---------------- */
    let paused = false, inFlight = false, lastSent = null, lastSentAt = 0, backoffUntil = 0;
    try { paused = localStorage.getItem(PAUSE_KEY) === '1'; } catch (e) { /* ignore */ }

    async function put(state, retried) {
        const token = await A.getToken();
        const body = Object.assign({}, state, { uid: A.uid, online: true, t: { '.sv': 'timestamp' } });
        const r = await fetch(`${DB}/players/${encodeURIComponent(keyFor(state.name))}.json?auth=${token}`, { method: 'PUT', body: JSON.stringify(body) });
        if (r.status === 401 && !retried) {
            const j = await r.json().catch(() => ({}));
            if (/expired/i.test(j.error || '')) { A.expires = 0; return put(state, true); }
            const e = new Error('That name is being used by another browser. Use a transfer code, or wait an hour.'); e.taken = true; throw e;
        }
        if (!r.ok) throw new Error('Map server said HTTP ' + r.status);
    }

    const changed = (a, b) => !b || a.x !== b.x || a.y !== b.y || a.map !== b.map || a.path !== b.path
        || a.act !== b.act || a.area !== b.area || a.hp !== b.hp || a.lvl !== b.lvl || a.fl !== b.fl;

    async function tick() {
        if (paused || inFlight || Date.now() < backoffUntil) return;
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
        <div style="margin-top:8px"><button data-a="pause"></button><button data-a="open">Open map</button></div>
        <h5>Moving to another browser or PC?</h5>
        <div><button data-a="copy">Copy transfer code</button><button data-a="use">Use a code</button></div>
        <div class="usebox" hidden><input class="code" placeholder="Paste the code from your other browser"><button data-a="apply">Apply</button></div>
        <p class="m tmsg"></p>
      </div>
      <div class="pill" title="FlatMMO live map"><span class="d"></span><span class="t">Live map</span></div>`;
    const $ = sel => root.querySelector(sel);
    const tmsg = (t, cls) => { $('.tmsg').textContent = t; $('.tmsg').className = 'm tmsg ' + (cls || ''); };
    $('.pill').onclick = () => { $('.box').hidden = !$('.box').hidden; renderBox(); };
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
        $('.state').textContent = paused ? 'hidden' : 'shown';
        $('[data-a=pause]').textContent = paused ? 'Show me' : 'Hide me';
        $('.status').textContent = statusText;
    }

    /* ---------------- start ---------------- */
    document.body.appendChild(root);
    if (API_KEY.startsWith('PASTE')) { setStatus('bad', 'Live map: fill in the config'); return; }
    setStatus(paused ? 'off' : 'wait', paused ? 'Hidden from the map' : 'Starting…');
    renderBox();
    setInterval(tick, SEND_EVERY_MS);
    window.addEventListener('pagehide', markOffline);

    // Debug: type dsLiveMap.state() in the console to see what would be sent.
    window.dsLiveMap = { state: readState };
})();
