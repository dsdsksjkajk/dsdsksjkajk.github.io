// ==UserScript==
// @name         FlatMMO Live Tracker
// @namespace    flatmmo-live-map
// @version      1.0.0
// @description  Sends your FlatMMO position to Firebase so a live map on GitHub Pages can show where you are.
// @match        *://flatmmo.com/play.php*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
    'use strict';

    // ===================== CONFIG — fill these in =====================
    const CONFIG = {
        // From Firebase console → Project settings → Your apps → Web app config
        apiKey: 'PASTE_API_KEY',
        databaseURL: 'https://PASTE-PROJECT-default-rtdb.europe-west1.firebasedatabase.app',

        // The Firebase Authentication user you created (Email/Password).
        // Use a password that you don't use anywhere else.
        email: 'PASTE_EMAIL',
        password: 'PASTE_PASSWORD',

        sendEveryMs: 200,     // fastest send rate while moving (200 ms = 5 updates/sec)
        heartbeatMs: 10000,   // send even when standing still, so the map knows you're online
    };
    // ==================================================================

    const DB = CONFIG.databaseURL.replace(/\/+$/, '');
    let idToken = null, refreshToken = null, tokenExpiresAt = 0, uidKnown = null;
    let inFlight = false, lastSent = null, lastSentAt = 0, paused = false, lastError = '';

    // ---------- Firebase Auth over REST ----------
    async function signIn() {
        const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${CONFIG.apiKey}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: CONFIG.email, password: CONFIG.password, returnSecureToken: true }),
        });
        const j = await r.json();
        if (!r.ok) throw new Error('Sign-in failed: ' + (j.error && j.error.message));
        idToken = j.idToken; refreshToken = j.refreshToken; uidKnown = j.localId;
        tokenExpiresAt = Date.now() + (parseInt(j.expiresIn, 10) - 120) * 1000;
        console.log('[LiveTracker] signed in, uid =', uidKnown);
    }

    async function refresh() {
        const r = await fetch(`https://securetoken.googleapis.com/v1/token?key=${CONFIG.apiKey}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(refreshToken),
        });
        const j = await r.json();
        if (!r.ok) throw new Error('Token refresh failed');
        idToken = j.id_token; refreshToken = j.refresh_token;
        tokenExpiresAt = Date.now() + (parseInt(j.expires_in, 10) - 120) * 1000;
    }

    async function getToken() {
        if (!idToken) await signIn();
        else if (Date.now() > tokenExpiresAt) { try { await refresh(); } catch (e) { await signIn(); } }
        return idToken;
    }

    // ---------- Read position from the game ----------
    // Game globals (from flatmmo.com/js/*.js): Globals.local_username, players[name],
    // current_map, TILE_SIZE (64). players[name].x/.y = tile, client_x/client_y = pixels (animated).
    function readState() {
        try {
            if (typeof Globals === 'undefined' || !Globals.local_username) return null;
            if (typeof players === 'undefined') return null;
            const me = players[Globals.local_username];
            if (!me) return null;
            const ts = (typeof TILE_SIZE === 'number' && TILE_SIZE > 0) ? TILE_SIZE : 64;
            let x, y;
            if (typeof me.client_x === 'number' && typeof me.client_y === 'number') {
                x = me.client_x / ts; y = me.client_y / ts;      // smooth, follows walking animation
            } else {
                x = parseFloat(me.x); y = parseFloat(me.y);      // fallback: server tile
            }
            if (!isFinite(x) || !isFinite(y)) return null;
            return {
                name: Globals.local_username,
                map: (typeof current_map === 'string') ? current_map : (me.current_map_name || 'unknown'),
                x: Math.round(x * 100) / 100,
                y: Math.round(y * 100) / 100,
                tx: parseInt(me.x, 10) || 0,
                ty: parseInt(me.y, 10) || 0,
            };
        } catch (e) { return null; }
    }

    const keyFor = name => String(name).replace(/[.#$\[\]\/]/g, '_');

    // ---------- Send loop ----------
    async function tick() {
        if (paused || inFlight) return;
        const s = readState();
        if (!s) return setStatus('waiting', 'Waiting for login…');

        const moved = !lastSent || s.x !== lastSent.x || s.y !== lastSent.y || s.map !== lastSent.map;
        const heartbeatDue = Date.now() - lastSentAt > CONFIG.heartbeatMs;
        if (!moved && !heartbeatDue) return;

        inFlight = true;
        try {
            const token = await getToken();
            const body = Object.assign({}, s, { online: true, t: { '.sv': 'timestamp' } });
            let r = await fetch(`${DB}/players/${keyFor(s.name)}.json?auth=${token}`, { method: 'PUT', body: JSON.stringify(body) });
            if (r.status === 401) { idToken = null; throw new Error('Not authorised (check database rules / UID)'); }
            if (!r.ok) throw new Error('DB write failed: HTTP ' + r.status);
            lastSent = s; lastSentAt = Date.now(); lastError = '';
            setStatus('live', `Live · ${s.map} (${s.tx}, ${s.ty})`);
        } catch (e) {
            lastError = e.message;
            console.warn('[LiveTracker]', e.message);
            setStatus('error', e.message);
            await new Promise(res => setTimeout(res, 3000)); // back off a bit after an error
        } finally {
            inFlight = false;
        }
    }

    function markOffline() {
        const s = lastSent;
        if (!s || !idToken) return;
        try {
            fetch(`${DB}/players/${keyFor(s.name)}.json?auth=${idToken}`, {
                method: 'PATCH', keepalive: true, body: JSON.stringify({ online: false, t: { '.sv': 'timestamp' } }),
            });
        } catch (e) { /* page is closing */ }
    }

    // ---------- Small status badge (click to pause/resume) ----------
    let badge;
    function makeBadge() {
        badge = document.createElement('div');
        badge.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:99999;padding:4px 9px;border-radius:12px;' +
            'font:12px/1.4 system-ui,sans-serif;background:rgba(0,0,0,.65);color:#fff;cursor:pointer;user-select:none;';
        badge.title = 'FlatMMO Live Tracker — click to pause/resume sharing';
        badge.onclick = () => {
            paused = !paused;
            if (paused) { markOffline(); setStatus('paused', 'Sharing paused'); } else { lastSent = null; }
        };
        document.body.appendChild(badge);
    }
    function setStatus(kind, text) {
        if (!badge) return;
        const dot = { live: '#3ddc84', waiting: '#f5c542', error: '#ff5252', paused: '#9e9e9e' }[kind] || '#fff';
        badge.innerHTML = `<span style="color:${dot}">●</span> ${text}`;
    }

    // Debug helper: type FMLive.state() in the console to see what's being sent.
    window.FMLive = { state: readState, lastError: () => lastError, pause: () => { paused = true; }, resume: () => { paused = false; } };

    if (CONFIG.apiKey.startsWith('PASTE')) {
        console.warn('[LiveTracker] Fill in CONFIG at the top of the userscript first.');
        return;
    }
    makeBadge();
    setStatus('waiting', 'Starting…');
    setInterval(tick, CONFIG.sendEveryMs);
    window.addEventListener('pagehide', markOffline);
})();
