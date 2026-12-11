// ==UserScript==
// @name         FlatMMO live map
// @namespace    https://dsdsksjkajk.github.io/
// @version      2.0.0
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
    const HEARTBEAT_MS = 10000;    // still send while standing still, so the map knows you're online
    const RT_KEY = 'dsLiveMap_fb_rt', PAUSE_KEY = 'dsLiveMap_paused';

    const DB = DB_URL.replace(/\/+$/, '');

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
    };

    /* ---------------- read position from the game ----------------
       Game globals (flatmmo.com/js/*.js): Globals.local_username, players[name], current_map, TILE_SIZE (64).
       players[name].x/.y = tile, .client_x/.client_y = pixels following the walk animation. */
    function readState() {
        try {
            if (typeof Globals === 'undefined' || !Globals.local_username || typeof players === 'undefined') return null;
            const me = players[Globals.local_username];
            if (!me) return null;
            const ts = (typeof TILE_SIZE === 'number' && TILE_SIZE > 0) ? TILE_SIZE : 64;
            let x, y;
            if (typeof me.client_x === 'number' && typeof me.client_y === 'number') { x = me.client_x / ts; y = me.client_y / ts; }
            else { x = parseFloat(me.x); y = parseFloat(me.y); }
            if (!isFinite(x) || !isFinite(y)) return null;
            return {
                name: String(Globals.local_username).slice(0, 40),
                map: String((typeof current_map === 'string' && current_map) || me.current_map_name || 'unknown').slice(0, 60),
                x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100,
                tx: parseInt(me.x, 10) || 0, ty: parseInt(me.y, 10) || 0,
            };
        } catch (e) { return null; }
    }
    const keyFor = name => String(name).replace(/[.#$\[\]\/]/g, '_').slice(0, 40);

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
            const e = new Error('That name is being used by another browser. It frees up after an hour of no updates.'); e.taken = true; throw e;
        }
        if (!r.ok) throw new Error('Map server said HTTP ' + r.status);
    }

    async function tick() {
        if (paused || inFlight || Date.now() < backoffUntil) return;
        const s = readState();
        if (!s) return setStatus('wait', 'Waiting for the game to load…');
        const moved = !lastSent || s.x !== lastSent.x || s.y !== lastSent.y || s.map !== lastSent.map;
        if (!moved && Date.now() - lastSentAt < HEARTBEAT_MS) return;

        inFlight = true;
        try {
            await put(s);
            lastSent = s; lastSentAt = Date.now();
            setStatus('live', `Live · ${s.map} (${s.tx}, ${s.ty})`);
        } catch (e) {
            console.warn('[live map]', e);
            const m = e.message || '';
            setStatus('bad', /Failed to fetch|NetworkError/i.test(m) ? "Can't reach the map server."
                : /ADMIN_ONLY_OPERATION|OPERATION_NOT_ALLOWED/i.test(m) ? 'Turn on Anonymous sign-in in Firebase' : m);
            backoffUntil = Date.now() + (e.taken ? 60000 : 3000);
        } finally { inFlight = false; }
    }

    function markOffline() {
        if (!A.token || !lastSent) return;
        try {
            fetch(`${DB}/players/${encodeURIComponent(keyFor(lastSent.name))}.json?auth=${A.token}`, {
                method: 'PATCH', keepalive: true, body: JSON.stringify({ online: false, t: { '.sv': 'timestamp' } }),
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
      #dslm .box{position:absolute;left:0;bottom:36px;width:250px;background:#171A1F;border:1px solid #2A2E35;border-radius:12px;padding:12px}
      #dslm h4{margin:0 0 8px;font:700 13px/1.2 'JetBrains Mono',ui-monospace,monospace;color:#E8A33D}
      #dslm button{font:inherit;color:#ECE9E4;background:transparent;border:1px solid #2A2E35;border-radius:999px;padding:5px 11px;cursor:pointer;margin:2px 4px 2px 0}
      #dslm button:hover{border-color:#E8A33D;color:#E8A33D}
      #dslm .m{color:#8B8F98;font-size:12px;margin:6px 0 0}
    `;
    const root = document.createElement('div');
    root.id = 'dslm';
    root.innerHTML = `<style>${css}</style>
      <div class="box" hidden>
        <h4>live map</h4>
        <div>Your dot is <b class="state"></b> on the public map.</div>
        <p class="m status"></p>
        <div style="margin-top:8px"><button data-a="pause"></button><button data-a="open">Open map</button></div>
      </div>
      <div class="pill" title="FlatMMO live map"><span class="d"></span><span class="t">Live map</span></div>`;
    const $ = sel => root.querySelector(sel);
    $('.pill').onclick = () => { $('.box').hidden = !$('.box').hidden; renderBox(); };
    $('[data-a=open]').onclick = () => window.open(MAP_URL, '_blank', 'noopener');
    $('[data-a=pause]').onclick = () => {
        paused = !paused;
        try { localStorage.setItem(PAUSE_KEY, paused ? '1' : '0'); } catch (e) { /* ignore */ }
        if (paused) { markOffline(); setStatus('off', 'Hidden from the map'); } else { lastSent = null; backoffUntil = 0; setStatus('wait', 'Starting…'); }
        renderBox();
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
