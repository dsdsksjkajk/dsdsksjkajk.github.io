// Live map admin page. Signs this browser in anonymously and shows its ID; the owner adds that ID under "admins" in the
// Firebase console once (nobody can add themselves: the rules don't allow writing there). Admins can then hide names,
// block browsers and delete bad data. Everything else on the map stays read-only for visitors.
const C = window.LIVE_CONFIG || {}, FB = C.firebase || {};
const V = '10.12.2';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ago = ms => { const s = Math.max(0, ms / 1000); return s < 90 ? Math.round(s) + 's ago' : s < 5400 ? Math.round(s / 60) + 'm ago' : s < 172800 ? Math.round(s / 3600) + 'h ago' : Math.round(s / 86400) + 'd ago'; };
const vtext = v => v ? `${Math.floor(v / 10000)}.${Math.floor(v / 100) % 100}.${v % 100}` : '?';
function toast(t) { const el = $('toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, 2600); }

const appMod = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
const authMod = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`);
const d = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-database.js`);
const app = appMod.initializeApp(FB);
const auth = authMod.getAuth(app);
if (C.authEmulator) authMod.connectAuthEmulator(auth, C.authEmulator, { disableWarnings: true });
const db = d.getDatabase(app);

const cred = auth.currentUser ? { user: auth.currentUser } : await new Promise(res => {
    const off = authMod.onAuthStateChanged(auth, u => { if (u) { off(); res({ user: u }); } });
    authMod.signInAnonymously(auth).catch(e => { $('who').innerHTML = `<h2>This browser</h2><div class="no">Couldn't sign in: ${esc(e.message)}</div>`; });
});
const uid = cred.user.uid;
const isAdmin = (await d.get(d.ref(db, 'admins/' + uid)).catch(() => null))?.val() === true;

$('who').innerHTML = `<h2>This browser ${isAdmin ? '<span class="tag" style="color:var(--good);border-color:rgba(124,217,146,.45)">admin</span>' : ''}</h2>
  <div class="muted" style="margin-bottom:6px">Admin ID of this browser:</div>
  <div style="display:flex;gap:8px;align-items:center"><div class="id" style="flex:1">${esc(uid)}</div><button id="copyId">copy</button></div>
  ${isAdmin ? '<p class="ok" style="margin:10px 0 0">You can use the tools below. To move, rename or hide maps and add doors by hand, open the <a href="./">live map</a> and press <b>edit</b>.</p>' : `
  <p class="no" style="margin:12px 0 4px">Not an admin yet. To make this browser an admin (once):</p>
  <ol>
    <li>Open the Firebase console → <b>Realtime Database</b> → <b>Data</b> (資料).</li>
    <li>Hover the top line (the database link) and press <b>+</b>. Key: <code>admins</code>, then press <b>+</b> again inside it.</li>
    <li>Key: the ID above. Value: <code>true</code>. Press <b>Add</b>.</li>
    <li>Reload this page.</li>
  </ol>
  <p class="muted" style="margin:8px 0 0">The ID belongs to this browser only. Clearing site data makes a new one, so add the new one too if that happens.</p>`}`;
$('copyId').onclick = async () => { try { await navigator.clipboard.writeText(uid); toast('Copied'); } catch (e) { toast("Couldn't copy"); } };

try { if (isAdmin) localStorage.setItem('dsLiveMap_admin', '1'); else localStorage.removeItem('dsLiveMap_admin'); } catch (e) { /* fine */ }   // lets the map page show "edit"
if (isAdmin) start();

function start() {
    $('tools').hidden = false;
    const data = { players: {}, hidden: {}, blocked: {}, links: {}, maps: {}, props: {} };
    const watch = (path, key) => d.onValue(d.ref(db, path), s => { data[key] = s.val() || {}; render(); }, e => toast(e.message));
    watch('players', 'players'); watch('hidden', 'hidden'); watch('blocked', 'blocked');
    watch('world/links', 'links'); watch('world/maps', 'maps');
    d.onValue(d.ref(db, 'world/props'), s => { data.props = s.val() || {}; render(); });   // only admins load all of these
    const set = async (path, val, msg) => { try { await d.set(d.ref(db, path), val); toast(msg); } catch (e) { toast('Failed: ' + e.message); } };
    const sure = q => confirm(q);
    $('filter').oninput = render;
    $('clearSight').onclick = () => sure('Delete every sighting?') && set('world/sightings', null, 'Sightings cleared');
    $('clearRes').onclick = () => sure('Delete every respawn timer?') && set('world/respawn', null, 'Respawn timers cleared');
    $('clearDoors').onclick = () => sure('Delete every door players taught the map? (They come back as people walk through doors again.)') && set('world/links', null, 'Doors cleared');
    $('clearMobs').onclick = () => sure('Delete every remembered mob and NPC? (They come back as players walk around.)') && set('world/mobs', null, 'Mobs cleared');
    $('clearLive').onclick = () => sure('Delete every live scene? (They come back as players move.)') && set('world/live', null, 'Live scenes cleared');

    function rows(id, nId, head, items, row) {
        const q = $('filter').value.trim().toLowerCase();
        const shown = items.filter(it => !q || JSON.stringify(it).toLowerCase().includes(q));
        $(nId).textContent = shown.length === items.length ? items.length : `${shown.length} of ${items.length}`;
        $(id).innerHTML = `<tr>${head.map(h => `<th class="${h.startsWith('~') ? 'hide-sm' : ''}">${esc(h.replace('~', ''))}</th>`).join('')}<th></th></tr>`
            + (shown.length ? shown.slice(0, 400).map(row).join('') : `<tr><td colspan="${head.length + 1}" class="muted">Nothing here.</td></tr>`);
    }
    function render() {
        const now = Date.now();
        const P = Object.entries(data.players).map(([k, v]) => ({ k, ...v })).sort((a, b) => (b.t || 0) - (a.t || 0));
        rows('players', 'nPlayers', ['Name', 'Seen', '~Script', '~Browser'], P, p => {
            const hid = data.hidden[p.k] === true, blk = p.uid && data.blocked[p.uid] === true;
            return `<tr><td>${esc(p.name || p.k)}${hid ? '<span class="tag bad">hidden</span>' : ''}${blk ? '<span class="tag bad">blocked</span>' : ''}</td>
              <td class="mono">${p.t ? ago(now - p.t) : '?'}</td><td class="mono hide-sm">${vtext(p.v)}</td><td class="mono hide-sm">${esc(String(p.uid || '').slice(0, 8))}</td>
              <td class="a"><button data-hide="${esc(p.k)}" class="${hid ? 'on' : ''}">${hid ? 'unhide' : 'hide name'}</button>${p.uid ? `<button data-block="${esc(p.uid)}" class="${blk ? 'on' : ''}">${blk ? 'unblock' : 'block browser'}</button>` : ''}<button class="danger" data-delp="${esc(p.k)}">delete</button></td></tr>`;
        });
        const bans = [...Object.keys(data.hidden).map(k => ({ type: 'name', k })), ...Object.keys(data.blocked).map(k => ({ type: 'browser', k }))];
        rows('bans', 'nBans', ['What', 'Who'], bans, b => `<tr><td class="mono">${b.type === 'name' ? 'hidden name' : 'blocked browser'}</td><td class="mono">${esc(b.k)}${b.type === 'browser' ? ` <span class="muted">${esc(Object.values(data.players).filter(p => p.uid === b.k).map(p => p.name).join(', '))}</span>` : ''}</td>
            <td class="a"><button data-${b.type === 'name' ? 'hide' : 'block'}="${esc(b.k)}" class="on">${b.type === 'name' ? 'unhide' : 'unblock'}</button></td></tr>`);
        const doors = [];
        for (const [a, bs] of Object.entries(data.links)) for (const [b, votes] of Object.entries(bs || {})) doors.push({ a, b, voters: Object.keys(votes || {}).length, sample: Object.values(votes || {})[0] });
        rows('doors', 'nDoors', ['From', 'To', '~Reports', 'Players'], doors, x => `<tr><td class="mono">${esc(x.a)}</td><td class="mono">${esc(x.b)}</td><td class="mono hide-sm">${esc(String(x.sample).slice(0, 40))}</td><td class="mono">${x.voters}</td>
            <td class="a"><button class="danger" data-path="world/links/${esc(x.a)}/${esc(x.b)}">delete</button></td></tr>`);
        const maps = Object.entries(data.maps).map(([k, v]) => ({ k, area: v && v.area, t: v && v.t })).sort((a, b) => a.k.localeCompare(b.k));
        rows('maps', 'nMaps', ['Map', 'Area', '~Learned'], maps, m => `<tr><td class="mono">${esc(m.k)}</td><td>${esc(m.area || '')}</td><td class="mono hide-sm">${m.t ? ago(now - m.t) : ''}</td>
            <td class="a"><button class="danger" data-path="world/maps/${esc(m.k)}">delete</button></td></tr>`);
        const props = Object.entries(data.props).map(([k, v]) => ({ k, n: String(v || '').split(';').filter(Boolean).length, sample: String(v || '').split(';').slice(0, 3).map(r => r.split('|')[0]).join(', ') })).sort((a, b) => a.k.localeCompare(b.k));
        rows('props', 'nProps', ['Map', 'Objects', '~Examples'], props, p => `<tr><td class="mono">${esc(p.k)}</td><td class="mono">${p.n}</td><td class="mono hide-sm">${esc(p.sample)}</td>
            <td class="a"><button class="danger" data-path="world/props/${esc(p.k)}">delete</button></td></tr>`);
    }
    document.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.hide) { const on = data.hidden[b.dataset.hide] === true; set('hidden/' + b.dataset.hide, on ? null : true, on ? 'Name shown again' : 'Name hidden'); }
        else if (b.dataset.block) { const on = data.blocked[b.dataset.block] === true; set('blocked/' + b.dataset.block, on ? null : true, on ? 'Browser unblocked' : 'Browser blocked'); }
        else if (b.dataset.delp) { if (sure(`Delete ${b.dataset.delp}'s entry? (It comes back if they keep playing, unless hidden or blocked.)`)) { set('players/' + b.dataset.delp, null, 'Deleted'); d.set(d.ref(db, 'looks/' + b.dataset.delp), null).catch(() => {}); } }
        else if (b.dataset.path) { if (sure(`Delete ${b.dataset.path}?`)) set(b.dataset.path, null, 'Deleted'); }
    });
}
