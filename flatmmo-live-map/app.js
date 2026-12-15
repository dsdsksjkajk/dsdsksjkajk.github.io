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
// Some outdoor maps have a word in their name even though they're just the next bit of the surface
// (m1013_970_bundle_reward, east of Jafa outpost). They count as surface when players walk into them across a map edge
// and there's no plain map at that spot, when config "surfaceMaps" lists them, or when an admin ticks it (layout/surface).
const surfaceNamed = new Set();
// Depth learned from ladders: a ladder joins two maps at the same spot, so one sits right under the other.
// Counting down from the surface gives each underground area its real layer (Pirate Isle tunnel 1, thieves hideout 2…).
const ladderDepth = new Map();
// Two different areas can never really be in the same spot on one layer. When they would be (the badge shop's basement
// and the underground farm, both "under" Mystic Vale), the weaker one is taken off the layer and gets its own place.
const offLayer = new Set();   // map -> layer ("2", "1 sewers"…) when it differs from the guess by name
// admin "put it in…": map -> true (the surface) / false (its own place) / "L2" (layer 2) / "P<map>" (the place that map is in)
let layoutSurface = new Map();
const putIn = map => { const v = layoutSurface.get(map); return typeof v === 'string' ? v : null; };
const isGrid = map => GRID_RE.test(map || '') || surfaceNamed.has(map);
const SHIFTS = C.shifts || [];
// grid position of a map, after moving blocks that are numbered far away but really join on (config "shifts")
// works for plain maps (m1000_1100) and named ones (m1004_1009_phantos); a rule with "suffix" only moves maps with that name
function gridXY(map, base, noCorr) {
    const m = /^m(\d+)_(\d+)(?:_(.+))?$/.exec(map || '');
    if (!m) return null;
    let gx = +m[1], gy = +m[2];
    const suffix = m[3] || '';
    for (const s of SHIFTS) {
        if (s.suffix ? s.suffix !== suffix : false) continue;
        if (gx >= s.x[0] && gx <= s.x[1] && gy >= s.y[0] && gy <= s.y[1]) { gx += s.dx || 0; gy += s.dy || 0; break; }
    }
    if (!base) { const L = learnedShift(gx, gy); if (L) { gx += L[0]; gy += L[1]; } }
    if (!base && !noCorr && corrections.size) {   // single maps players' walks showed to be in the wrong spot
        const c = corrections.get(map) || (suffix && corrections.get(`m${m[1]}_${m[2]}`));
        if (c) { gx += c[0]; gy += c[1]; }
    }
    if (!base && layoutMoves.size) {   // moved by hand on the map (admin edit mode); rooms and caves follow their map
        const mv = layoutMoves.get(map) || (suffix && layoutMoves.get(`m${m[1]}_${m[2]}`));
        if (mv) { gx += mv[0]; gy += mv[1]; }
    }
    return [gx, gy];
}
// ---------- Joins learned from players walking off one map edge onto another (see "Doors" below) ----------
// Blocks of maps that nobody put in config "shifts" get moved next to the block they were walked to from.
let doorLinks = [];          // doors players walked through: [{ a, b, fx, fy, tx, ty, voters, n, edge }]
let learnedSig = '';
let layoutMoves = new Map(), layoutNames = new Map(), layoutHidden = new Set(), layoutDoors = {}, lastLinksVal = null;   // admin edits (layout/)
let corrections = new Map();   // map -> [dx, dy]: moved because walks across its edges disagreed with where it was
let correctionSig = '';
let learnedBase = new Map();    // "gx,gy" of every surface map (after config shifts) -> [dx, dy] or null
const learnedCache = new Map();
function learnedShift(gx, gy) {
    if (!learnedBase.size) return null;
    const k = gx + ',' + gy;
    if (learnedCache.has(k)) return learnedCache.get(k);
    let v = learnedBase.get(k);
    if (v === undefined) {   // a named map (zone / underground / room): follow the nearest surface map
        let bd = Infinity; v = null;
        for (const [kk, sh] of learnedBase) { const [x, y] = kk.split(',').map(Number), d = Math.max(Math.abs(x - gx), Math.abs(y - gy)); if (d < bd) { bd = d; v = sh; } }
        if (bd > (WORLD.joinWithin || 12)) v = null;
    }
    learnedCache.set(k, v);
    return v;
}
// where a named map (zone / underground) goes, in the same coordinates as the surface
// A named place (its own view) only needs its maps right relative to each other, and their own numbers already are.
// Surface shifts (desert, island, docks…) would pull neighbours apart where they cross a block boundary
// (m1009_976_desert_temple and m1009_977_desert_temple_2), so places only take shifts written for their name, and hand moves.
function zoneXY(map) {
    const m = /^m(\d+)_(\d+)(?:_(.+))?$/.exec(map || '');
    if (!m) return null;
    let gx = +m[1], gy = +m[2];
    const suffix = m[3] || '';
    for (const s of SHIFTS) {
        if (!s.suffix || s.suffix !== suffix) continue;
        if (gx >= s.x[0] && gx <= s.x[1] && gy >= s.y[0] && gy <= s.y[1]) { gx += s.dx || 0; gy += s.dy || 0; break; }
    }
    const mv = layoutMoves.get(map); if (mv) { gx += mv[0]; gy += mv[1]; }
    return [gx, gy];
}
// An underground area moves as one block: all its maps take the shift most of them have, so an area crossing a
// surface block boundary (the desert temple prison's underground) isn't torn apart. Set by computeLadderDepth.
const layerShift = new Map();   // map -> [dx, dy]
function rawXY(map) { const m = /^m(\d+)_(\d+)/.exec(map || ''); return m ? [+m[1], +m[2]] : null; }
function placeOffset(map) {
    let p;
    if (isZoneMap(map)) p = zoneXY(map);
    else if (layerShift.has(map)) {
        const r = rawXY(map), s = layerShift.get(map), mv = layoutMoves.get(map) || [0, 0];
        p = [r[0] + s[0] + mv[0], r[1] + s[1] + mv[1]];
    } else p = gridXY(map);
    if (!p) return null;
    const row = WORLD.yUp ? WORLD.origin[1] - p[1] : p[1] - WORLD.origin[1];
    return { x: (p[0] - WORLD.origin[0]) * WORLD.mapW, y: row * WORLD.mapH };
}
function gridOffset(map) {   // plain surface maps only (mXXXX_YYYY); named maps use placeOffset
    if (!isGrid(map)) return null;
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
const PLACE_NAMES = C.placeNames || {};   // labels for underground maps
const ZONE_ALIAS = C.zoneJoin || {};       // e.g. { phantos: 'ghost_mansion' }: show two named areas as one        // single maps listed in the dropdown: hell levels, hideouts…
const gridMaps = new Set();
const regionOf = new Map();   // map -> region id ("R:…")
let regions = [];             // [{ id, maps, x0, y0, x1, y1, fixedName }]
const isRegion = s => typeof s === 'string' && s.startsWith('R:');
// Underground layers: hell levels, hideouts, sewers… drawn at the spot of the map above them ("U:1" = layer 1).
const UNDER = C.underground || {};
const knownUnder = new Set(Object.keys(UNDER));
// A layer is "1", "2", … or "1 sewers" for a second set of places at the same depth that would otherwise overlap.
// Maps with a word after the grid numbers are one of three things:
//   underground (layers):  hell, sewers, caves, mines, hideouts, "under…"   -> drawn under the map above them
//   single rooms:          houses (_insideN), banks, shops, the mayor…       -> their own little view
//   named areas (zones):   ghost_mansion, phantos, mount_frostvale…          -> their own multi-map view, laid out by their numbers
const UNDER_RE = new RegExp(C.undergroundWords || 'sewer|under|cave|hideout|charcoal|prospect|mine|dungeon|crypt|basement|cellar|tunnel|hell');
const ROOM_RE = new RegExp(C.roomWords || '^(inside\\d*|bank|mayor|shop|store|house\\d*|bundle_reward|.*_inside\\d*)$');
function layerOf(map) {
    if (UNDER[map] != null) return String(UNDER[map]);
    if (surfaceNamed.has(map)) return null;
    const put = putIn(map);
    if (put && put[0] === 'L') return put.slice(1);   // put on a layer by an admin
    if (put && put[0] === 'P') return null;           // put in a place by an admin
    if (offLayer.has(map) || layoutSurface.get(map) === false) return null;   // its own place (clash, or set by an admin)
    if (ladderDepth.has(map)) return ladderDepth.get(map);
    const m = PARENT_RE.exec(map || ''); if (!m) return null;
    const h = /^hell(\d*)$/.exec(m[2]); if (h) return String(h[1] || 1);
    if (ROOM_RE.test(m[2]) || !UNDER_RE.test(m[2])) return null;
    if (/sewer/.test(m[2])) return '1 sewers';
    return '1';
}
const suffixOf = map => (PARENT_RE.exec(map || '') || [])[2] || '';
const isZoneMap = map => { const put = putIn(map); if (put && put[0] === 'P') return true;
    return !surfaceNamed.has(map) && !!parentMap(map) && !layerOf(map) && (!ROOM_RE.test(suffixOf(map)) || layoutSurface.get(map) === false); };
function layerLabel(L) {
    const m = /^(\d+)\s*(.*)$/.exec(String(L));
    return m ? 'Layer ' + m[1] + (m[2] ? ' · ' + m[2][0].toUpperCase() + m[2].slice(1) : '') : 'Layer ' + L;
}
const isLayer = s => typeof s === 'string' && s.startsWith('U:');
const isZone = s => typeof s === 'string' && s.startsWith('Z:');
const isArea = s => isRegion(s) || isLayer(s) || isZone(s);   // a view made of several maps
// zones: maps sharing a name (e.g. "ghost_mansion") and close to each other form one area
const zoneMapsAll = new Set();
const zoneOf = new Map();     // map -> zone id
let zones = [];               // [{ id, maps }]
function addZoneMap(map) {
    if (zoneMapsAll.has(map)) return;
    zoneMapsAll.add(map); getMapImage(map);
    rebuildZones();
}
function rebuildZones() {
    const bySuffix = new Map();
    for (const m of zoneMapsAll) { const k = ZONE_ALIAS[suffixOf(m)] || suffixOf(m); if (!bySuffix.has(k)) bySuffix.set(k, []); bySuffix.get(k).push(m); }
    zones = []; zoneOf.clear();
    for (const [suffix, list] of bySuffix) {
        list.sort();
        const parent = new Map(list.map(m => [m, m]));
        const find = m => { while (parent.get(m) !== m) m = parent.get(m); return m; };
        for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
            const a = zoneXY(list[i]), b = zoneXY(list[j]);
            if (Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) <= JOIN) parent.set(find(list[j]), find(list[i]));
        }
        const groups = new Map();
        for (const m of list) { const r = find(m); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(m); }
        for (const maps of groups.values()) zones.push({ id: 'Z:' + maps[0], suffix, maps });
    }
    // "mount_frostvale_agility" joins "mount_frostvale" if it's next to it and doesn't sit on top of it
    const spot = m => zoneXY(m).join(',');
    for (const z of [...zones].sort((a, b) => b.suffix.length - a.suffix.length)) {
        if (/_\d+$/.test(z.suffix)) continue;   // "desert_temple_2" is another floor of desert_temple: its own place
        const walked = h => doorLinks.some(l => !l.admin && (z.maps.includes(l.a) && h.maps.includes(l.b) || z.maps.includes(l.b) && h.maps.includes(l.a)));
        const host = zones.find(h => h !== z && z.suffix.startsWith(h.suffix + '_') && walked(h)
            && !z.maps.some(m => h.maps.some(n => spot(n) === spot(m)))
            && z.maps.some(m => h.maps.some(n => { const a = zoneXY(m), b = zoneXY(n); return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) <= JOIN; })));
        if (host) { host.maps.push(...z.maps); zones = zones.filter(q => q !== z); }
    }
    // players walked straight across a map edge from one place into another: whatever the names, it's one place
    for (const l of doorLinks) {
        if (l.admin || !edgeRaw(l)) continue;
        const za = zones.find(z => z.maps.includes(l.a)), zb = zones.find(z => z.maps.includes(l.b));
        if (!za || !zb || za === zb) continue;
        const p = zoneXY(l.a), q = zoneXY(l.b);
        if (Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1])) > 1) continue;
        if (zb.maps.some(m => za.maps.some(n => spot(n) === spot(m)))) continue;   // would sit on top of each other
        const [keep, drop] = za.maps.length >= zb.maps.length ? [za, zb] : [zb, za];
        keep.maps.push(...drop.maps); zones = zones.filter(z => z !== drop);
    }
    // maps an admin put in a place join the place that the chosen map is in
    for (const z of [...zones]) for (const m of [...z.maps]) {
        const put = putIn(m); if (!put || put[0] !== 'P') continue;
        const target = zones.find(q => q !== z && q.maps.includes(put.slice(1)));
        if (!target) continue;
        z.maps = z.maps.filter(x => x !== m); target.maps.push(m);
        if (!z.maps.length) zones = zones.filter(q => q !== z);
    }
    for (const z of zones) for (const m of z.maps) zoneOf.set(m, z.id);
    zoneNameVer++;
    for (const p of players.values()) if (isZoneMap(p.data.map)) p.space = zoneOf.get(p.data.map);
}
// when two places would get the same name ("Desert" for every temple floor), the clearer name from the map's own
// name is used instead: "Desert Temple 2", "Desert Temple Prison Under"
function zoneName(z) {
    if (zoneNameCache.ver !== zoneNameVer) {
        zoneNameCache = new Map(); zoneNameCache.ver = zoneNameVer;
        const base = new Map(zones.map(q => [q, baseZoneName(q)])), seen = new Map();
        for (const n of base.values()) seen.set(n, (seen.get(n) || 0) + 1);
        for (const [q, n] of base) {
            const own = q.suffix.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
            zoneNameCache.set(q.id, seen.get(n) > 1 && q.suffix.length >= 3 ? own : n);
        }
    }
    return zoneNameCache.get(z.id) || baseZoneName(z);
}
let zoneNameCache = new Map(), zoneNameVer = 0;
function baseZoneName(z) {
    const counts = new Map();
    for (const m of z.maps) { const a = areaByMap.get(m); if (a) counts.set(a, (counts.get(a) || 0) + 1); }
    const best = [...counts].sort((a, b) => b[1] - a[1])[0];
    if (best) return best[0].replace(/\s*\(.*\)$/, '');
    return z.suffix.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}
// which wiki area a place belongs to ("Everbrook", "Ghost Mansion", "Atlas"…), for grouping the view menu: config
// placeRegions first (by the maps' own words), then the area name the game gives its maps, then the nearest surface area
const REGION_ORDER = C.placeRegionOrder || [];
const REGION_WORDS = [[/jafa|desert/i, 'Desert'], [/frostvale|northern field/i, 'Frostvale'], [/omboko|jungle|tribe/i, 'Omboko'],
    [/mystic vale/i, 'Mystic Vale'], [/everbrook/i, 'Everbrook'], [/ghost|phantos|haunted/i, 'Ghost Mansion'], [/atlas|reef|ocean/i, 'Atlas'],
    [/volcan|volcky/i, 'Volcano'], [/dock haven|pier/i, 'Dock Haven'], [/pirate/i, 'Pirate Isle'], [/beach/i, 'Beach'],
    [/evil vale|wizard/i, 'Evil Vale'], [/thie|theive/i, 'Thieves Hideout'], [/sewer/i, 'Sewer'], [/hell/i, 'Hell']];
const regionFromWords = t => { for (const [re, r] of REGION_WORDS) if (re.test(t || '')) return r; return null; };
function placeGroup(z) {
    for (const m of z.maps) for (const [re, r] of C.placeRegions || []) if (re.test(suffixOf(m))) return r;
    const byArea = regionFromWords(zoneName(z)) || z.maps.map(m => regionFromWords(areaByMap.get(m))).find(Boolean);
    if (byArea) return byArea;
    for (const m of z.maps) {   // the surface area it's entered from
        const p = parentMap(m); if (!p) continue;
        let a = areaByMap.get(p);
        if (!a) { const q = gridXY(p); let bd = Infinity;
            for (const g of gridMaps) { const n = areaByMap.get(g); if (!n) continue; const r = gridXY(g), d = Math.max(Math.abs(q[0] - r[0]), Math.abs(q[1] - r[1])); if (d < bd && d <= 2) { bd = d; a = n; } } }
        const r = regionFromWords(a); if (r) return r;
    }
    return 'Elsewhere';
}
function addGridMaps(list) {
    let added = false;
    for (const m of list) if (isGrid(m) && !gridMaps.has(m)) { gridMaps.add(m); getMapImage(m); added = true; }
    if (added) { computeLearned(); computeCorrections(); rebuildRegions(); }
}
function rebuildRegions() {
    const list = [...gridMaps].filter(m => !layoutHidden.has(m)).sort();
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
    if (isZoneMap(map)) { addZoneMap(map); return zoneOf.get(map); }
    if (!gridOffset(map)) return map || '?';
    addGridMaps([map]);   // a map nobody has seen before: it appears on the map automatically
    return regionOf.get(map);
}
function toSpace(map, x, y) { const o = gridOffset(map) || ((layerOf(map) || isZoneMap(map)) && placeOffset(map)); return o ? { x: o.x + x, y: o.y + y } : { x, y }; }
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
const imgBad = url => !!(imgCache.get(url) || {}).bad;
const standFrame = (who, still) => still ? 1 : animFrame(2, 50, who);
function img(url) {
    let i = imgCache.get(url);
    if (!i) { i = new Image(); i.onerror = () => { i.bad = true; }; i.src = url; imgCache.set(url, i); }
    return i.complete && !i.bad && i.naturalWidth ? i : null;
}
// names with unusual characters arrive encoded by the script ('_x2d_' is '-')
// admin hides (layout/objects/<map or "all">/<picture> = "x" for every one, or "x.y,x.y" for those spots): for junk that
// players' scripts recorded, like a boss's fire attack, and that they'd otherwise keep saving again
let layoutObjs = new Map(), layoutVer = 0;
const objKey = f => keyFor(f).replace(/[^A-Za-z0-9_-]/g, '_');
const objsCache = new Map();
// Scripts before 4.22 sometimes saved a map's objects under the next map's name (teleports, map edges). Two maps with the
// same (or 90% the same) objects can't both be right, so neither shows until a newer script saves them again. Rooms
// built from one template (two banks, two houses) are allowed to look alike.
let objsDirty = true, dupObjMaps = new Set();
function setObjs(map, list) { objectsByMap.set(map, list); objsDirty = true; }
function findDupObjs() {
    objsDirty = false; dupObjMaps = new Set();
    const sets = [...objectsByMap].filter(([, l]) => l && l.length >= 3).map(([m, l]) => [m, new Set(l.map(o => o.f + '|' + o.x + '|' + o.y))]);
    for (let i = 0; i < sets.length; i++) for (let j = i + 1; j < sets.length; j++) {
        const [ma, A] = sets[i], [mb, B] = sets[j];
        const small = Math.min(A.size, B.size); let shared = 0;
        for (const k of A) if (B.has(k)) shared++;
        const same = shared === A.size && A.size === B.size || (small >= 5 && shared >= 0.9 * small);
        if (!same) continue;
        const sa = suffixOf(ma), sb = suffixOf(mb);
        if (sa && sa === sb && ROOM_RE.test(sa)) continue;   // two rooms from one template
        dupObjMaps.add(ma); dupObjMaps.add(mb);
    }
}
function objsFor(map) {
    if (objsDirty) findDupObjs();
    if (dupObjMaps.has(map)) return [];
    const raw = objectsByMap.get(map); if (!raw) return raw;
    const ed = layoutObjs.get(map), all = layoutObjs.get('all'); if (!ed && !all) return raw;
    const c = objsCache.get(map); if (c && c.raw === raw && c.ver === layoutVer) return c.out;
    const gone = (e, ob) => e && (e === 'x' || e.has(ob.x + '.' + ob.y));
    const out = raw.filter(ob => { const k = objKey(ob.f); return !gone(ed && ed.get(k), ob) && !gone(all && all.get(k), ob); });
    objsCache.set(map, { raw, ver: layoutVer, out });
    return out;
}
function parseObjects(str) {
    return String(str || '').split(';').filter(Boolean).map(r => { const [f, x, y, layers] = r.split('|'); return { f: String(f).replace(/_x([0-9a-f]{1,4})_/g, (m, h) => String.fromCharCode(parseInt(h, 16))), x: +x, y: +y, layers: layers || 'l' }; });
}
function parseLive(map, v) {
    if (minCode && v.v && v.v < minCode) return;   // from a script too old to trust
    const now = performance.now();
    // caps, so a junk scene can't swamp the page
    const npcList = String(v.npcs || '').split(';').filter(Boolean).slice(0, 120).map(r => { const [id, name, x, y, w, h, left, anim, frames, speed, label, hp, mhp, flags] = r.split('|'); return { id: 'n' + id, name, label: label || '', hp: +hp || 0, mhp: +mhp || 0, flags: flags || '', x: +x, y: +y, w: +w || 1, h: +h || 1, left: left === '1', anim: /^[A-Za-z0-9_]{1,30}$/.test(anim || '') ? anim : 'stand', frames: Math.min(+frames || 2, 99), speed: Number.isFinite(+speed) && speed !== undefined ? +speed : 50 }; });
    const others = String(v.others || '').split(';').filter(Boolean).slice(0, 80).map(r => { const [name, x, y, left, ...rest] = r.split('|'); return { id: 'p' + name, name, x: +x, y: +y, left: left === '1', look: rest.join('|') }; });
    for (const e of [...npcList, ...others]) {
        const k = map + '|' + e.id, pos = toSpace(map, e.x, e.y);
        let st = ents.get(k);
        if (!st || Math.hypot(st.to.x - pos.x, st.to.y - pos.y) > JUMP_TILES) st = { from: { ...pos }, to: { ...pos }, disp: { ...pos }, start: now, dur: 1000 };
        else { st.dur = Math.max(200, Math.min(2000, now - st.start)); st.from = { ...st.disp }; st.to = { ...pos }; st.start = now; }
        st.seen = now; ents.set(k, st); e.k = k;
    }
    liveByMap.set(map, { t: (v.t || 0) - serverOffset, npcs: npcList, others });
    for (const n of npcList) if (n.name) { if (!npcSeen.has(map)) npcSeen.set(map, new Map()); npcSeen.get(map).set(n.name, { x: n.x, y: n.y, label: n.label, mhp: n.mhp, flags: (n.flags.includes('a') ? 'a' : '') + (n.mhp > 0 ? 'f' : '') }); }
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

// ---------- Script versions ----------
// The hosted userscript is the single source of truth: its @version is the latest, its MIN_VERSION the oldest allowed.
const vcode = v => String(v).split('.').map(Number).reduce((a, n, i) => a + (n || 0) * [10000, 100, 1][i], 0);
let latestCode = 0, minCode = 0;
const blocked = new Map();   // players whose script is older than MIN_VERSION: listed, but kept off the map
fetch('flatmmo-live-map.user.js?t=' + Date.now(), { cache: 'no-store' }).then(r => r.text()).then(txt => {
    latestCode = vcode((/@version\s+([\d.]+)/.exec(txt) || [])[1] || 0);
    minCode = vcode((/MIN_VERSION\s*=\s*'([\d.]+)'/.exec(txt) || [])[1] || 0);
}).catch(() => {});
const tooOld = d => !!(minCode && d.v && d.v < minCode);
const outdated = d => !!(latestCode && (!d.v || d.v < latestCode));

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
let hiddenNames = new Set();   // names the map's owner hid (admin page)
function upsert(key, d) {
    if (hiddenNames.has(String(key).toLowerCase())) { players.delete(key); return; }
    if (typeof d.x !== 'number' || typeof d.y !== 'number') return;
    if (tooOld(d)) { players.delete(key); blocked.set(key, d); if (selected === key) selected = null; return; }
    blocked.delete(key);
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
        const jumped = p.space !== space || Math.hypot(p.to.x - pos.x, p.to.y - pos.y) > JUMP_TILES;
        if (jumped) {   // changed space or teleported: snap, and don't draw a line across the map
            p.disp = { ...pos };
            if (p.trail.length) p.trail.push(null);   // break in the trail
        }
        p.space = space;
        p.from = { ...p.disp };
        p.to = { ...pos };
        p.start = now;
        p.dur = Math.max(80, Math.min(900, gap));   // play the move back over the time it took (running looks twice as fast)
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
        hp: v.hp, mhp: v.mhp, lvl: v.lvl, path: v.path || '', fl: !!v.fl, v: v.v || 0,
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

const placeName = d => layoutNames.get(d.map) || PLACE_NAMES[d.map] || d.area || (PLACES.find(q => q.map === d.map) || {}).name || areaByMap.get(d.map) || (parentMap(d.map) && areaByMap.get(parentMap(d.map)) ? areaByMap.get(parentMap(d.map)) + ' (inside)' : d.map || '?');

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
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const places = words.length ? findPlaces(words) : [];
    placeMatches = places;

    if (!players.size) {
        listEl.innerHTML = words.length ? '' : `<div class="empty">${errorText ? esc(errorText) : 'No one is sharing right now.'}</div>`;
        $('hits').textContent = words.length ? `${places.length} found` : '';
        $('search').classList.toggle('has-hits', !!words.length);
        matches = [];
        renderPlaces(places, words);
        return;
    }
    let rows = [...players.entries()].sort((a, b) => (isOnline(b[1].data) - isOnline(a[1].data)) || (b[1].data.t - a[1].data.t));
    // search: every word has to match the name, place, map or what they're doing
    if (words.length) {
        const hay = d => [d.name, placeName(d), d.map, activity(d.act), d.area].join(' ').toLowerCase();
        rows = rows.filter(([, p]) => words.every(w => hay(p.data).includes(w)));
        // exact or starts-with name matches first
        const q = words.join(' ');
        const rank = d => { const n = String(d.name).toLowerCase(); return n === q ? 0 : n.startsWith(q) ? 1 : 2; };
        rows.sort((a, b) => rank(a[1].data) - rank(b[1].data));
    }
    matches = rows.map(([k]) => k);
    const LIST_MAX = 300;   // a flood of fake names can't make the list endless; search still finds anyone
    const extra = rows.length - LIST_MAX;
    if (extra > 0) rows = rows.slice(0, LIST_MAX);
    countEl.textContent = online ? `${online} online` : '';
    $('hits').textContent = words.length ? `${rows.length + places.length} found` : '';
    $('search').classList.toggle('has-hits', !!words.length);
    if (words.length && !rows.length) {
        listEl.innerHTML = places.length ? '' : `<div class="empty">Nothing matches “${esc(query)}”.</div>`;
        renderPlaces(places, words);
        return;
    }
    listEl.innerHTML = '';
    for (const [key, p] of rows) {
        const d = p.data, on = isOnline(d);
        const act = on ? activity(d.act) : '';
        const stats = [d.lvl ? 'lvl ' + d.lvl : '', (d.hp != null && d.mhp) ? `hp ${d.hp}/${d.mhp}` : ''].filter(Boolean).join(' · ');
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'row' + (key === selected ? ' sel' : '');
        if (outdated(d)) b.title = 'This player is on an old version of the userscript';
        b.innerHTML = `<span class="dot" style="background:${on ? 'var(--good)' : 'var(--bad)'}"></span>
            <span class="who"><span class="name">${esc(d.name)}</span>${act ? `<span class="act">${esc(act)}</span>` : ''}
            <span class="meta">${esc(placeName(d))} (${d.tx ?? Math.floor(d.x)}, ${d.ty ?? Math.floor(d.y)}) · ${on ? '' : 'offline · '}${ago(Date.now() - d.t)}</span>
            ${stats ? `<span class="meta">${esc(stats)}</span>` : ''}${outdated(d) ? '<span class="old">old script</span>' : ''}</span>
            <span class="star${isFriend(d.name) ? ' on' : ''}" role="button" title="${isFriend(d.name) ? 'Friend: you get an alert when they come online. Click to remove.' : 'Add as friend: get an alert when they come online'}">${isFriend(d.name) ? '★' : '☆'}</span>`;
        b.onclick = ev => { if (ev.target.classList.contains('star')) { ev.stopPropagation(); toggleFriend(d.name); return; } select(key); };
        listEl.appendChild(b);
    }
    if (extra > 0) { const m = document.createElement('div'); m.className = 'empty'; m.textContent = `…and ${extra} more. Search to find them.`; listEl.appendChild(m); }
    renderPlaces(places, words);
    // players on a script older than MIN_VERSION: not on the map until they update
    for (const [key, d] of blocked) {
        if (Date.now() - d.t > HIDE_MIN * 60000) { blocked.delete(key); continue; }
        if (words.length && !words.every(w => [d.name, d.map, d.area].join(' ').toLowerCase().includes(w))) continue;
        const r = document.createElement('div');
        r.className = 'row blocked';
        r.title = 'Their userscript is too old, so they are not shown on the map until they update';
        r.innerHTML = `<span class="dot" style="background:var(--muted)"></span><span class="who"><span class="name">${esc(d.name)}</span><span class="old bad">update script</span>
            <span class="meta">hidden until they update the userscript</span></span>`;
        listEl.appendChild(r);
    }
}
setInterval(renderList, 250);

// ---------- Search ----------
const searchEl = $('search'), searchClear = $('searchClear');
let query = '', matches = [];
let placeMatches = [];
function setQuery(v) { query = v; searchEl.value = v; searchClear.hidden = !v; if (v) { loadAllProps(); loadMobs(); } renderList(); }
searchEl.addEventListener('input', () => setQuery(searchEl.value));
searchClear.onclick = () => { setQuery(''); searchEl.focus(); };
searchEl.addEventListener('keydown', e => {
    if (e.key === 'Enter' && matches.length) { select(matches[0]); searchEl.blur(); }   // follow the best match
    else if (e.key === 'Enter' && placeMatches.length) { goToPlace(placeMatches[0]); searchEl.blur(); }   // or go to the best place
    if (e.key === 'Escape') { setQuery(''); searchEl.blur(); }
});
document.addEventListener('keydown', e => {   // "/" jumps to the search box (unless you're typing somewhere)
    if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) {
        e.preventDefault();
        if ($('info').classList.contains('collapsed')) $('collapse').click();
        searchEl.focus(); searchEl.select();
    }
});


// ---------- Place search ----------
// Banks, rocks, trees, fishing spots, anvils, doors… come from the objects players' scripts saved (world/props), NPCs from
// live scenes seen while this page is open, and areas from map names (towns, hell levels, zones). All objects are
// downloaded once, the first time someone types in the search box (they're small), and again every 5 minutes.
const npcSeen = new Map();   // map -> Map(npc name -> { x, y })
let propsLoadedAt = 0, propsLoading = false;
async function loadAllProps() {
    if (!fb || propsLoading || Date.now() - propsLoadedAt < 5 * 60000) return;
    propsLoading = true;
    try {
        const snap = await fb.get(fb.ref(fb.db, 'world/props'));
        for (const [k, v] of Object.entries(snap.val() || {})) if (v) setObjs(k, parseObjects(v));
        propsLoadedAt = Date.now(); placeIndexAt = 0;
    } catch (e) { /* try again next time */ } finally { propsLoading = false; }
}
// Mobs and NPCs players' scripts have seen on each map (world/mobs/<map> = "name|shown name|max hp|flags|x.y,x.y;…"),
// drawn faded where nobody is around and found by the search. Downloaded on start and every 5 minutes (small).
let showMobs = (() => { try { return localStorage.getItem('dsLiveMap_mobs') !== '0'; } catch { return true; } })();
const mobsByMap = new Map();   // map -> [{ name, label, mhp, flags, pts: [{x, y}] }]
let mobsLoadedAt = 0, mobsLoading = false;
const MOB_MIN_SEEN = Number.isFinite(C.mobMinSeen) ? C.mobMinSeen : 2;
const isPet = name => /_pet$/i.test(name || '');   // players' pets follow their owner: shown live, never remembered or searched
function parseMobs(str) {
    return String(str || '').split(';').filter(Boolean).slice(0, 80).map(r => {
        const [name, label, mhp, flags, spots] = r.split('|');
        // spots are x.y.visits: only ones confirmed on enough separate visits show (older spots have no count)
        return { name, label: label || '', mhp: +mhp || 0, flags: flags || '', pts: String(spots || '').split(',').filter(Boolean).slice(0, 10).map(s => { const [x, y, c] = s.split('.').map(Number); return { x, y, c: Number.isFinite(c) ? c : 0 }; }).filter(p => Number.isFinite(p.x) && Number.isFinite(p.y) && p.c >= MOB_MIN_SEEN) };
    }).filter(m => /^[A-Za-z0-9_.-]{1,40}$/.test(m.name || '') && !isPet(m.name) && m.pts.length);
}
// admin edits (layout/mobs/<map>/<name> = "x" to delete it there, or "x.y,x.y" for its spots), always over what scripts saved
let layoutMobs = new Map();   // map -> Map(name -> 'x' | [{x, y}])
function mobsFor(map) {
    const saved = mobsByMap.get(map) || [], ed = layoutMobs.get(map);
    if (!ed) return saved;
    const out = [];
    for (const m of saved) { const e = ed.get(m.name); if (e === 'x') continue; out.push(e ? { ...m, pts: e, edited: true } : m); }
    for (const [name, e] of ed) if (e !== 'x' && !saved.some(m => m.name === name)) out.push({ name, label: '', mhp: 0, flags: '', pts: e, edited: true });
    return out.filter(m => m.pts.length);
}
function setMobs(val) {
    mobsByMap.clear();
    for (const [k, v] of Object.entries(val || {})) if (v) mobsByMap.set(k, parseMobs(v));
    mobsLoadedAt = Date.now(); placeIndexAt = 0;
}
async function loadMobs(force) {
    if (!fb || mobsLoading || !force && Date.now() - mobsLoadedAt < 2 * 60000) return;
    mobsLoading = true;
    try { setMobs((await fb.get(fb.ref(fb.db, 'world/mobs'))).val()); } catch (e) { /* next time */ } finally { mobsLoading = false; }
}
setInterval(() => { if (!document.hidden) loadMobs(); }, 60000);
const STATE_RE = /_(depleted|opened|closed|unlit|lit|empty|locked|full|stage_[a-z]+|left|right|\d+)$/;
const SKIP_OBJ = /^(none|farming_none|window_ceiling|colored_window|plants)$/;
const CATEGORIES = [   // extra words each kind of object can be found by
    [/bank/, 'bank banker'], [/_rock$|^rock$/, 'mining ore rock'], [/fish_spot|fishing_cage/, 'fishing fish'],
    [/(^|_)tree($|_)|pine|willow|oak/, 'woodcutting tree wood'], [/dig_spot|pile_of_sand/, 'digging dig'],
    [/anvil/, 'smithing anvil'], [/furnace|kiln/, 'smelting smithing furnace'], [/door|ladder|entrance|hole|stairs|sewers|gate/, 'entrance door way in'],
    [/sign$/, 'sign'], [/stall|shop|store|market/, 'shop store trade'], [/thieving|chest/, 'thieving chest'],
    [/farming|seeds/, 'farming farm'], [/agility/, 'agility'], [/altar|shrine|orb/, 'worship magic'],
    [/(^|_)fire$|torch/, 'fire'], [/boss_flag/, 'boss'], [/bed$/, 'bed'], [/well$/, 'water well'],
];
function prettyObj(f) {
    let b = String(f);
    for (let i = 0; i < 3; i++) b = b.replace(STATE_RE, '');
    if (/banker$|^portable_bank$|^bank_/.test(b)) b = 'bank';   // all the banker NPC-objects and bank chests are "a bank"
    return b.replace(/enterance/g, 'entrance').replace(/_/g, ' ');
}
const tagsFor = f => CATEGORIES.filter(([re]) => re.test(f)).map(([, t]) => t).join(' ');
function placeLabel(map) {
    if (layoutNames.has(map)) return layoutNames.get(map);
    if (areaByMap.get(map)) return areaByMap.get(map);
    const own = destName(map);
    if (own !== map) return own;
    const p = gridXY(map); if (!p) return map;   // no name of its own: "near" the closest named map next to it
    let best = null, bd = 2;
    for (const [m, a] of areaByMap) { const q = gridXY(m); if (!q || m.length !== map.length && !isGrid(m)) continue; const d = Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1])); if (d < bd) { bd = d; best = a; } }
    return best ? 'near ' + best.replace(/^Town:\s*/i, '') : map;
}
let placeIndex = [], placeIndexAt = 0;
function buildPlaceIndex() {
    const out = [], group = new Map();
    for (const map of objectsByMap.keys()) for (const ob of objsFor(map)) {
        if (SKIP_OBJ.test(ob.f)) continue;
        const name = prettyObj(ob.f), k = 'o|' + name + '|' + map;
        let e = group.get(k);
        if (!e) { group.set(k, e = { kind: 'obj', name, tags: tagsFor(ob.f), map, pts: [] }); out.push(e); }
        e.pts.push({ x: ob.x, y: ob.y, f: ob.f });
    }
    // mobs and NPCs: remembered ones (world/mobs), plus any seen live on this page that aren't remembered yet
    const mobKey = new Set();
    const addMob = (map, m) => {
        const fight = m.flags.includes('f') || m.mhp > 0, agg = m.flags.includes('a');
        mobKey.add(map + '|' + m.name);
        out.push({ kind: 'npc', name: m.label || titleCase(m.name), raw: m.name, mhp: m.mhp, agg, fight,
            tags: m.name.replace(/_/g, ' ') + ' npc' + (fight ? ' mob monster fight combat enemy' : ' person') + (agg ? ' aggressive' : ''),
            map, pts: m.pts.map(p => ({ x: p.x, y: p.y, npc: true })) });
    };
    for (const map of new Set([...mobsByMap.keys(), ...layoutMobs.keys()])) for (const m of mobsFor(map)) addMob(map, m);
    for (const [map, list] of npcSeen) for (const [name, p] of list) if (!mobKey.has(map + '|' + name) && !isPet(name))
        addMob(map, { name, label: p.label || '', mhp: p.mhp || 0, flags: p.flags || '', pts: [{ x: Math.round(p.x), y: Math.round(p.y) }] });
    // areas: town / area names from the game, grouped; plus layers and named zones from the dropdown
    const areas = new Map();
    for (const [map, a] of areaByMap) { const n = a.replace(/^Town:\s*/i, ''); if (!areas.has(n)) areas.set(n, []); areas.get(n).push(map); }
    for (const [name, maps] of areas) out.push({ kind: 'area', name, tags: 'area place town', maps, map: maps[0] });
    for (const L of layersKnown()) out.push({ kind: 'space', name: layerLabel(L), tags: 'layer underground', space: 'U:' + L });
    for (const z of zones) out.push({ kind: 'space', name: zoneName(z), tags: 'area zone', space: z.id });
    for (const [map, name] of Object.entries(PLACE_NAMES)) out.push({ kind: 'area', name, tags: 'underground area', maps: [map], map });
    return out;
}
function findPlaces(words) {
    if (Date.now() - placeIndexAt > 2000) { placeIndex = buildPlaceIndex(); placeIndexAt = Date.now(); }
    const q = words.join(' ');
    const hits = placeIndex.filter(e => { const hay = (e.name + ' ' + e.tags + ' ' + (e.map ? placeLabel(e.map) : '')).toLowerCase(); return words.every(w => hay.includes(w)); });
    const rank = e => { const n = e.name.toLowerCase(); return n === q ? 0 : n.startsWith(q) ? 1 : n.includes(q) ? 2 : 3; };
    const order = { space: 0, area: 1, obj: 2, npc: 3 };
    hits.sort((a, b) => rank(a) - rank(b) || order[a.kind] - order[b.kind] || (b.pts ? b.pts.length : 0) - (a.pts ? a.pts.length : 0) || a.name.localeCompare(b.name));
    return hits.slice(0, 40);
}
function renderPlaces(places, words) {
    if (!words.length) return;
    if (!places.length) {
        if (!propsLoadedAt && fb) { const m = document.createElement('div'); m.className = 'empty'; m.textContent = 'Loading places…'; listEl.appendChild(m); }
        return;
    }
    const mobs = places.filter(e => e.kind === 'npc'), rest = places.filter(e => e.kind !== 'npc');
    const mobFirst = mobs.length && (!rest.length || /mob|monster|npc|aggress|enemy|fight/.test(words.join(' ')) || mobs[0] === places[0]);
    for (const [title, list] of mobFirst ? [['Mobs & NPCs', mobs], ['Places', rest]] : [['Places', rest], ['Mobs & NPCs', mobs]]) {
        if (!list.length) continue;
        const h = document.createElement('div'); h.className = 'section'; h.textContent = title; listEl.appendChild(h);
        renderPlaceRows(list);
    }
}
function renderPlaceRows(places) {
    for (const e of places) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'row place';
        const kind = e.kind === 'npc' ? (e.agg ? 'aggressive' : e.fight ? 'mob' : 'npc') : e.kind === 'obj' ? (e.pts.length > 1 ? '×' + e.pts.length : '') : 'area';
        let where = e.kind === 'space' ? 'whole area' : e.kind === 'area' ? `${e.maps.length} map${e.maps.length > 1 ? 's' : ''}` : placeLabel(e.map);
        if (e.kind === 'npc' && e.mhp) where += ` · ${e.mhp} hp`;
        if (e.kind === 'npc') { const u = new Set(e.pts.map(p => p.x + '.' + p.y)).size; if (u > 1) where += ` · ${u} spots`; if (e.pts.length > u) where += ` · ${e.pts.length} in all`; }
        if (e.kind === 'obj') { const r = respawnNote(e); if (r) where += ' · ' + r; }
        b.innerHTML = `${e.kind === 'npc' && e.raw ? `<img class="mob-ic" alt="" src="${esc(IMG_BASE)}npcs/${encodeURIComponent(e.raw)}_stand1.png" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'pin'}))">` : '<span class="pin"></span>'}<span class="who"><span class="name">${esc(e.name)}</span>${kind ? `<span class="act${e.agg ? ' bad' : ''}">${esc(kind)}</span>` : ''}
            <span class="meta">${esc(where)}</span></span>${e.kind === 'obj' || e.kind === 'npc' ? '<span class="route-btn wiki-btn" role="link" title="Look it up on flatmmo.wiki">wiki</span>' : ''}<span class="route-btn" role="button" title="Directions to here">route</span>`;
        b.onclick = ev => {
            if (ev.target.classList.contains('wiki-btn')) { ev.stopPropagation(); window.open(wikiUrl(e.kind === 'obj' ? e.name : e.name), '_blank', 'noopener'); return; }
            if (ev.target.classList.contains('route-btn')) { ev.stopPropagation(); routeTo(e); return; }
            goToPlace(e);
        };
        listEl.appendChild(b);
    }
}
let highlight = null;   // { map, pts, until }: objects to make pulse after picking a search result
function goToPlace(e) {
    stopFollow(); highlight = null;
    if (e.kind === 'space') { viewRegion = e.space; fittedFor = null; return; }
    const map = e.map, sp = spaceOf(map);
    viewRegion = sp; fittedFor = sp + ':overview';
    if (e.kind === 'area') {   // fit the maps of that area that are in the same view
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const m of e.maps) { if (spaceOf(m) !== sp) continue; const o = toSpace(m, 0, 0); x0 = Math.min(x0, o.x); y0 = Math.min(y0, o.y); x1 = Math.max(x1, o.x + WORLD.mapW); y1 = Math.max(y1, o.y + WORLD.mapH); }
        fitRect(x0, y0, x1 - x0, y1 - y0, 0.85, true);
        return;
    }
    const c = e.pts.map(p => toSpace(map, p.x + .5, p.y + .5));
    cam.x = c.reduce((a, p) => a + p.x, 0) / c.length; cam.y = c.reduce((a, p) => a + p.y, 0) / c.length;
    const spread = Math.max(1, ...c.map(p => Math.max(Math.abs(p.x - cam.x), Math.abs(p.y - cam.y))));
    cam.zoom = Math.max(14, Math.min(48, Math.min(W, H) / (spread * 2 + 6)));
    highlight = { map, pts: e.pts, until: Date.now() + 9000 };
}
function drawHighlight() {
    if (!highlight) return;
    if (Date.now() > highlight.until) { highlight = null; return; }
    if (spaceOf(highlight.map) !== viewSpace) return;
    const k = (Date.now() % 1200) / 1200;
    for (const p of highlight.pts) {
        let w = 1, h = 1;
        const im = !p.npc && img(`${IMG_BASE}objects/${p.f}1_lower.png`);
        if (im && im.naturalWidth) { w = im.naturalWidth / PX_PER_TILE; h = im.naturalHeight / PX_PER_TILE; }
        const q = toSpace(highlight.map, p.x + w / 2, p.y + h / 2), [x, y] = toScreen(q.x, q.y);
        const r = Math.max(8, Math.max(w, h) * cam.zoom * .55);
        ctx.strokeStyle = ACCENT; ctx.lineWidth = 3;
        ctx.globalAlpha = 1 - k; ctx.beginPath(); ctx.arc(x, y, r + k * 18, 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha = 1; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
    }
}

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
    return placedMapsAll(space).filter(q => !layoutHidden.has(q.map));
}
function placedMapsAll(space) {
    if (isRegion(space)) {
        // a quest version of a map (m1013_970_bundle_reward) is drawn instead of the plain one at the same spot
        const twins = new Set([...surfaceNamed].map(s => PARENT_RE.exec(s)[1]));
        return mapsIn(space).filter(m => !twins.has(m)).map(m => ({ map: m, o: gridOffset(m) }));
    }
    if (isLayer(space)) return [...knownUnder].filter(m => 'U:' + layerOf(m) === space && parentMap(m)).map(m => ({ map: m, o: placeOffset(m) }));
    if (isZone(space)) { const z = zones.find(q => q.id === space); return z ? z.maps.map(m => ({ map: m, o: placeOffset(m) })) : []; }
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
// Moves are played back at a steady speed over the time between two updates, so a running player goes twice as fast as
// a walking one. Only a real jump (10+ tiles at once on the same map, e.g. a teleport) snaps.
const steady = t => t < 0 ? 0 : t > 1 ? 1 : t;
const JUMP_TILES = 10;
const toScreen = (x, y) => [(x - cam.x) * cam.zoom + W / 2, (y - cam.y) * cam.zoom + H / 2];
const inView = (x, y, w, h) => { const [a, b] = toScreen(x, y); return a < W && b < H && a + w * cam.zoom > 0 && b + h * cam.zoom > 0; };

function frame() {
    const now = performance.now();
    for (const p of players.values()) {
        const k = steady((now - p.start) / p.dur);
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
    hovers = [];
    const sprites = cam.zoom >= 6;   // characters, NPCs and objects only when zoomed in enough to see them
    if (sprites) drawObjects(scene, 'shadow'), drawObjects(scene, 'lower'), objectHovers(scene);
    if (trailMode !== 'off') {   // others first (faint), the followed player's trail on top
        for (const [k, p] of players) if (k !== selected && trailMode === 'all') drawTrail(p, false);
        if (sel) drawTrail(sel, true);
    }
    for (const p of players.values()) if (p.space === viewSpace && isOnline(p.data)) drawRoute(p);
    if (isRegion(viewSpace)) for (const p of players.values()) if (!isRegion(p.space) && parentMap(p.data.map) && regionNear(parentMap(p.data.map)) === viewSpace) drawInside(p, now);
    if (sprites) { drawMobSpots(scene); drawLive(scene, now); }   // drawLive leaves NPCs out when the mobs button is off
    for (const [key, p] of players) if (p.space === viewSpace && key !== selected) drawPlayer(p, false, now, sprites, key);
    if (sel && sel.space === viewSpace) drawPlayer(sel, true, now, sprites, selected);
    if (sprites) drawObjects(scene, 'upper');
    for (const step of [() => drawEdit(scene), drawDirections, () => drawRespawns(scene), () => drawDoors(scene), drawSightings, drawHighlight]) { ctx.save(); step(); ctx.restore(); }
    const tags = [];
    for (const [key, p] of players) if (p.space === viewSpace) { const t = playerTag(p, key === selected, sprites, key); if (t) tags.push(t); }
    if (sprites) tags.push(...nearbyTags(scene));
    drawTags(tags);
    updateTip();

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

// Crowd heatmap: crowd/<day>/<map>/<cx_cy> = player-minutes today in that 2x2-tile patch, counting everyone the scripts
// can see (not only script users). Brighter = busier; scaled to the busiest patch anywhere today.
let heatMax = 1;
function heatCells(mapKey) {
    const m = heatData && heatData[mapKey];
    if (!m) return [];
    return Object.entries(m).filter(([k, n]) => k !== '_t' && typeof n === 'number').map(([k, n]) => { const [cx, cy] = k.split('_').map(Number); return [cx, cy, n]; });
}
function drawHeatMap(map, ox, oy) {
    for (const [cx, cy, n] of heatCells(map.replace(/[.#$\[\]\/]/g, '_'))) {
        const f = Math.sqrt(n / heatMax);   // square root so quieter spots still show
        const [sx, sy] = toScreen(ox + cx * 2, oy + cy * 2);
        ctx.fillStyle = `rgba(255,${Math.round(150 - 110 * f)},40,${(0.18 + 0.55 * f).toFixed(3)})`;
        ctx.fillRect(sx, sy, cam.zoom * 2 + .5, cam.zoom * 2 + .5);
    }
}
function drawHeatWorld() {
    if (!heatData) return;
    for (const { map: m, o } of placedMaps(viewSpace)) {
        if (heatData[m.replace(/[.#$\[\]\/]/g, '_')] && inView(o.x, o.y, WORLD.mapW, WORLD.mapH)) drawHeatMap(m, o.x, o.y);
    }
}

function drawTrail(p, isSel) {
    if (p.trail.length < 2) return;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(isSel ? 1.5 : 1, Math.min(isSel ? 6 : 3.5, cam.zoom * (isSel ? 0.08 : 0.05)));
    const n = p.trail.length;
    for (let i = 1; i < n; i++) {
        const a = p.trail[i - 1], b = p.trail[i];
        if (!a || !b || a.s !== viewSpace || b.s !== viewSpace) continue;
        const [ax, ay] = toScreen(a.x + .5, a.y + .5), [bx, by] = toScreen(b.x + .5, b.y + .5);
        ctx.strokeStyle = isSel ? `rgba(232,163,61,${0.08 + (i / n) * 0.6})` : `rgba(111,183,232,${0.04 + (i / n) * 0.22})`;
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
    ctx.textAlign = 'left';   // other layers centre their text; name labels are laid out from the left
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

function drawPlayer(p, isSel, now, sprites, key) {
    const on = isOnline(p.data);
    const look = lookByName.get(keyFor(p.data.name));
    if (sprites && look) hoverBox(p.disp.x - 0.05, p.disp.y - 0.95, 1.1, 1.95, { kind: 'player', key });
    else { const r = Math.max(5, Math.min(18, cam.zoom * 0.26)) + 4, [cx, cy] = toScreen(p.disp.x + .5, p.disp.y + .5); hovers.push({ x0: cx - r, y0: cy - r, x1: cx + r, y1: cy + r, t: { kind: 'player', key } }); }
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
        drawLook(look, p.disp.x, p.disp.y, !!p.data.fl, p.data.name, !on);   // offline players stand still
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
// Animated: the look says "pose.frames.speed:…" (older scripts send just "pose", which plays the game's default stand).
// All parts show the same frame; a part whose frame hasn't loaded yet shows frame 1 instead, so nothing flickers.
function drawLook(look, tx, ty, flip, who, still) {
    const i = look.indexOf(':'); if (i < 0) return;
    const [pose, fr, sp] = look.slice(0, i).split(/[./]/), z = cam.zoom / PX_PER_TILE;
    const def = ANIM_DEFAULTS[pose] || [1, 50];
    const n = still ? 1 : animFrame(fr ? +fr : def[0], sp ? +sp : def[1], who || look);
    const [sx, sy] = toScreen(tx - 0.5, ty - 1);
    for (const part of look.slice(i + 1).split(',')) {
        if (!part) continue;
        const first = `${IMG_BASE}animations/${pose}/${part}1.png`;
        let im = (n > 1 && img(`${IMG_BASE}animations/${pose}/${part}${n}.png`)) || img(first);
        // some actions have no picture for every item of gear (or a folder name we don't know): show it standing
        // instead of leaving the character invisible
        if (!im && (imgBad(first) || pose === '')) im = img(`${IMG_BASE}animations/stand/${part}${standFrame(who || look, still)}.png`) || img(`${IMG_BASE}animations/stand/${part}1.png`);
        if (im) blit(im, sx, sy, im.naturalWidth * z, im.naturalHeight * z, flip);
    }
}
// The game moves to the next frame once its counter passes "speed" screen refreshes (about 60 a second), and never
// faster than its 100 ms animation tick. Each character starts at its own point so a crowd doesn't move in lockstep.
const ANIM_DEFAULTS = { stand: [2, 50] };
function animFrame(frames, speed, who) {
    frames = Math.max(1, Math.min(99, frames | 0));
    if (frames < 2) return 1;
    const period = Math.max(100, Math.ceil(((Math.max(0, speed) + 1) * 1000 / 60) / 100) * 100);
    let h = 0; for (const c of String(who)) h = (h * 31 + c.charCodeAt(0)) | 0;
    return Math.floor((performance.now() + (h & 0xffff)) / period) % frames + 1;
}
const fresh = live => live && Date.now() - live.t < 15000;
function drawObjects(scene, layer) {
    const z = cam.zoom / PX_PER_TILE, want = layer[0];
    for (const { map, o } of scene) {
        const objs = objsFor(map); if (!objs) continue;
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
        if (showMobs) for (const n of live.npcs) out.push({ kind: 'npc', e: n, map });
        for (const q of live.others) if (!sharing.has(String(q.name).toLowerCase()) && !hiddenNames.has(keyFor(q.name).toLowerCase())) out.push({ kind: 'player', e: q, map });
    }
    for (const it of out) {
        const st = ents.get(it.e.k); if (!st) continue;
        const k = steady((now - st.start) / (st.dur || 1000));
        st.disp.x = st.from.x + (st.to.x - st.from.x) * k; st.disp.y = st.from.y + (st.to.y - st.from.y) * k;
        it.st = st;
    }
    return out.filter(it => it.st).sort((a, b) => a.st.disp.y - b.st.disp.y);
}
function drawMobSpots(scene) {   // remembered mobs, faded, on maps nobody with the script is on right now
    if (!showMobs) return;
    const z = cam.zoom / PX_PER_TILE;
    for (const { map } of scene) {
        const live = liveByMap.get(map), liveNow = fresh(live) ? live.npcs : [];
        for (const m of mobsFor(map)) {
            const im = img(`${IMG_BASE}npcs/${m.name}_stand1.png`);
            const many = new Map(); for (const p of m.pts) many.set(p.x + '.' + p.y, (many.get(p.x + '.' + p.y) || 0) + 1);
            const drawn = new Set();
            for (const p of m.pts) {
                const key = p.x + '.' + p.y; if (drawn.has(key)) continue; drawn.add(key);   // several spawning at one spot: drawn once, "×N"
                // a live one of the same kind close by is the real thing: skip the remembered spot under it
                if (liveNow.some(n => n.name === m.name && Math.abs(n.x - p.x) <= 3 && Math.abs(n.y - p.y) <= 3)) continue;
                const w = im ? Math.max(1, Math.round(im.naturalWidth / PX_PER_TILE)) : 1, h = im ? Math.max(1, Math.round(im.naturalHeight / PX_PER_TILE)) : 1;
                const pos = toSpace(map, p.x, p.y);
                hoverBox(pos.x, pos.y - (h - 1), w, h, { kind: 'npc', map, e: { name: m.name, label: m.label, hp: m.mhp, mhp: m.mhp, flags: m.flags.replace('f', ''), x: p.x, y: p.y, remembered: true } });
                if (im) {
                    const [sx, sy] = toScreen(pos.x, pos.y - (h - 1));
                    ctx.globalAlpha = 0.5; blit(im, sx, sy, im.naturalWidth * z, im.naturalHeight * z, false); ctx.globalAlpha = 1;
                    if (many.get(key) > 1 && cam.zoom >= 8) {
                        const t = '×' + many.get(key); ctx.font = SUB_FONT; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
                        const tw = ctx.measureText(t).width + 8; ctx.fillStyle = 'rgba(14,16,19,.8)'; roundRect(sx + im.naturalWidth * z - tw / 2, sy - 4, tw, 15, 5); ctx.fill();
                        ctx.fillStyle = ACCENT; ctx.fillText(t, sx + im.naturalWidth * z - tw / 2 + 4, sy - 2);
                    }
                } else {
                    const [x, y] = toScreen(pos.x + .5, pos.y + .5);
                    ctx.globalAlpha = 0.6; ctx.fillStyle = m.flags.includes('a') ? '#e0605a' : '#c9a0ff'; ctx.beginPath(); ctx.arc(x, y, Math.max(3, cam.zoom * .15), 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
                }
            }
        }
    }
}
function drawLive(scene) {
    const z = cam.zoom / PX_PER_TILE;
    for (const { kind, e, st, map } of liveEnts(scene)) {
        hoverBox(kind === 'npc' ? st.disp.x : st.disp.x - 0.05, kind === 'npc' ? st.disp.y - (e.h - 1) : st.disp.y - 0.95,
            kind === 'npc' ? e.w : 1.1, kind === 'npc' ? e.h : 1.95, { kind: kind === 'npc' ? 'npc' : 'nearby', e, map });
        if (kind === 'npc') {
            const n = animFrame(e.frames, e.speed, e.k);
            const im = img(`${IMG_BASE}npcs/${e.name}_${e.anim}${n}.png`) || img(`${IMG_BASE}npcs/${e.name}_${e.anim}1.png`) || img(`${IMG_BASE}npcs/${e.name}_stand1.png`);
            if (!im) continue;
            const [sx, sy] = toScreen(st.disp.x, st.disp.y - (e.h - 1));
            ctx.globalAlpha = 0.18; ctx.fillStyle = '#000';
            const [cx, cy] = toScreen(st.disp.x + e.w / 2, st.disp.y + 0.9);
            ctx.beginPath(); ctx.ellipse(cx, cy, cam.zoom * 0.38 * e.w, cam.zoom * 0.2, 0, 0, Math.PI * 2); ctx.fill();
            ctx.globalAlpha = 1;
            blit(im, sx, sy, im.naturalWidth * z, im.naturalHeight * z, e.left);
        } else if (e.look) {
            drawLook(e.look, st.disp.x, st.disp.y, e.left, e.k);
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
    if (cardOpen) closeCard();
    if (editMode) return editTap(x, y);
    const hit = tagAt(x, y);
    if (!hit) {
        closeCrowd();
        const door = doorAt(x, y); if (door) return openDoorCard(door, x, y);
        const h = hoverAt(x, y); if (!h) return closeCard();
        if (h.t.kind === 'npc' || h.t.kind === 'obj') return openCard(h.t, x, y);   // monsters, NPCs, resources: wiki + route
        if (touchTap) showTip(h.t, x, y, 4000);          // phones: a tap shows the card for a few seconds
        if (h.t.kind === 'player') select(h.t.key);      // clicking someone follows them
        return;
    }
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
function drawInside(p, now) {   // someone inside a building: hollow marker on its door (if known), else the middle of the map outside
    const d = doorInto(p.data.map);
    const o = d ? gridOffset(d.a) : gridOffset(parentMap(p.data.map));
    const [x, y] = d ? toScreen(o.x + d.fx + .5, o.y + d.fy + .5) : toScreen(o.x + WORLD.mapW / 2, o.y + WORLD.mapH / 2);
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


// ---------- Doors ----------
// world/links/<from map>/<to map>/<browser> = "fx|fy|tx|ty|uses;…": spots where a player walked from one map into another.
// Each browser only reports a door after using it twice while walking (teleports, deaths and /stuck are left out by
// the script). Here a door counts once two different players agree on it (same tiles, give or take one), or one player
// has used it at least twice. Moving whole blocks of the map (joins) always needs two players.
const EDGE_VOTERS = 2, DOOR_VOTERS = 2, DOOR_SOLO_USES = 1;   // a door shows once one player used it twice (that's when scripts share it)
function edgeDir(l) {   // walked off one map's edge straight onto the next one: which way (in grid steps)
    const sameArea = !isGrid(l.a) && !isGrid(l.b) && !ROOM_RE.test(suffixOf(l.a)) && !ROOM_RE.test(suffixOf(l.b)) && suffixOf(l.a).replace(/\d+$/, '') === suffixOf(l.b).replace(/\d+$/, '');
    if (!(isGrid(l.a) && isGrid(l.b)) && !sameArea) return null;
    return edgeRaw(l);
}
function edgeRaw(l) {   // the tiles alone say "walked off one edge onto the opposite edge of the next map"
    const W1 = WORLD.mapW - 1, H1 = WORLD.mapH - 1, N = WORLD.yUp ? 1 : -1;
    if (l.fx >= W1 - 1 && l.tx <= 1 && Math.abs(l.fy - l.ty) <= 1) return [1, 0];
    if (l.fx <= 1 && l.tx >= W1 - 1 && Math.abs(l.fy - l.ty) <= 1) return [-1, 0];
    if (l.fy <= 1 && l.ty >= H1 - 1 && Math.abs(l.fx - l.tx) <= 1) return [0, N];
    if (l.fy >= H1 - 1 && l.ty <= 1 && Math.abs(l.fx - l.tx) <= 1) return [0, -N];
    return null;
}
function computeSurfaceNamed() {
    const next = new Set((C.surfaceMaps || []).filter(m => PARENT_RE.test(m)));
    for (const [m, on] of layoutSurface) if (on === true) next.add(m);
    const raw = m => { const r = /^m(\d+)_(\d+)/.exec(m); return r && [+r[1], +r[2]]; };
    for (let grew = true; grew;) {   // repeat, so a second named map further along joins on too
        grew = false;
        for (const l of doorLinks) {
            if (l.admin) continue;
            for (const [from, to] of [[l.a, l.b], [l.b, l.a]]) {
                if (next.has(to) || !(GRID_RE.test(from) || next.has(from)) || !PARENT_RE.test(to)) continue;
                if (layoutSurface.has(to) || layerOf(to)) continue;   // an admin decided where it goes
                const e = from === l.a ? edgeRaw(l) : edgeRaw({ fx: l.tx, fy: l.ty, tx: l.fx, ty: l.fy });
                const p = raw(from), q = raw(to);
                if (!e || !p || !q || Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1])) > 1) continue;
                next.add(to); grew = true;
            }
        }
    }
    const changed = next.size !== surfaceNamed.size || [...next].some(m => !surfaceNamed.has(m));
    if (!changed) return false;
    surfaceNamed.clear(); for (const m of next) surfaceNamed.add(m);
    for (const m of [...gridMaps]) if (!GRID_RE.test(m) && !surfaceNamed.has(m)) gridMaps.delete(m);
    learnedCache.clear();
    queueMicrotask(() => { for (const p of players.values()) { p.space = spaceOf(p.data.map); const q = toSpace(p.data.map, p.data.x, p.data.y); p.from = { ...q }; p.to = { ...q }; p.disp = { ...q }; p.trail = []; } });
    return true;
}
function computeLadderDepth() {
    const raw = m => (/^m\d+_\d+/.exec(m) || [''])[0];
    const xy = m => { const r = /^m(\d+)_(\d+)/.exec(m); return r ? [+r[1], +r[2]] : null; };
    const isUnder = m => { if (UNDER[m] != null || surfaceNamed.has(m)) return UNDER[m] != null; const p = PARENT_RE.exec(m); if (!p) return false;
        return /^hell\d*$/.test(p[2]) || (!ROOM_RE.test(p[2]) && UNDER_RE.test(p[2])); };
    const guess = m => { const s = suffixOf(m), h = /^hell(\d*)$/.exec(s); return h ? +(h[1] || 1) : 1; };
    const fixed = m => UNDER[m] != null || /^hell\d*$/.test(suffixOf(m));
    const maps = new Set();
    for (const l of doorLinks) for (const m of [l.a, l.b]) if (isUnder(m)) maps.add(m);
    for (const m of knownUnder) if (isUnder(m)) maps.add(m);
    for (const m of learnedNames) if (isUnder(m)) maps.add(m);   // every learned map, so a tunnel with gaps in its walks still joins up
    // maps with the same name next to each other are one area, on one layer
    const parent = new Map([...maps].map(m => [m, m]));
    const find = m => { while (parent.get(m) !== m) m = parent.get(m); return m; };
    const list = [...maps];
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const p = xy(list[i]), q = xy(list[j]);
        if (suffixOf(list[i]) === suffixOf(list[j]) && Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1])) <= 1) parent.set(find(list[j]), find(list[i]));
    }
    const depth = new Map();   // group -> number
    const reached = new Set();   // groups reached from the surface through ladders and tunnels
    for (const m of maps) if (fixed(m)) depth.set(find(m), parseInt(UNDER[m] != null ? UNDER[m] : guess(m)) || 1);
    // ladders: walked between two different maps at the same spot, not across an edge
    const ladders = doorLinks.filter(l => !l.edge && !edgeRaw(l) && raw(l.a) === raw(l.b) && l.a !== l.b);
    const walks = doorLinks.filter(l => l.a !== l.b && raw(l.a) !== raw(l.b));   // tunnels and doors to somewhere else: same depth (from the surface: layer 1)
    const d0 = m => isGrid(m) ? 0 : (maps.has(m) ? depth.get(find(m)) : undefined);
    // count down from the surface: each step through a ladder is one layer deeper (the shortest way in decides)
    for (let pass = 0; pass < 12; pass++) {
        const found = [];
        for (const l of ladders) for (const [x, y] of [[l.a, l.b], [l.b, l.a]]) {
            if (!maps.has(y) || depth.has(find(y))) continue;
            const dx = d0(x); if (dx !== undefined) found.push([find(y), dx + 1]);
        }
        for (const l of walks) for (const [x, y] of [[l.a, l.b], [l.b, l.a]]) {
            if (!maps.has(y) || depth.has(find(y))) continue;
            const dx = d0(x); if (dx !== undefined) found.push([find(y), Math.max(1, dx)]);
        }
        if (!found.length) break;
        for (const [g, d] of found) if (!depth.has(g) || depth.get(g) > d) { depth.set(g, d); reached.add(g); }
    }
    // two areas joined by a ladder with no way to tell which is on top: "name_2" goes under "name"
    for (const l of ladders) {
        if (!maps.has(l.a) || !maps.has(l.b)) continue;
        const ga = find(l.a), gb = find(l.b);
        if (depth.has(ga) || depth.has(gb) || ga === gb) continue;
        const na = +(/_(\d+)$/.exec(suffixOf(l.a)) || [, 1])[1], nb = +(/_(\d+)$/.exec(suffixOf(l.b)) || [, 1])[1];
        if (na !== nb) { depth.set(na < nb ? ga : gb, 1); depth.set(na < nb ? gb : ga, 2); }
    }
    const next = new Map();
    for (const m of maps) {
        if (fixed(m)) continue;
        const d = depth.get(find(m)); if (d === undefined) continue;
        const L = String(d) + (/sewer/.test(suffixOf(m)) ? ' sewers' : '');
        const byName = /sewer/.test(suffixOf(m)) ? '1 sewers' : '1';
        if (L !== byName) next.set(m, L);
    }
    ladderDepth.clear(); for (const [m, L] of next) ladderDepth.set(m, L);
    // ---- one shift per underground area ----
    layerShift.clear();
    const shiftOf = m => { const g = gridXY(m, false, true), r = rawXY(m), mv = layoutMoves.get(m) || [0, 0]; return g && r ? [g[0] - r[0] - mv[0], g[1] - r[1] - mv[1]] : null; };
    const byGroup = new Map();
    for (const m of maps) { const g = find(m); if (!byGroup.has(g)) byGroup.set(g, []); byGroup.get(g).push(m); }
    for (const list of byGroup.values()) {
        if (list.length < 2) continue;
        const votes = new Map();
        for (const m of list) { const s = shiftOf(m); if (s) votes.set(s.join(','), (votes.get(s.join(',')) || 0) + 1); }
        const best = [...votes].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0];
        if (!best || votes.size < 2) continue;   // all agree already
        const s = best[0].split(',').map(Number);
        for (const m of list) layerShift.set(m, s);
    }
    // ---- clashes: two areas covering the same spot on one layer ----
    offLayer.clear();
    const fromBuilding = new Set();   // reached only by a ladder from inside a building: part of that building
    for (const l of ladders) for (const [x, y] of [[l.a, l.b], [l.b, l.a]])
        if (maps.has(y) && !maps.has(x) && !isGrid(x)) fromBuilding.add(find(y));
    const size = new Map(); for (const m of maps) size.set(find(m), (size.get(find(m)) || 0) + 1);
    const strength = g => [...maps].some(m => find(m) === g && fixed(m)) ? 1e9
        : (reached.has(g) ? 1e6 : 0) - (fromBuilding.has(g) && !reached.has(g) ? 1e5 : 0) + (size.get(g) || 0) * 10;
    const onLayer = new Map();   // layer -> [{ m, g, o, w, h }]
    for (const m of maps) {
        const L = layerOf(m); if (!L || !parentMap(m)) continue;
        const o = placeOffset(m); if (!o) continue;
        const mi = getMapImage(m), w = mi.ok ? mi.w : WORLD.mapW, h = mi.ok ? mi.h : WORLD.mapH;
        if (!onLayer.has(L)) onLayer.set(L, []);
        onLayer.get(L).push({ m, g: find(m), o, w, h });
    }
    const out = new Set();   // groups taken off their layer
    for (const list of onLayer.values()) {
        const clashes = [];
        for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
            const p = list[i], q = list[j]; if (p.g === q.g) continue;
            const ox = Math.min(p.o.x + p.w, q.o.x + q.w) - Math.max(p.o.x, q.o.x), oy = Math.min(p.o.y + p.h, q.o.y + q.h) - Math.max(p.o.y, q.o.y);
            if (ox > 0 && oy > 0 && ox * oy > 0.25 * Math.min(p.w * p.h, q.w * q.h)) clashes.push([p.g, q.g]);
        }
        // strongest claims first, so a big area is never pushed off by a little one
        clashes.sort((x, y) => Math.max(strength(y[0]), strength(y[1])) - Math.max(strength(x[0]), strength(x[1])));
        for (const [x, y] of clashes) {
            if (out.has(x) || out.has(y)) continue;
            const sx = strength(x), sy = strength(y);
            const lose = sx === sy ? (x < y ? y : x) : (sx < sy ? x : y);
            if (strength(lose) >= 1e9) continue;   // both fixed by hand: leave it
            out.add(lose);
        }
    }
    for (const m of maps) if (out.has(find(m))) offLayer.add(m);
    const sig = JSON.stringify([[...next].sort(), [...offLayer].sort()]);
    if (sig === computeLadderDepth.sig) return false;
    computeLadderDepth.sig = sig;
    // maps that left a layer become places; ones that came back leave the places list
    for (const m of [...zoneMapsAll]) if (!isZoneMap(m)) zoneMapsAll.delete(m);
    for (const m of offLayer) if (isZoneMap(m)) zoneMapsAll.add(m);
    rebuildZones();
    queueMicrotask(() => { for (const p of players.values()) { p.space = spaceOf(p.data.map); const q = toSpace(p.data.map, p.data.x, p.data.y); p.from = { ...q }; p.to = { ...q }; p.disp = { ...q }; p.trail = []; } });
    return true;
}
function parseLinks(val) {
    const out = [];
    let budget = 5000;
    for (const [a, bs] of Object.entries(val || {})) for (const [b, votes] of Object.entries(bs || {})) {
        if (a === b || --budget < 0) continue;
        const cl = [];
        for (const [uid, str] of Object.entries(votes || {})) for (const part of String(str).split(';').slice(0, 4)) {
            const v = part.split('|').map(Number);
            if (v.length !== 5 || v.some(q => !Number.isFinite(q))) continue;
            const [fx, fy, tx, ty, uses] = v;
            let c = cl.find(q => Math.abs(q.fx - fx) <= 1 && Math.abs(q.fy - fy) <= 1 && Math.abs(q.tx - tx) <= 1 && Math.abs(q.ty - ty) <= 1);
            if (!c) cl.push(c = { a, b, fx, fy, tx, ty, uids: new Set(), n: 0 });
            if (uses > c.n) Object.assign(c, { fx, fy, tx, ty, n: uses });   // the most-used report decides the exact tiles
            c.uids.add(uid);
        }
        for (const c of cl) {
            c.voters = c.uids.size; delete c.uids;
            if (c.voters >= DOOR_VOTERS || c.n >= DOOR_SOLO_USES) { c.edge = edgeDir(c); out.push(c); }
        }
    }
    return out;
}
// Teleports (worship, scrolls, books, /stuck) and deaths look like a door to the script. But a real door takes you from
// one spot to one spot, while a teleport lands you on the same tile wherever you were standing. So a tile that walks
// arrive on from 2+ starting spots more than 3 tiles apart (on any maps) is a landing spot, and "doors" into it are
// ignored. Walks off a map edge and doors added by hand don't count.
let landingSpots = [];   // [{ b, x, y }]
function findLandings(val) {
    const byArrival = new Map();   // "map|x|y" -> [[from map, fx, fy]]
    for (const [a, bs] of Object.entries(val || {})) for (const [b, voters] of Object.entries(bs || {})) for (const v of Object.values(voters || {})) {
        for (const r of String(v).split(';')) {
            const [fx, fy, tx, ty] = r.split('|').map(Number);
            if (![fx, fy, tx, ty].every(Number.isFinite) || edgeRaw({ fx, fy, tx, ty })) continue;
            // rooms and buildings exiting onto their own map (four Atlas rooms -> one spot) are real, not teleports
            const ra = /^m\d+_\d+/.exec(a), rb = /^m\d+_\d+/.exec(b); if (ra && rb && ra[0] === rb[0]) continue;
            const k = b + '|' + tx + '|' + ty;
            if (!byArrival.has(k)) byArrival.set(k, []);
            byArrival.get(k).push([a, fx, fy]);
        }
    }
    const out = [];
    for (const [k, list] of byArrival) {
        // also count arrivals on the tiles next to it (you can land a tile off)
        const [b, x, y] = k.split('|'), all = [];
        for (const [k2, l2] of byArrival) { const [b2, x2, y2] = k2.split('|'); if (b2 === b && Math.abs(x2 - x) <= 1 && Math.abs(y2 - y) <= 1) all.push(...l2); }
        // several maps landing here = teleport landing. From one map: 3+ starting spots far apart, or 2 if that map is
        // at least 2 maps away (no door reaches that far)
        const maps = new Set(all.map(p => p[0]));
        let spread = maps.size >= 2;
        if (!spread) {
            const spots = [];
            for (const p of all) if (!spots.some(q => Math.max(Math.abs(p[1] - q[1]), Math.abs(p[2] - q[2])) <= 3)) spots.push(p);
            const r1 = /^m(\d+)_(\d+)/.exec(all[0][0]), r2 = /^m(\d+)_(\d+)/.exec(b);
            const far = r1 && r2 && Math.max(Math.abs(r1[1] - r2[1]), Math.abs(r1[2] - r2[2])) >= 2;
            spread = spots.length >= 3 || (spots.length >= 2 && far);
        }
        if (spread) out.push({ b, x: +x, y: +y });
    }
    return out;
}
// a door between maps 2+ apart (not a building and its own map, not a map edge) is only believed once it's been used
// twice (or by 2 players): real far doors (tunnels, boats) get used again, one-off teleports don't
const farOnce = l => {
    if (l.admin || l.edge || edgeRaw(l)) return false;
    const a = /^m(\d+)_(\d+)/.exec(l.a), b = /^m(\d+)_(\d+)/.exec(l.b);
    if (!a || !b || Math.max(Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2])) < 2) return false;
    return (l.n || 0) < 2 && (l.voters || 0) < 2;
};
const sameSpotMaps = (p, q) => { const a = /^m\d+_\d+/.exec(p), b = /^m\d+_\d+/.exec(q); return !!a && !!b && a[0] === b[0]; };
const atLanding = l => !l.admin && !l.edge && !edgeRaw(l) && !sameSpotMaps(l.a, l.b) && landingSpots.some(s => s.b === l.b && Math.abs(s.x - l.tx) <= 1 && Math.abs(s.y - l.ty) <= 1);
function setLinks(val) {
    lastLinksVal = val;
    doorLinks = parseLinks(val);
    landingSpots = findLandings(val);
    doorLinks = doorLinks.filter(l => !atLanding(l) && !farOnce(l));
    for (const [a, bs] of Object.entries(layoutDoors || {})) for (const [b, str] of Object.entries(bs || {})) {   // doors added by hand
        const [fx, fy, tx, ty, w, h] = String(str).split('|').map(Number);
        if ([fx, fy, tx, ty].every(Number.isFinite)) { doorLinks = doorLinks.filter(l => !(l.a === a && l.b === b)); const l = { a, b, fx, fy, tx, ty, w: w || 1, h: h || 1, voters: 99, n: 99, admin: true }; l.edge = null; doorLinks.push(l); }
    }
    if (computeSurfaceNamed()) { for (const l of doorLinks) l.edge = l.admin ? null : edgeDir(l); }
    computeLadderDepth();
    // keep the places list in step with where maps belong now (an admin may have moved one)
    for (const m of learnedNames) { const z = isZoneMap(m); if (z && !zoneMapsAll.has(m)) zoneMapsAll.add(m); else if (!z && zoneMapsAll.has(m)) zoneMapsAll.delete(m); }
    if (zoneMapsAll.size) rebuildZones();
    for (const p of players.values()) p.space = spaceOf(p.data.map);
    for (const l of doorLinks) for (const m of [l.a, l.b]) if (GRID_RE.test(m) && !gridMaps.has(m)) learnMap(m);
    addGridMaps([...surfaceNamed]);
    const moved = computeLearned(), fixed = computeCorrections();
    if (moved || fixed) rebuildRegions();
}
// Fixing single misplaced maps. Each chain of walked edge crossings (confirmed by 2+ players) gives the true layout of
// its maps relative to each other. If most of the chain's maps already sit where the chain says (relative to each
// other), the few that don't are moved to match: they were placed wrong (odd map numbers, a bad config shift…).
// Needs a clear majority, and an empty spot to move into.
function computeCorrections() {
    const links = doorLinks.filter(l => l.edge && l.voters >= EDGE_VOTERS);
    const family = m => isGrid(m) ? 'grid' : 's:' + suffixOf(m).replace(/\d+$/, '');
    const pos = m => gridXY(m, false, true);
    const adj = new Map();
    const add = (u, v, d) => { if (!adj.has(u)) adj.set(u, []); adj.get(u).push([v, d]); };
    for (const l of links) { add(l.a, l.b, l.edge); add(l.b, l.a, [-l.edge[0], -l.edge[1]]); }
    const next = new Map(), seen = new Set();
    for (const start of adj.keys()) {
        if (seen.has(start)) continue;
        const rel = new Map([[start, [0, 0]]]), queue = [start]; seen.add(start);
        while (queue.length) {
            const u = queue.shift(), [ux, uy] = rel.get(u);
            for (const [v, [dx, dy]] of adj.get(u) || []) {
                if (rel.has(v)) continue;   // a second path that disagrees is ignored (bad data)
                rel.set(v, [ux + dx, uy + dy]); seen.add(v); queue.push(v);
            }
        }
        if (rel.size < 3) continue;
        const votes = new Map();
        for (const [m, [rx, ry]] of rel) { const p = pos(m); if (!p) continue; const k = (p[0] - rx) + ',' + (p[1] - ry); votes.set(k, (votes.get(k) || 0) + 1); }
        const ranked = [...votes].sort((p, q) => q[1] - p[1]);
        if (!ranked.length || ranked[0][1] < 2 || (ranked[1] && ranked[1][1] === ranked[0][1])) continue;   // no clear majority
        const [tx, ty] = ranked[0][0].split(',').map(Number);
        for (const [m, [rx, ry]] of rel) { const p = pos(m); if (p && !layoutMoves.has(m) && (p[0] !== rx + tx || p[1] !== ry + ty)) next.set(m, [rx + tx - p[0], ry + ty - p[1]]); }   // hand-placed maps stay put
    }
    // only move into empty spots (a map already sitting there, and not moving itself, wins)
    const all = [...gridMaps, ...knownUnder, ...zones.flatMap(z => z.maps)];
    const taken = new Set(all.filter(m => !next.has(m)).map(m => { const p = pos(m); return p && family(m) + '|' + p[0] + ',' + p[1]; }).filter(Boolean));
    for (const [m, [dx, dy]] of [...next]) { const p = pos(m), k = family(m) + '|' + (p[0] + dx) + ',' + (p[1] + dy); if (taken.has(k)) next.delete(m); else taken.add(k); }
    const sig = [...next].map(([m, d]) => m + ':' + d).sort().join(' ');
    if (sig === correctionSig) return false;
    correctionSig = sig; corrections = next; learnedCache.clear();
    if (next.size) console.info('[live map] maps moved to where players walked:', Object.fromEntries(next));
    queueMicrotask(() => { for (const p of players.values()) { const q = toSpace(p.data.map, p.data.x, p.data.y); p.from = { ...q }; p.to = { ...q }; p.disp = { ...q }; p.trail = []; } });
    return true;
}
// Surface blocks (maps close together) start where their numbers put them (plus config shifts). Starting from the
// mainland, a block that someone walked into from an already-placed block is moved to sit right next to it.
function computeLearned() {
    const list = [...gridMaps];
    const base = new Map(list.map(m => [m, gridXY(m, true)]));
    const parent = new Map(list.map(m => [m, m]));
    const find = m => { while (parent.get(m) !== m) m = parent.get(m); return m; };
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const a = base.get(list[i]), b = base.get(list[j]);
        if (Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) <= JOIN) parent.set(find(list[j]), find(list[i]));
    }
    const edges = doorLinks.filter(l => l.edge && l.voters >= EDGE_VOTERS && base.has(l.a) && base.has(l.b) && find(l.a) !== find(l.b));
    const shift = new Map();
    if (edges.length) {
        const sizes = new Map(); for (const m of list) sizes.set(find(m), (sizes.get(find(m)) || 0) + 1);
        const anchor = base.has('m1000_1000') ? find('m1000_1000') : [...sizes].sort((p, q) => q[1] - p[1])[0][0];
        const members = new Map(); for (const m of list) { const r = find(m); if (!members.has(r)) members.set(r, []); members.get(r).push(m); }
        const taken = new Set();   // grid spots already used by placed blocks
        const place = (grp, s) => { shift.set(grp, s); for (const m of members.get(grp)) { const p = base.get(m); taken.add((p[0] + s[0]) + ',' + (p[1] + s[1])); } };
        const fits = (grp, s) => members.get(grp).every(m => { const p = base.get(m); return !taken.has((p[0] + s[0]) + ',' + (p[1] + s[1])); });
        place(anchor, [0, 0]);
        // also keep clear of blocks nobody walked to yet (they stay where they are)
        for (const [grp] of members) if (grp !== anchor && !edges.some(l => find(l.a) === grp || find(l.b) === grp)) place(grp, [0, 0]);
        const refused = new Set();
        for (let more = true; more;) {
            more = false;
            for (const l of edges) {
                const ga = find(l.a), gb = find(l.b), [ax, ay] = base.get(l.a), [bx, by] = base.get(l.b), [dx, dy] = l.edge;
                let grp = null, s = null;
                if (shift.has(ga) && !shift.has(gb)) { const q = shift.get(ga); grp = gb; s = [ax + q[0] + dx - bx, ay + q[1] + dy - by]; }
                else if (shift.has(gb) && !shift.has(ga)) { const q = shift.get(gb); grp = ga; s = [bx + q[0] - dx - ax, by + q[1] - dy - ay]; }
                if (!grp || refused.has(grp + s)) continue;
                if (fits(grp, s)) { place(grp, s); more = true; } else refused.add(grp + s);   // would land on top of other maps: wrong report, ignore
            }
        }
    }
    const next = new Map();
    for (const m of list) { const s = shift.get(find(m)); next.set(base.get(m).join(','), s && (s[0] || s[1]) ? s : null); }
    const sig = [...next].filter(e => e[1]).map(e => e[0] + ':' + e[1]).sort().join(' ');
    if (sig === learnedSig) return false;
    learnedSig = sig; learnedBase = sig ? next : new Map(); learnedCache.clear();
    queueMicrotask(() => {   // move dots to the new spots (old trails were drawn in the old layout)
        for (const p of players.values()) { const q = toSpace(p.data.map, p.data.x, p.data.y); p.from = { ...q }; p.to = { ...q }; p.disp = { ...q }; p.trail = []; }
    });
    return true;
}
const doorInto = map => doorLinks.find(l => l.b === map && !l.edge && gridOffset(l.a));
function destName(map) {
    if (layoutNames.has(map)) return layoutNames.get(map);
    if (PLACE_NAMES[map]) return PLACE_NAMES[map];
    const suffix = suffixOf(map);
    if (suffix && ROOM_RE.test(suffix)) { const w = whereInside(map); return w[0].toUpperCase() + w.slice(1); }
    const L = layerOf(map); if (L) return areaByMap.get(map) || layerLabel(L);
    if (isZoneMap(map)) { const z = zones.find(q => q.maps.includes(map)); if (z) return zoneName(z); }
    return areaByMap.get(map) || placeName({ map });
}
// Which way a door goes, for its icon and label: down a ladder / hole, up, into a building, back out, or across.
function doorKind(a, b) {
    const la = parseInt(layerOf(a), 10) || 0, lb = parseInt(layerOf(b), 10) || 0;
    if (lb > la) return 'down';
    if (lb < la) return 'up';
    if (ROOM_RE.test(suffixOf(b))) return 'in';
    if (ROOM_RE.test(suffixOf(a))) return 'out';
    return 'door';
}
const DOOR_ARROW = { down: '↓', up: '↑', in: '→', out: '←', door: '→' };
// "Inside" says little: if an object sits right where the door starts (a well, a hut, a hole…), name the door after it
function doorName(l) {
    const name = destName(l.b);
    if (!/^inside$/i.test(name)) return name;
    let best = null, bd = 2.6;
    for (const ob of objsFor(l.a) || []) {
        if (SKIP_OBJ.test(ob.f)) continue;
        const im = img(`${IMG_BASE}objects/${ob.f}1_lower.png`);
        const w = im ? im.naturalWidth / PX_PER_TILE : 1, h = im ? im.naturalHeight / PX_PER_TILE : 1;
        const dx = Math.max(ob.x - l.fx, 0, l.fx - (ob.x + w - 1)), dy = Math.max(ob.y - l.fy, 0, l.fy - (ob.y + h - 1)), d = Math.hypot(dx, dy);
        if (d < bd) { bd = d; best = ob.f; }
    }
    return best ? `${titleCase(prettyObj(best))} (inside)` : name;
}
// Ladders, holes and stairs in the saved map objects that nobody has walked through yet: best guess at where they go
// (the layer under this map, or the one above if we're underground). Shown dashed and labelled as a guess.
const ENTRANCE_RE = /ladder|hole|stair|entrance|enterance|trapdoor|manhole|cave_door|mine_door/;
function guessWhere(map, obj = '') {
    const L = parseInt(layerOf(map), 10) || 0, P = parentMap(map) || map;
    const all = [...new Set([...knownUnder, ...[...players.values()].map(p => p.data.map)])];
    const words = new Set(String(obj).toLowerCase().split('_').filter(w => w.length > 2 && !['ladder', 'hole', 'stairs', 'stair', 'door'].includes(w)));
    const hellish = /hell|lava|portal|demon/.test(obj);
    // best first: shares a word with the object's name ("mine_ladder" -> ..._mine), and hell only for hell-looking things
    const score = m => { const s = suffixOf(m); let n = 0; for (const w of words) if (s.includes(w)) n += 2; if (/hell/.test(s)) n += hellish ? 3 : -3; return n; };
    const at = n => all.filter(m => (n === 0 ? m === P : parentMap(m) === P && (parseInt(layerOf(m), 10) || 0) === n) && (hellish || !/hell/.test(suffixOf(m)) || /hell/.test(suffixOf(map)))).sort((p, q) => score(q) - score(p));
    const down = at(L + 1), up = L > 0 ? (L === 1 ? [P] : at(L - 1)) : [];
    return (L > 0 ? up[0] || down[0] : down[0]) || null;
}
let doorHits = [], doorTipShown = false, doorHover = null;
// Where a door really is on its map. If the way back out is known, that's where the game puts you outside: right at
// the door, and the same for everyone. Otherwise the spot the walk was heading for.
function doorSpot(l) {
    if (l.admin) return [l.fx, l.fy];   // placed by hand: exactly there
    const back = !l.guess && doorLinks.find(r => r.a === l.b && r.b === l.a && !r.edge);
    return back ? [back.tx, back.ty] : [l.fx, l.fy];
}
// Doors aren't drawn: their spot is just clickable. Pointing at one outlines it; clicking opens a card with a button.
function drawDoors(scene) {
    doorHits = [];
    if (cam.zoom < 7) return;
    const seen = new Set();
    for (const { map, o } of scene) {
        if (!o) continue;
        const known = doorLinks.filter(l => l.a === map && !l.edge);
        const spots = [];
        for (const l of known) {
            const [fx, fy] = doorSpot(l), id = l.b + '|' + fx + ',' + fy;
            if (seen.has(map + id)) continue; seen.add(map + id);
            spots.push({ l, fx, fy, w: l.w || 1, h: l.h || 1 });
        }
        for (const ob of objsFor(map) || []) {   // ladders / holes / stairs nobody has mapped yet
            if (!ENTRANCE_RE.test(ob.f) || known.some(l => { const [fx, fy] = doorSpot(l); return Math.abs(fx - ob.x) <= 2 && Math.abs(fy - ob.y) <= 2; })) continue;
            const im = img(`${IMG_BASE}objects/${ob.f}1_lower.png`);
            const w = im ? im.naturalWidth / PX_PER_TILE : 1, h = im ? im.naturalHeight / PX_PER_TILE : 1;
            spots.push({ l: { a: map, b: guessWhere(map, ob.f), fx: ob.x, fy: ob.y, w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)), tx: WORLD.mapW / 2, ty: WORLD.mapH / 2, guess: true, ob: ob.f }, fx: ob.x, fy: ob.y, w, h });
        }
        for (const q of spots) {
            if (!inView(o.x + q.fx - 1, o.y + q.fy - 1, q.w + 2, q.h + 2)) continue;
            const [x0, y0] = toScreen(o.x + q.fx - .25, o.y + q.fy - .25), [x1, y1] = toScreen(o.x + q.fx + q.w + .25, o.y + q.fy + q.h + .25);
            doorHits.push({ x0, y0, x1, y1, l: q.l });
            if (editMode) {
                const [ex0, ey0] = toScreen(o.x + q.fx, o.y + q.fy), [ex1, ey1] = toScreen(o.x + q.fx + q.w, o.y + q.fy + q.h);
                ctx.strokeStyle = q.l.guess ? 'rgba(201,205,214,.8)' : ACCENT; ctx.lineWidth = 1.5; ctx.setLineDash(q.l.guess ? [3, 3] : [6, 3]);
                ctx.strokeRect(ex0, ey0, ex1 - ex0, ey1 - ey0); ctx.setLineDash([]);
                if (cam.zoom >= 12) { ctx.font = SUB_FONT; ctx.textAlign = 'left'; ctx.textBaseline = 'top'; const t = q.l.b ? '→ ' + doorName(q.l) : '? ' + titleCase(prettyObj(q.l.ob)), tw = ctx.measureText(t).width + 8; ctx.fillStyle = 'rgba(14,16,19,.85)'; ctx.fillRect(ex0, ey1 + 2, tw, 15); ctx.fillStyle = q.l.guess ? '#C9CDD6' : ACCENT; ctx.fillText(t, ex0 + 4, ey1 + 4); }
            }
            if (doorHover && doorHover.a === q.l.a && doorHover.fx === q.l.fx && doorHover.fy === q.l.fy && doorHover.b === q.l.b) {
                ctx.strokeStyle = ACCENT; ctx.lineWidth = 2; ctx.setLineDash(q.l.guess ? [4, 4] : []);
                roundRect(x0, y0, x1 - x0, y1 - y0, 6); ctx.stroke(); ctx.setLineDash([]);
            }
        }
    }
    if (doorHits.length && !doorTipShown) {   // first time doors are on screen: say they can be clicked
        doorTipShown = true;
        try { if (!localStorage.getItem('dsLiveMap_doorTip2')) { localStorage.setItem('dsLiveMap_doorTip2', '1'); setTimeout(() => alertNow('Tip: doors and ladders are clickable', 'Click a door, ladder or cave entrance on the map to go inside. "← back" brings you back.', null, true, 12000), 600); } } catch (e) { /* fine */ }
    }
}
const DOOR_GO = { down: 'Go down', up: 'Go up', in: 'Go inside', out: 'Go outside', door: 'Go through' };
function openDoorCard(l, x, y) {
    const kind = l.b ? doorKind(l.a, l.b) : 'door';
    const title = l.guess ? (l.b ? `${DOOR_ARROW[kind]} probably ${destName(l.b)}` : titleCase(prettyObj(l.ob))) : `${DOOR_ARROW[kind]} ${doorName(l)}`;
    const note = l.guess ? (l.b ? 'Nobody has walked through it with the script yet, so this is a guess.' : 'Not explored yet: walk through it with the script to map it.')
        : l.admin ? 'Placed by hand.' : l.voters === 1 && l.n <= 1 ? 'Seen once so far, so it may be slightly off. It firms up as people use it.' : 'Found by players walking through it.';
    cardOpen = { kind: 'door', l };
    tipEl.innerHTML = `<div class="tip-h"><b>${esc(title)}</b></div><div class="tip-k">${esc(note)}</div>
        <div class="tip-a">${l.b ? `<button type="button" data-go>${esc(DOOR_GO[kind])}${l.guess ? '?' : ''} →</button>` : ''}<button type="button" data-r>route here</button></div>
        ${editMode ? `<div class="tip-a"><button type="button" data-lead>${l.guess ? 'link this entrance' : 'set where it leads'}</button><button type="button" data-area>redraw door area</button></div>
            ${l.guess ? '' : '<div class="tip-a"><button type="button" data-del style="color:var(--bad)">delete door</button></div>'}` : ''}`;
    tipEl.classList.add('card'); tipEl.hidden = false; placeTip(x, y);
    const go = tipEl.querySelector('[data-go]'); if (go) go.onclick = () => { closeCard(); goThrough(l); };
    const lead = tipEl.querySelector('[data-lead]');
    if (lead) lead.onclick = () => { closeCard(); const [fx, fy] = l.guess ? [l.fx, l.fy] : doorSpot(l); editSel = l.a; editStep = { kind: 'to', a: l.a, fx, fy, w: l.w || 1, h: l.h || 1, replace: l.guess ? null : l }; renderEdit(); };
    const area = tipEl.querySelector('[data-area]');
    if (area) area.onclick = () => { closeCard(); editSel = l.a; editStep = { kind: 'area', door: l }; renderEdit(); };
    const del = tipEl.querySelector('[data-del]');
    if (del) del.onclick = () => { if (!confirm(`Delete the door ${l.a} → ${l.b}?`)) return; closeCard(); saveLayout({ [`world/links/${keyFor(l.a)}/${keyFor(l.b)}`]: null, [`layout/doors/${keyFor(l.a)}/${keyFor(l.b)}`]: null }, 'Door deleted'); };
    tipEl.querySelector('[data-r]').onclick = () => { const [fx, fy] = l.guess ? [l.fx, l.fy] : doorSpot(l); routeTo({ kind: 'obj', name: title.replace(/^[^ ]+ /, ''), map: l.a, pts: [{ x: fx, y: fy }] }); closeCard(); };
}
const doorAt = (x, y) => (doorHits.find(q => x >= q.x0 && x <= q.x1 && y >= q.y0 && y <= q.y1) || {}).l;
const backStack = [];
function goThrough(l) {   // clicking a door shows where it leads
    if (!l.b) return;
    backStack.push({ region: viewRegion, x: cam.x, y: cam.y, zoom: cam.zoom, name: placeLabel(l.a) });
    if (backStack.length > 20) backStack.shift();
    const sp = spaceOf(l.b), p = toSpace(l.b, l.tx, l.ty);
    viewRegion = sp; stopFollow();
    fittedFor = sp + ':overview';
    cam.zoom = Math.max(cam.zoom, l.guess ? 14 : 28); cam.x = p.x + .5; cam.y = p.y + .5;
    showBack();
}
function showBack() {
    const b = $('backBtn'), last = backStack[backStack.length - 1];
    b.hidden = !last; if (last) b.textContent = '← back to ' + last.name;
}
$('backBtn').onclick = () => {
    const s = backStack.pop(); if (!s) return;
    viewRegion = s.region; stopFollow(); fittedFor = (s.region || viewSpace) + ':overview';
    cam.x = s.x; cam.y = s.y; cam.zoom = s.zoom; showBack();
};


// ---------- Hover cards ----------
// Point at a player, NPC or door to see more about it (on phones: tap it). Every frame, everything drawn that can be
// pointed at leaves a box here; the last one drawn is on top.
let hovers = [], touchTap = false;
const mouse = { x: 0, y: 0, in: false };
const tipEl = $('tip');
let tipKey = '', tipAt = 0, tipPinned = 0, tipPinnedTarget = null, tipPinnedXY = null;
function hoverBox(x, y, w, h, t) {
    const [x0, y0] = toScreen(x, y), [x1, y1] = toScreen(x + w, y + h);
    hovers.push({ x0, y0, x1, y1, t });
}
function hoverAt(x, y) {
    for (let i = hovers.length - 1; i >= 0; i--) { const q = hovers[i]; if (x >= q.x0 && x <= q.x1 && y >= q.y0 && y <= q.y1) return q; }
    return null;
}
const titleCase = s => String(s).replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
function hpBar(hp, mhp) {
    if (!(mhp > 0)) return '';
    const f = Math.max(0, Math.min(1, hp / mhp)), col = f > .5 ? 'var(--good)' : f > .25 ? 'var(--accent)' : 'var(--bad)';
    return `<div class="tip-hp"><span class="tip-bar"><i style="width:${Math.round(f * 100)}%;background:${col}"></i></span><span>${hp}/${mhp}</span></div>`;
}
function tipHtml(t) {
    if (t.kind === 'player') {
        const p = players.get(t.key); if (!p) return '';
        const d = p.data, on = isOnline(d), act = on ? activity(d.act) : '';
        return `<div class="tip-h"><b>${esc(d.name)}</b>${act ? `<span class="act">${esc(act)}</span>` : ''}</div>
            <div class="tip-m">${esc(placeName(d))} (${d.tx ?? Math.floor(d.x)}, ${d.ty ?? Math.floor(d.y)})</div>
            ${d.lvl ? `<div class="tip-m">total level ${d.lvl}</div>` : ''}${hpBar(d.hp, d.mhp)}
            <div class="tip-m">${on ? '<span style="color:var(--good)">online</span>' : 'offline'} · ${ago(Date.now() - d.t)}${outdated(d) ? ' · old script' : ''}</div>
            ${t.key === selected ? '' : '<div class="tip-k">click to follow</div>'}`;
    }
    if (t.kind === 'nearby') return `<div class="tip-h"><b>${esc(t.e.name)}</b></div><div class="tip-m">${esc(placeLabel(t.map))} (${Math.floor(t.e.x)}, ${Math.floor(t.e.y)})</div>
            <div class="tip-k">nearby player · not sharing their own position</div>`;
    if (t.kind === 'npc') {
        const e = t.e, f = e.flags || '';
        const chips = [f.includes('a') ? '<span class="tip-c bad">aggressive</span>' : '', f.includes('c') ? '<span class="tip-c">in combat</span>' : '', f.includes('s') ? '<span class="tip-c gold">shiny</span>' : ''].join('');
        if (e.remembered) return `<div class="tip-h"><b>${esc(e.label || titleCase(e.name))}</b>${chips}</div>${e.mhp ? `<div class="tip-m">${e.mhp} hp</div>` : ''}
            <div class="tip-m">${esc(placeLabel(t.map))} (${e.x}, ${e.y})</div><div class="tip-k">usually found here${cardOpen ? '' : ' · click for wiki and route'}</div>`;
        return `<div class="tip-h"><b>${esc(e.label || titleCase(e.name))}</b>${chips}</div>${hpBar(e.hp, e.mhp)}
            <div class="tip-m">${esc(placeLabel(t.map))} (${Math.floor(e.x)}, ${Math.floor(e.y)})</div>${cardOpen ? '' : '<div class="tip-k">click for wiki and route</div>'}`;
    }
    if (t.kind === 'obj') {
        const q = respawnByMap.get(t.map)?.get(t.ob.x + '_' + t.ob.y), L = q && respawnLeft(q);
        return `<div class="tip-h"><b>${esc(titleCase(prettyObj(t.ob.f)))}</b></div>
            <div class="tip-m">${esc(placeLabel(t.map))} (${t.ob.x}, ${t.ob.y})</div>
            ${L ? `<div class="tip-m" style="color:var(--accent)">used up · ${L.frac == null ? 'down for ' + L.text.replace('down ', '') : L.text === 'soon' ? 'back soon' : 'back in ' + L.text.slice(1)}</div>` : ''}
            ${cardOpen ? '' : '<div class="tip-k">click for wiki and route</div>'}`;
    }
    if (t.kind === 'door') {
        if (t.l.guess) return t.l.b ? `<div class="tip-h"><b>${DOOR_ARROW[doorKind(t.l.a, t.l.b)]} probably ${esc(destName(t.l.b))}</b></div><div class="tip-k">${esc(titleCase(prettyObj(t.l.ob)))} · nobody has walked through it with the script yet · click to look</div>`
            : `<div class="tip-h"><b>${esc(titleCase(prettyObj(t.l.ob)))}</b></div><div class="tip-k">not explored yet: walk through it with the script to map it</div>`;
        return `<div class="tip-h"><b>${DOOR_ARROW[doorKind(t.l.a, t.l.b)]} ${esc(doorName(t.l))}</b></div><div class="tip-k">click for a "${DOOR_GO[doorKind(t.l.a, t.l.b)]}" button</div>`;
    }
    return '';
}
function placeTip(x, y) {
    const r = tipEl.getBoundingClientRect();
    let left = x + 16, top = y + 16;
    if (left + r.width > W - 8) left = x - r.width - 16;
    if (top + r.height > H - 8) top = y - r.height - 16;
    tipEl.style.left = Math.max(8, left) + 'px'; tipEl.style.top = Math.max(8, top) + 'px';
}
function showTip(t, x, y, ms) { tipPinned = Date.now() + ms; tipPinnedTarget = t; tipPinnedXY = [x, y]; tipKey = ''; }
const tipId = t => t.kind === 'player' ? 'p' + t.key : t.kind === 'door' ? 'd' + t.l.a + (t.l.b || '') + t.l.fx + t.l.fy : t.kind === 'obj' ? 'o' + t.map + t.ob.x + '_' + t.ob.y : (t.e && t.e.k) || '';
function updateTip() {
    if (cardOpen) return;
    let t = null, x = mouse.x, y = mouse.y;
    if (Date.now() < tipPinned) { t = tipPinnedTarget; [x, y] = tipPinnedXY; }
    else if (mouse.in && !drag && !pinch && crowd.hidden) {
        const door = !tagAt(mouse.x, mouse.y) && doorAt(mouse.x, mouse.y);   // name tags are on top, so they win
        if (door) t = { kind: 'door', l: door };
        else if (!tagAt(mouse.x, mouse.y)) { const h = hoverAt(mouse.x, mouse.y); t = h && h.t; }
    }
    if (!t) { if (!tipEl.hidden) tipEl.hidden = true; tipKey = ''; return; }
    const id = tipId(t);
    if (id !== tipKey || Date.now() - tipAt > 400) {   // hp, place and "seen ago" change: refresh a few times a second
        const html = tipHtml(t);
        if (!html) { tipEl.hidden = true; return; }
        if (tipEl.innerHTML !== html) tipEl.innerHTML = html;
        tipKey = id; tipAt = Date.now();
    }
    tipEl.hidden = false; placeTip(x, y);
}


// ---------- Alerts ----------
// Friends coming online (and optionally going offline), and anyone arriving at a watched place. Runs in this page only,
// so it works while the map is open; the list lives in this browser's storage.
const AL_KEY = 'dsLiveMap_alerts';
let AL = { friends: [], places: [], offline: false, sound: true, desktop: false };
try { AL = Object.assign(AL, JSON.parse(localStorage.getItem(AL_KEY) || '{}')); } catch (e) { /* storage blocked: alerts for this visit only */ }
if (!Array.isArray(AL.events)) AL.events = AL.shiny || AL.boss ? ['meteor', 'alien', 'evil_tree', 'bondfire', 'storm'] : [];   // was "shiny / boss spotted"
delete AL.shiny; delete AL.boss;
const saveAL = () => { try { localStorage.setItem(AL_KEY, JSON.stringify(AL)); } catch (e) { /* fine */ } renderAlerts(); };
const lc = s => String(s || '').trim().toLowerCase();
const isFriend = n => AL.friends.includes(lc(n));
function toggleFriend(n) {
    const k = lc(n); if (!k) return;
    AL.friends = isFriend(k) ? AL.friends.filter(f => f !== k) : [...AL.friends, k].slice(-100);
    seen.delete('f|' + k); saveAL(); renderList();
}
// --- delivery: on-page toast, a short sound, desktop notification and a count in the tab title while hidden
const toastsEl = $('toasts');
let audio = null, unseen = 0;
const baseTitle = document.title;
document.addEventListener('pointerdown', () => { if (!audio && AL.sound) { try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { /* no audio */ } } }, { once: true });
function beep(quiet) {
    if (!AL.sound || quiet) return;
    try {
        audio = audio || new (window.AudioContext || window.webkitAudioContext)();
        const t = audio.currentTime;
        for (const [f, d] of [[660, 0], [880, 0.12]]) {
            const o = audio.createOscillator(), g = audio.createGain();
            o.type = 'sine'; o.frequency.value = f; o.connect(g); g.connect(audio.destination);
            g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.12, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.18);
            o.start(t + d); o.stop(t + d + 0.2);
        }
    } catch (e) { /* audio blocked until the page is clicked */ }
}
function alertNow(title, body, key, quiet, ms) {
    const el = document.createElement('div');
    el.className = 'toast' + (quiet ? ' quiet' : '');
    el.innerHTML = `${esc(title)}<small>${esc(body)}</small>`;
    el.onclick = () => { if (typeof key === 'function') key(); else if (key && players.has(key)) select(key); el.remove(); };
    toastsEl.prepend(el);
    while (toastsEl.children.length > 4) toastsEl.lastChild.remove();
    setTimeout(() => el.remove(), ms || (quiet ? 6000 : 12000));
    beep(quiet);
    if (document.hidden) {
        unseen++; document.title = `(${unseen}) ${baseTitle}`;
        if (AL.desktop && !quiet && 'Notification' in window && Notification.permission === 'granted') {
            try { const n = new Notification(title, { body, tag: 'flatmmo-' + title }); n.onclick = () => { window.focus(); if (typeof key === 'function') key(); else if (key && players.has(key)) select(key); n.close(); }; } catch (e) { /* some phones only allow this from a service worker */ }
        }
    }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) { unseen = 0; document.title = baseTitle; } });
// --- watching: compare each player's state with the last check, once a second
const seen = new Map();   // 'f|name' -> online?, 'p|key' -> place they're at
let alertsArmed = false;   // the first checks after the page opens only learn who is where, without alerting
setTimeout(() => { alertsArmed = true; }, 6000);
const atPlace = (d, w) => { const k = lc(w); return [placeName(d), d.area, destName(d.map), d.map].some(s => lc(s).includes(k)); };
function checkAlerts() {
    const byName = new Map();
    for (const [key, p] of players) byName.set(lc(p.data.name), [key, p]);
    for (const f of AL.friends) {
        const hit = byName.get(f), on = !!(hit && isOnline(hit[1].data));
        const was = seen.get('f|' + f);
        if (alertsArmed && was !== undefined && on !== was) {
            const d = hit && hit[1].data;
            if (on) alertNow(`★ ${d.name} is online`, `${placeName(d)} (${d.tx ?? Math.floor(d.x)}, ${d.ty ?? Math.floor(d.y)})`, hit[0]);
            else if (AL.offline) alertNow(`${d ? d.name : f} went offline`, d ? 'last at ' + placeName(d) : '', hit && hit[0], true);
        }
        seen.set('f|' + f, on);
    }
    for (const [key, p] of players) {
        const d = p.data;
        const here = isOnline(d) ? AL.places.filter(w => atPlace(d, w)).join('|') : '';
        const was = seen.has('p|' + key) ? seen.get('p|' + key) : (alertsArmed ? '' : undefined);   // someone new after the start counts as arriving
        if (alertsArmed && was !== undefined) for (const w of here.split('|').filter(Boolean)) if (!String(was).split('|').includes(w))
            alertNow(`${d.name} arrived at ${titleCase(w)}`, `${placeName(d)} (${d.tx ?? Math.floor(d.x)}, ${d.ty ?? Math.floor(d.y)})`, key);
        seen.set('p|' + key, here);
    }
    const n = AL.friends.filter(f => seen.get('f|' + f)).length;
    alertsBtn.textContent = n ? `alerts · ${n}★` : 'alerts';
    alertsBtn.classList.toggle('on', !!(AL.friends.length || AL.places.length));
}
setInterval(checkAlerts, 1000);
// --- the panel
const alertsEl = $('alerts'), alertsBtn = $('alertsBtn');
alertsBtn.onclick = () => { alertsEl.hidden = !alertsEl.hidden; if (!alertsEl.hidden) { $('sightPanel').hidden = true; renderAlerts(); } };
$('alertsClose').onclick = () => { alertsEl.hidden = true; };
function chip(text, on, remove) {
    const c = document.createElement('span'); c.className = 'chip' + (on ? ' on' : '');
    c.innerHTML = `${esc(text)}<button type="button" aria-label="Remove">×</button>`;
    c.querySelector('button').onclick = remove; return c;
}
function renderAlerts() {
    if (alertsEl.hidden) return;
    const fl = $('alFriends'), pl = $('alPlaces');
    fl.innerHTML = ''; pl.innerHTML = '';
    for (const f of AL.friends) {
        const hit = [...players.values()].find(p => lc(p.data.name) === f);
        fl.appendChild(chip((hit ? hit.data.name : f) + (hit && isOnline(hit.data) ? ' · online' : ''), hit && isOnline(hit.data), () => toggleFriend(f)));
    }
    if (!AL.friends.length) fl.innerHTML = '<span class="none">No friends yet.</span>';
    for (const w of AL.places) pl.appendChild(chip(titleCase(w), false, () => { AL.places = AL.places.filter(q => q !== w); saveAL(); }));
    if (!AL.places.length) pl.innerHTML = '<span class="none">No places watched.</span>';
    for (const b of document.querySelectorAll('[data-alev]')) b.checked = AL.events.includes(b.dataset.alev);
    $('alOffline').checked = AL.offline; $('alSound').checked = AL.sound; $('alDesktop').checked = AL.desktop && 'Notification' in window && Notification.permission === 'granted';
    $('alNames').innerHTML = [...players.values()].map(p => `<option value="${esc(p.data.name)}">`).join('');
    const names = new Set([...areaByMap.values()].map(a => a.replace(/^Town:\s*/i, '')));
    for (const L of layersKnown()) names.add(layerLabel(L));
    for (const z of zones) names.add(zoneName(z));
    for (const n of Object.values(PLACE_NAMES)) names.add(n);
    $('alPlaceNames').innerHTML = [...names].sort().map(n => `<option value="${esc(n)}">`).join('');
}
$('alFriendForm').onsubmit = e => { e.preventDefault(); const v = lc($('alFriendIn').value); if (v && !isFriend(v)) toggleFriend(v); $('alFriendIn').value = ''; };
$('alPlaceForm').onsubmit = e => {
    e.preventDefault(); const v = lc($('alPlaceIn').value).slice(0, 40);
    if (v && !AL.places.includes(v)) { AL.places = [...AL.places, v].slice(-30); for (const k of [...seen.keys()]) if (k.startsWith('p|')) seen.delete(k); saveAL(); }
    $('alPlaceIn').value = '';
};
$('alOffline').onchange = e => { AL.offline = e.target.checked; saveAL(); };
for (const b of document.querySelectorAll('[data-alev]')) b.onchange = () => { AL.events = [...document.querySelectorAll('[data-alev]')].filter(q => q.checked).map(q => q.dataset.alev); saveAL(); };
$('alSound').onchange = e => { AL.sound = e.target.checked; saveAL(); if (AL.sound) beep(); };
$('alDesktop').onchange = async e => {
    if (!e.target.checked) { AL.desktop = false; return saveAL(); }
    if (!('Notification' in window)) { e.target.checked = false; return alertNow('Desktop notifications not supported', 'This browser cannot show them.', null, true); }
    const r = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    AL.desktop = r === 'granted'; e.target.checked = AL.desktop;
    if (!AL.desktop) alertNow('Notifications blocked', 'Allow them for this site in your browser settings to use this.', null, true);
    saveAL();
};


// ---------- Sightings ----------
// world/sightings/<id> = { t, map, x, y, kind, name, label, hp, mhp, by, gone }: world events players' scripts saw:
// meteors, aliens, evil trees and the bondfire (never bosses or shinies: a boss is different for everyone, and a shiny
// belongs to whoever found it). Each stays "fresh" (marked on the map, counted on the button) about as long as it
// really lasts, unless a script saw it leave. Kept in the list for 2 hours.
const SIGHT_KEEP_MS = 2 * 3600e3;
const EVENT_INFO = {
    meteor:    { name: 'Meteor',    fresh: 65 * 60e3, col: '#E8A33D', icon: '☄' },
    alien:     { name: 'Alien',     fresh: 6 * 60e3,  col: '#7CE38B', icon: '👽' },
    evil_tree: { name: 'Evil tree', fresh: 20 * 60e3, col: '#FF7B7B', icon: '🌳' },
    bondfire:  { name: 'Bondfire',  fresh: 30 * 60e3, col: '#FFB347', icon: '🔥' },
    storm:     { name: 'Super storm', fresh: 30 * 60e3, col: '#9FB8FF', icon: '⛈' },
};
let sightings = new Map(), sightSeen = null;
const sightName = s => s.label || (EVENT_INFO[s.kind] || {}).name || titleCase(s.name);
// only one meteor falls at a time, so only the newest one counts
let newestMeteor = null;
const sightFresh = (s, now = Date.now()) => !s.gone && now - s.t < (EVENT_INFO[s.kind] || { fresh: 10 * 60e3 }).fresh
    && !(s.kind === 'meteor' && newestMeteor && newestMeteor !== s.id);
function setSightings(val) {
    const next = new Map();
    for (const [id, v] of Object.entries(val || {})) {
        if (!v || typeof v.map !== 'string' || !EVENT_INFO[v.kind]) continue;   // old boss / shiny reports are ignored
        next.set(id, { id, map: v.map, x: +v.x || 0, y: +v.y || 0, kind: v.kind, name: String(v.name || v.kind), label: String(v.label || ''), gone: !!v.gone,
            hp: +v.hp || 0, mhp: +v.mhp || 0, by: String(v.by || ''), t: (v.t || 0) - serverOffset });
    }
    // alerts for ones that are new (or came back after a long gap) since the last update
    if (sightSeen) for (const s of next.values()) {
        const old = sightSeen.get(s.id);
        if (s.gone || old && s.t - old < 10 * 60e3) continue;
        if (Date.now() - s.t > 5 * 60e3) continue;
        if (AL.events.includes(s.kind))
            alertNow(`${EVENT_INFO[s.kind].icon} ${sightName(s)} spotted`, `${placeLabel(s.map)} (${s.x}, ${s.y}) · seen by ${s.by}`, () => goToSighting(s));
    }
    sightSeen = new Map([...(sightSeen || []), ...[...next.values()].map(s => [s.id, s.t])]);
    sightings = next;
    const met = [...next.values()].filter(s => s.kind === 'meteor' && !s.gone).sort((p, q) => q.t - p.t)[0];
    newestMeteor = met ? met.id : null;
    renderSightings();
}
function goToSighting(s) {
    goToPlace({ kind: 'npc', name: sightName(s), map: s.map, pts: [{ x: s.x, y: s.y, npc: true }] });
}
const sightBtn = $('sightBtn'), sightPanel = $('sightPanel');
sightBtn.onclick = () => { sightPanel.hidden = !sightPanel.hidden; if (!sightPanel.hidden) { $('alerts').hidden = true; renderSightings(); } };
$('sightClose').onclick = () => { sightPanel.hidden = true; };
function renderSightings() {
    const now = Date.now(), list = [...sightings.values()].filter(s => sightFresh(s, now)).sort((a, b) => b.t - a.t);   // only what's still on
    const fresh = list.filter(s => sightFresh(s, now)).length;
    sightBtn.textContent = fresh ? `sightings · ${fresh}` : 'sightings';
    sightBtn.classList.toggle('on', fresh > 0);
    if (sightPanel.hidden) return;
    const el = $('sightList'); el.innerHTML = '';
    if (!list.length) { el.innerHTML = '<div class="al-k">Nothing happening right now that players with the script have seen.</div>'; return; }
    for (const s of list.slice(0, 60)) {
        const b = document.createElement('button'); b.type = 'button';
        b.className = 'sight' + (sightFresh(s, now) ? '' : ' old');
        b.innerHTML = `<b>${EVENT_INFO[s.kind].icon} ${esc(sightName(s))}</b>${s.gone ? '<span class="tag">gone</span>' : ''}
            <small>${esc(placeLabel(s.map))} (${s.x}, ${s.y}) · ${ago(now - s.t)}</small><small>seen by ${esc(s.by)}${s.mhp ? ` · hp ${s.hp}/${s.mhp}` : ''} · <span class="wl" role="link">wiki ↗</span></small>`;
        b.onclick = ev => { if (ev.target.classList.contains('wl')) { window.open(wikiUrl(s.name), '_blank', 'noopener'); return; } goToSighting(s); };
        el.appendChild(b);
    }
}
setInterval(renderSightings, 5000);
function drawSightings() {
    const now = Date.now(), k = (now % 1500) / 1500;
    for (const s of sightings.values()) {
        if (!sightFresh(s, now) || spaceOf(s.map) !== viewSpace) continue;
        const p = toSpace(s.map, s.x + .5, s.y + .5);
        if (!inView(p.x - 2, p.y - 2, 4, 4)) continue;
        const [x, y] = toScreen(p.x, p.y), col = EVENT_INFO[s.kind].col, r = Math.max(6, Math.min(14, cam.zoom * .25));
        ctx.strokeStyle = col; ctx.lineWidth = 2;
        ctx.globalAlpha = 1 - k; ctx.beginPath(); ctx.arc(x, y, r + k * 22, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 1;
        ctx.fillStyle = col; ctx.beginPath();   // a little star
        for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * .45 : r; ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
        ctx.closePath(); ctx.fill();
        if (cam.zoom >= 10) {
            ctx.font = SUB_FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
            const t = sightName(s), w = ctx.measureText(t).width + 10;
            ctx.fillStyle = 'rgba(14,16,19,.85)'; roundRect(x - w / 2, y - r - 22, w, 16, 5); ctx.fill();
            ctx.fillStyle = col; ctx.fillText(t, x, y - r - 8);
        }
    }
}


// ---------- Route finder ----------
// Directions from the followed player (or the middle of the screen) to a place. Maps link up three ways:
//  - walking: two maps side by side in the same view (crossing at a spot players walked, if known),
//  - doors players have taught the map (see Doors),
//  - rough links where no door is known yet: a room or cave to the map it belongs to, a lower layer to the one above,
//    a named area to the nearest surface map. These are shown as "find the way in/out".
const DIRS = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'];
const dirWord = (dx, dy) => DIRS[((Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) % 8) + 8) % 8];
function routeGraph(extra) {
    const all = new Set([...gridMaps, ...knownUnder, ...zones.flatMap(z => z.maps), ...extra]);
    for (const l of doorLinks) { all.add(l.a); all.add(l.b); }
    for (const p of players.values()) all.add(p.data.map);
    const adj = new Map(); for (const m of all) adj.set(m, []);
    const add = (a, b, e) => { if (!adj.has(a)) adj.set(a, []); adj.get(a).push({ to: b, ...e }); };
    // walking between neighbours in the same view
    const spaces = [...regions.map(r => r.id), ...layersKnown().map(L => 'U:' + L), ...zones.map(z => z.id)];
    for (const sp of spaces) {
        const placed = placedMaps(sp).filter(q => q.o);
        const at = new Map(placed.map(q => [q.o.x + ',' + q.o.y, q]));
        for (const q of placed) for (const [dx, dy] of [[WORLD.mapW, 0], [-WORLD.mapW, 0], [0, WORLD.mapH], [0, -WORLD.mapH]]) {
            const n = at.get((q.o.x + dx) + ',' + (q.o.y + dy)); if (!n) continue;
            const known = doorLinks.find(l => l.edge && l.a === q.map && l.b === n.map);
            add(q.map, n.map, { kind: 'walk', cost: 1, side: [Math.sign(dx), Math.sign(dy)], via: known && [known.fx, known.fy, known.tx, known.ty] });
        }
    }
    // doors
    for (const l of doorLinks) if (!l.edge) add(l.a, l.b, { kind: 'door', cost: 1, via: [l.fx, l.fy, l.tx, l.ty] });
    // rough links (both ways) where no door between the two is known
    const hasDoor = (a, b) => doorLinks.some(l => !l.edge && ((l.a === a && l.b === b) || (l.a === b && l.b === a)));
    const rough = (a, b) => { if (!a || !b || a === b || hasDoor(a, b)) return; add(a, b, { kind: 'rough', cost: 4 }); add(b, a, { kind: 'rough', cost: 4 }); };
    for (const m of all) {
        const P = parentMap(m); if (!P) continue;
        const L = layerOf(m);
        if (L) {
            const n = parseInt(L, 10) || 1;
            const up = n > 1 && [...all].find(q => q !== m && parentMap(q) === P && parseInt(layerOf(q), 10) === n - 1 && String(layerOf(q)).replace(/^\d+/, '') === String(L).replace(/^\d+/, ''));
            rough(m, up || P);
        } else if (ROOM_RE.test(suffixOf(m))) rough(m, P);
        else if (isZoneMap(m)) { const z = zones.find(q => q.maps.includes(m)); if (z && z.maps[0] === m) rough(m, P); }
    }
    return adj;
}
function findRoute(start, targets) {
    const adj = routeGraph([start, ...targets]), goal = new Set(targets);
    const dist = new Map([[start, 0]]), prev = new Map(), done = new Set();
    while (true) {
        let cur = null, best = Infinity;
        for (const [m, d] of dist) if (!done.has(m) && d < best) { best = d; cur = m; }
        if (cur === null) return null;
        if (goal.has(cur)) { const path = []; for (let m = cur; prev.has(m); m = prev.get(m).from) path.unshift(prev.get(m)); return { end: cur, path }; }
        done.add(cur);
        for (const e of adj.get(cur) || []) {
            const d = best + e.cost;
            if (d < (dist.get(e.to) ?? Infinity)) { dist.set(e.to, d); prev.set(e.to, { from: cur, ...e }); }
        }
        if (done.size > 3000) return null;
    }
}
let route = null;   // { target, fromKey, fromMap, legs: [{ space, pts }], steps: [{ text, rough }] }
function routeStart() {
    const sel = selected && players.get(selected);
    if (sel && isOnline(sel.data)) return { map: sel.data.map, x: sel.data.tx ?? Math.floor(sel.data.x), y: sel.data.ty ?? Math.floor(sel.data.y), who: sel.data.name, key: selected };
    const scene = isArea(viewSpace) ? placedMaps(viewSpace) : [{ map: viewSpace, o: { x: 0, y: 0 } }];
    const q = scene.find(({ o }) => o && cam.x >= o.x && cam.x < o.x + WORLD.mapW && cam.y >= o.y && cam.y < o.y + WORLD.mapH) || scene[0];
    if (!q) return null;
    return { map: q.map, x: Math.floor(cam.x - (q.o ? q.o.x : 0)), y: Math.floor(cam.y - (q.o ? q.o.y : 0)), who: null };
}
function routeTo(e) {
    const st = routeStart();
    if (!st) return;
    const maps = e.kind === 'space' ? placedMaps(e.space).map(q => q.map) : e.kind === 'area' ? e.maps : [e.map];
    const r = findRoute(st.map, maps);
    const name = e.name;
    if (!r) { route = { target: e, fromKey: st.key, fromMap: st.map, legs: [], steps: [], none: true, name, start: st }; return showRoute(); }
    const endMap = r.end;
    const pts = e.pts && e.map === endMap ? e.pts : null;
    const end = pts ? { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length } : { x: WORLD.mapW / 2, y: WORLD.mapH / 2 };
    // turn the map-to-map path into lines per view, and into readable steps
    const legs = [], steps = [];
    let leg = { space: spaceOf(st.map), pts: [toSpace(st.map, st.x + .5, st.y + .5)] };
    let cur = { map: st.map, x: st.x, y: st.y }, walk = null;
    const flushWalk = () => {
        if (!walk) return;
        const a = toSpace(walk.from, WORLD.mapW / 2, WORLD.mapH / 2), b = toSpace(walk.to, WORLD.mapW / 2, WORLD.mapH / 2);
        steps.push({ text: `Walk ${dirWord(b.x - a.x, b.y - a.y)}${walk.n > 1 ? ` through ${walk.n} maps` : ''} to <b>${esc(placeLabel(walk.to))}</b>` });
        walk = null;
    };
    for (const e2 of r.path) {
        if (e2.kind === 'walk') {
            const W1 = WORLD.mapW - 1, H1 = WORLD.mapH - 1, [sx, sy] = e2.side;
            let ax, ay, bx, by;
            if (e2.via) [ax, ay, bx, by] = e2.via;
            else if (sx) { ay = by = Math.max(0, Math.min(H1, Math.round(cur.y))); ax = sx > 0 ? W1 : 0; bx = sx > 0 ? 0 : W1; }
            else { ax = bx = Math.max(0, Math.min(W1, Math.round(cur.x))); ay = sy > 0 ? H1 : 0; by = sy > 0 ? 0 : H1; }
            leg.pts.push(toSpace(e2.from, ax + .5, ay + .5), toSpace(e2.to, bx + .5, by + .5));
            cur = { map: e2.to, x: bx, y: by };
            if (walk) { walk.to = e2.to; walk.n++; } else walk = { from: e2.from, to: e2.to, n: 1 };
            continue;
        }
        flushWalk();
        if (e2.kind === 'door') {
            const [fx, fy, tx, ty] = e2.via;
            leg.pts.push(toSpace(e2.from, fx + .5, fy + .5));
            steps.push({ text: `Take the way at <small>(${fx}, ${fy})</small> into <b>${esc(destName(e2.to))}</b>` });
            legs.push(leg); leg = { space: spaceOf(e2.to), pts: [toSpace(e2.to, tx + .5, ty + .5)] };
            cur = { map: e2.to, x: tx, y: ty };
        } else {
            const down = !!layerOf(e2.to) && !layerOf(e2.from) || (parseInt(layerOf(e2.to), 10) || 0) > (parseInt(layerOf(e2.from), 10) || 0);
            const into = ROOM_RE.test(suffixOf(e2.to)), out = ROOM_RE.test(suffixOf(e2.from));
            const how = into ? 'Find the way into' : out ? 'Find the way out to' : down ? 'Find the way down to' : layerOf(e2.from) ? 'Find the way up to' : 'Find the way to';
            steps.push({ text: `${how} <b>${esc(destName(e2.to))}</b> <small>(entrance not mapped yet)</small>`, rough: true });
            legs.push(leg); leg = { space: spaceOf(e2.to), pts: [toSpace(e2.to, WORLD.mapW / 2, WORLD.mapH / 2)] };
            cur = { map: e2.to, x: WORLD.mapW / 2, y: WORLD.mapH / 2 };
        }
    }
    flushWalk();
    leg.pts.push(toSpace(endMap, end.x + .5, end.y + .5)); legs.push(leg);
    steps.push({ text: pts ? `Arrive at <b>${esc(name)}</b> <small>(${Math.round(end.x)}, ${Math.round(end.y)})</small>` : `Arrive in <b>${esc(name)}</b>` });
    route = { target: e, fromKey: st.key, fromMap: st.map, legs, steps, name, start: st, endMap };
    showRoute();
}
function showRoute() {
    const el = $('routePanel');
    if (!route) { el.hidden = true; return; }
    $('routeTitle').textContent = 'Route to ' + route.name;
    const at = placeLabel(route.start.map), where = at.startsWith('near ') ? at : 'in ' + at;
    $('routeFrom').textContent = route.start.who ? `from ${route.start.who}, ${where}` : `from the middle of the screen, ${where}`;
    $('routeSteps').innerHTML = route.none ? '' : route.steps.map(s => `<li class="${s.rough ? 'rough' : ''}">${s.text}</li>`).join('');
    $('routeNote').textContent = route.none ? "No known way there yet. As players walk through more doors, more of the map gets connected."
        : route.steps.some(s => s.rough) ? 'Some entrances are not mapped yet, so parts of this are rough.' : route.fromKey ? 'Updates as they move.' : '';
    el.hidden = false;
}
$('routeClose').onclick = () => { route = null; showRoute(); };
setInterval(() => {   // following someone: redo the route when they change map, and say when they get there
    if (!route || !route.fromKey) return;
    const p = players.get(route.fromKey); if (!p || p.data.map === route.fromMap) return;
    if (p.data.map === route.endMap) { route.steps = [{ text: `<b>${esc(p.data.name)}</b> has arrived.` }]; route.legs = []; route.fromMap = p.data.map; showRoute(); return; }
    const sel = selected; selected = route.fromKey; routeTo(route.target); selected = sel;
}, 2000);
function drawDirections() {
    if (!route) return;
    for (const leg of route.legs) {
        if (leg.space !== viewSpace || leg.pts.length < 2) continue;
        const sp = leg.pts.map(p => toScreen(p.x, p.y));
        ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgba(14,16,19,.7)'; ctx.lineWidth = 7; ctx.setLineDash([]);
        ctx.beginPath(); sp.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.stroke();
        ctx.strokeStyle = ACCENT; ctx.lineWidth = 3.5; ctx.setLineDash([10, 8]); ctx.lineDashOffset = -(performance.now() / 40) % 18;
        ctx.beginPath(); sp.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.stroke();
        ctx.setLineDash([]);
        const [ex, ey] = sp[sp.length - 1];
        if (leg === route.legs[route.legs.length - 1]) { ctx.fillStyle = ACCENT; ctx.beginPath(); ctx.arc(ex, ey, 7, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = '#0E1013'; ctx.lineWidth = 2; ctx.stroke(); }
    }
}


// ---------- Respawn timers ----------
// world/respawn/<map>/<x_y> = { f: resource, t: when it was used up }: rocks, trees, plants and spots players saw go.
// world/respawnTimes/<resource>/<browser> = that browser's typical time for it to come back. The middle of those is the guess.
const respawnByMap = new Map();   // map -> Map("x_y" -> { f, t })
let respawnTime = new Map();      // resource -> ms
function setRespawn(map, v) {
    const m = new Map();
    for (const [pos, q] of Object.entries(v || {})) if (q && q.f && Date.now() - ((q.t || 0) - serverOffset) < 2 * 3600e3) m.set(pos, { f: String(q.f), t: (q.t || 0) - serverOffset });
    if (m.size) respawnByMap.set(map, m); else respawnByMap.delete(map);
}
function setRespawnTimes(v) {
    const next = new Map();
    for (const [f, byUid] of Object.entries(v || {})) {
        const list = Object.values(byUid || {}).map(Number).filter(n => n >= 1000).sort((p, q) => p - q);
        if (list.length) next.set(f, list[Math.floor(list.length / 2)]);
    }
    respawnTime = next;
}
const fmtSecs = ms => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? s + 's' : s < 3600 ? Math.round(s / 60) + 'm' : Math.round(s / 360) / 10 + 'h'; };
function respawnLeft(q) {   // { text, frac } for one used-up spot
    const est = respawnTime.get(q.f), gone = Date.now() - q.t;
    if (!est) return { text: 'down ' + fmtSecs(gone), frac: null };
    const left = est - gone;
    return left > 0 ? { text: '~' + fmtSecs(left), frac: Math.min(1, gone / est) } : { text: 'soon', frac: 1 };
}
function respawnNote(e) {
    const m = respawnByMap.get(e.map); if (!m) return '';
    const down = e.pts.map(p => m.get(p.x + '_' + p.y)).filter(Boolean);
    if (!down.length) return '';
    const soonest = down.map(respawnLeft).sort((p, q) => (q.frac ?? 0) - (p.frac ?? 0))[0];
    return `${down.length} down${soonest.frac != null ? `, back ${soonest.text === 'soon' ? 'soon' : 'in ' + soonest.text}` : ''}`;
}
function drawRespawns(scene) {
    if (cam.zoom < 10 || !respawnByMap.size) return;
    for (const { map, o } of scene) {
        const m = respawnByMap.get(map); if (!m || !o) continue;
        for (const [pos, q] of m) {
            const [px, py] = pos.split('_').map(Number);
            let w = 1, h = 1;
            const im = img(`${IMG_BASE}objects/${q.f}1_lower.png`);
            if (im && im.naturalWidth) { w = im.naturalWidth / PX_PER_TILE; h = im.naturalHeight / PX_PER_TILE; }
            const cx = o.x + px + w / 2, cy = o.y + py + h / 2;
            if (!inView(cx - 2, cy - 2, 4, 4)) continue;
            const [x, y] = toScreen(cx, cy), r = Math.max(9, Math.min(16, cam.zoom * .3)), L = respawnLeft(q);
            ctx.fillStyle = 'rgba(14,16,19,.8)'; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
            ctx.strokeStyle = 'rgba(255,255,255,.12)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, y, r - 2, 0, Math.PI * 2); ctx.stroke();
            if (L.frac != null) { ctx.strokeStyle = 'var(--good)'; ctx.strokeStyle = '#7CD992'; ctx.beginPath(); ctx.arc(x, y, r - 2, -Math.PI / 2, -Math.PI / 2 + L.frac * Math.PI * 2); ctx.stroke(); }
            ctx.fillStyle = '#ECE9E4'; ctx.font = `600 ${Math.max(8, Math.min(11, r * .7))}px 'JetBrains Mono', monospace`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText(L.text.replace('down ', ''), x, y + 0.5);
        }
    }
}


// ---------- Wiki links ----------
// flatmmo.wiki page names don't always match the game's internal names, so links use the wiki's search: it goes
// straight to the page when one matches, and shows search results otherwise.
const wikiUrl = name => `https://flatmmo.wiki/index.php?title=Special:Search&go=Go&search=${encodeURIComponent(titleCase(String(name).replace(/_/g, ' ')))}`;
// resources and other useful objects can be pointed at / clicked (fences, flowers and the like can't)
function objectHovers(scene) {
    if (cam.zoom < 10) return;
    for (const { map, o } of scene) {
        const objs = objsFor(map); if (!objs || !o) continue;
        if (!inView(o.x - 4, o.y - 4, WORLD.mapW + 8, WORLD.mapH + 8)) continue;
        for (const ob of objs) {
            if (SKIP_OBJ.test(ob.f) || !tagsFor(ob.f)) continue;
            const im = img(`${IMG_BASE}objects/${ob.f}1_lower.png`) || img(`${IMG_BASE}objects/${ob.f}1_upper.png`);
            const w = im ? im.naturalWidth / PX_PER_TILE : 1, h = im ? im.naturalHeight / PX_PER_TILE : 1;
            hoverBox(o.x + ob.x, o.y + ob.y, w, h, { kind: 'obj', ob, map });
        }
    }
}
// A clickable card for NPCs and objects: same info as the hover card, plus "wiki" and "route here".
let cardOpen = null;
function openCard(t, x, y) {
    cardOpen = t;
    const name = t.kind === 'npc' ? (t.e.name) : prettyObj(t.ob.f);
    const target = t.kind === 'npc' ? { kind: 'npc', name: t.e.label || titleCase(t.e.name), map: t.map, pts: [{ x: Math.floor(t.e.x), y: Math.floor(t.e.y), npc: true }] }
        : { kind: 'obj', name: titleCase(prettyObj(t.ob.f)), map: t.map, pts: [{ x: t.ob.x, y: t.ob.y, f: t.ob.f }] };
    tipEl.innerHTML = tipHtml(t) + `<div class="tip-a"><a href="${wikiUrl(name)}" target="_blank" rel="noopener">wiki ↗</a><button type="button" data-r>route here</button></div>`;
    tipEl.classList.add('card'); tipEl.hidden = false; placeTip(x, y);
    tipEl.querySelector('[data-r]').onclick = () => { routeTo(target); closeCard(); };
}
function closeCard() { if (!cardOpen) return; cardOpen = null; tipEl.classList.remove('card'); tipEl.hidden = true; tipKey = ''; }
addEventListener('keydown', e => { if (e.key === 'Escape') closeCard(); });


// ---------- Install as an app ----------
// manifest.webmanifest + sw.js let phones and Chrome add the map to the home screen, opening full-screen like an app.
// Where the browser allows it, an "install app" button appears; elsewhere use the browser's own menu
// (iPhone: Share → Add to Home Screen).
if ('serviceWorker' in navigator && !DEMO && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {});
let installPrompt = null;
// the button shows in every normal browser tab (hidden only inside the installed app): it installs straight away
// where the browser offers it, and otherwise says how to do it in this browser
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
if (!standalone()) $('installApp').hidden = false;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; if (!standalone()) $('installApp').hidden = false; });
addEventListener('appinstalled', () => { installPrompt = null; alertNow('Installed', 'Open the live map from your apps or home screen.', null, true, 5000); });
$('installApp').onclick = async () => {
    if (installPrompt) { installPrompt.prompt(); await installPrompt.userChoice.catch(() => {}); installPrompt = null; return; }
    const ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    const how = ios ? 'Tap the Share button, then "Add to Home Screen".'
        : /Firefox/.test(ua) ? (/Android/.test(ua) ? 'Open the ⋮ menu and choose "Install".' : 'Firefox on a computer can\'t install sites as apps. Open this page in Chrome or Edge to install it.')
        : /Edg\//.test(ua) ? 'Use the install icon at the right of the address bar, or ⋯ menu → Apps → Install this site as an app. If it says it\'s already installed, open it from your apps.'
        : /Safari/.test(ua) && !/Chrome|Chromium/.test(ua) ? 'In Safari choose File → Add to Dock (macOS Sonoma or later).'
        : 'Use the install icon at the right of the address bar, or ⋮ menu → Cast, save and share → Install page as app. If there\'s no install option it\'s already installed: open it from your apps (chrome://apps).';
    alertNow('Install the live map', how, null, true, 12000);
};


// ---------- Admin: editing the map by hand ----------
// layout/moves/<map> = { dx, dy } (map steps), layout/names/<map> = "Desert Temple", layout/hidden/<map> = true,
// layout/doors/<from>/<to> = "fx|fy|tx|ty". Only admins can write these (rules); everyone sees them. On this page the
// "edit" button appears only in a browser the admin page has confirmed as an admin (same login, same site).
function setLayout(v) {
    v = v || {};
    layoutMoves = new Map(Object.entries(v.moves || {}).map(([k, q]) => [k, [+q.dx || 0, +q.dy || 0]]));
    layoutNames = new Map(Object.entries(v.names || {}).map(([k, q]) => [k, String(q)]));
    layoutHidden = new Set(Object.keys(v.hidden || {}).filter(k => v.hidden[k] === true));
    layoutDoors = v.doors || {};
    layoutObjs = new Map(); layoutVer++;
    for (const [map, files] of Object.entries(v.objects || {})) {
        const t = new Map();
        for (const [k, s] of Object.entries(files || {})) if (typeof s === 'string') t.set(k, s === 'x' ? 'x' : new Set(s.split(',').filter(Boolean)));
        layoutObjs.set(map, t);
    }
    layoutMobs = new Map();
    for (const [map, types] of Object.entries(v.mobs || {})) {
        const t = new Map();
        for (const [name, s] of Object.entries(types || {})) {
            if (s === 'x') t.set(name, 'x');
            else if (typeof s === 'string') t.set(name, s.split(',').filter(Boolean).map(q => { const [x, y] = q.split('.').map(Number); return { x, y }; }).filter(p => Number.isFinite(p.x) && Number.isFinite(p.y)));
        }
        layoutMobs.set(map, t);
    }
    placeIndexAt = 0;
    layoutSurface = new Map(Object.entries(v.surface || {}).filter(([, q]) => typeof q === 'boolean' || (typeof q === 'string' && /^(L\d{1,2}|Pm\d+_\d+(_\w+)?)$/.test(q))));
    learnedCache.clear(); computeLadderDepth.sig = null;
    setLinks(lastLinksVal);   // re-sort every map: where an admin put things may have changed
    rebuildRegions();
    queueMicrotask(() => { for (const p of players.values()) { const q = toSpace(p.data.map, p.data.x, p.data.y); p.from = { ...q }; p.to = { ...q }; p.disp = { ...q }; p.trail = []; } });
    renderEdit();
}
let editMode = false, editSel = null, editStep = null, editHover = null, editHoverTile = null;
let editMob = null;
let editObj = null;   // { map, f, x, y }: a map object being hidden   // { map, name, i }: a remembered mob spot being edited
async function checkAdmin() {
    let flag = null; try { flag = localStorage.getItem('dsLiveMap_admin'); } catch (e) { /* no storage */ }
    if (!flag || !fb) return;
    try {
        const authMod = await import(`https://www.gstatic.com/firebasejs/${fb.V}/firebase-auth.js`);
        const auth = authMod.getAuth(fb.app);
        if (C.authEmulator) authMod.connectAuthEmulator(auth, C.authEmulator, { disableWarnings: true });
        const user = await new Promise(res => { const off = authMod.onAuthStateChanged(auth, u => { off(); res(u); }); });
        if (!user) return;
        if ((await fb.get(fb.ref(fb.db, 'admins/' + user.uid))).val() === true) $('editBtn').hidden = false;
    } catch (e) { /* not an admin here */ }
}
function mapAt(x, y) {
    const wx = (x - W / 2) / cam.zoom + cam.x, wy = (y - H / 2) / cam.zoom + cam.y;
    const scene = isArea(viewSpace) ? placedMaps(viewSpace) : [{ map: viewSpace, o: { x: 0, y: 0 } }];
    for (let i = scene.length - 1; i >= 0; i--) {
        const q = scene[i]; if (!q.o) continue;
        const mi = getMapImage(q.map), w = mi.ok ? mi.w : WORLD.mapW, h = mi.ok ? mi.h : WORLD.mapH;
        if (wx >= q.o.x && wx < q.o.x + w && wy >= q.o.y && wy < q.o.y + h) return { map: q.map, tx: Math.floor(wx - q.o.x), ty: Math.floor(wy - q.o.y), o: q.o, w, h };
    }
    return null;
}
async function saveLayout(updates, msg) {
    try { await fb.update(fb.ref(fb.db), updates); alertNow(msg, 'Saved for everyone.', null, true, 3000); }
    catch (e) { alertNow("Couldn't save", String(e.message || e), null, true, 6000); }
}
// ---- mobs in edit mode ----
function mobAt(hit) {   // the remembered mob spot under a tile (its picture may be taller/wider than one tile)
    if (!hit) return null;
    for (const m of mobsFor(hit.map)) {
        const im = img(`${IMG_BASE}npcs/${m.name}_stand1.png`);
        const w = im ? Math.max(1, Math.round(im.naturalWidth / PX_PER_TILE)) : 1, h = im ? Math.max(1, Math.round(im.naturalHeight / PX_PER_TILE)) : 1;
        const i = m.pts.findIndex(p => hit.tx >= p.x && hit.tx < p.x + w && hit.ty > p.y - h && hit.ty <= p.y);
        if (i >= 0) return { map: hit.map, name: m.name, i };
    }
    return null;
}
const mobSel = () => editMob && mobsFor(editMob.map).find(m => m.name === editMob.name);
const ptsStr = pts => pts.slice(0, 20).map(p => p.x + '.' + p.y).join(',');
function saveMobPts(pts, msg) {
    const key = `layout/mobs/${keyFor(editMob.map)}/${keyFor(editMob.name)}`;
    saveLayout({ [key]: pts.length ? ptsStr(pts) : 'x' }, msg);
}
function moveMob(dx, dy) {
    const m = mobSel(); if (!m || !m.pts[editMob.i]) return;
    const pts = m.pts.map((p, j) => j === editMob.i ? { x: p.x + dx, y: p.y + dy } : p);
    saveMobPts(pts, 'Mob moved');
}
function renderMobEdit() {
    const m = mobSel();
    if (!m) { editMob = null; return renderEdit(); }
    const p = m.pts[editMob.i] || m.pts[0], ed = layoutMobs.get(editMob.map), mine = ed && ed.has(editMob.name);
    $('editBody').innerHTML = `<div class="ed-id"><b>${esc(m.label || titleCase(m.name))}</b> <span class="al-k">${esc(m.name)} · ${esc(placeLabel(editMob.map))}${mine ? ' · edited by you' : ''}</span></div>
        <div class="al-k">spot ${editMob.i + 1} of ${m.pts.length} at (${p.x}, ${p.y})</div>
        <div class="ed-row"><span class="al-k">nudge</span><button data-mm="-1,0">←</button><button data-mm="0,-1">↑</button><button data-mm="0,1">↓</button><button data-mm="1,0">→</button><button id="emMove">move this spot…</button></div>
        <div class="ed-row"><button id="emDelSpot" class="danger">delete this spot</button><button id="emDelAll" class="danger">delete it from this map</button>${mine ? '<button id="emReset">reset</button>' : ''}</div>
        ${editStep && editStep.kind === 'mob' ? `<div class="ed-step">Click where this ${esc(m.label || titleCase(m.name))} should stand, on the same map. (Esc cancels)</div>` : ''}
        <div class="al-k" style="margin-top:6px">Arrow keys nudge it, Delete removes the spot. Your edits always win over what players' scripts record. Reset goes back to what they recorded.</div>`;
    for (const b of $('editBody').querySelectorAll('[data-mm]')) b.onclick = () => { const [dx, dy] = b.dataset.mm.split(',').map(Number); moveMob(dx, dy); };
    $('emMove').onclick = () => { editStep = { kind: 'mob' }; renderMobEdit(); };
    $('emDelSpot').onclick = () => { const pts = m.pts.filter((q, j) => j !== editMob.i); saveMobPts(pts, pts.length ? 'Spot deleted' : `${m.label || m.name} removed here`); editMob.i = 0; if (!pts.length) editMob = null; };
    $('emDelAll').onclick = () => { if (!confirm(`Remove ${m.label || m.name} from ${placeLabel(editMob.map)} for everyone?`)) return; saveLayout({ [`layout/mobs/${keyFor(editMob.map)}/${keyFor(editMob.name)}`]: 'x' }, `${m.label || m.name} removed here`); editMob = null; };
    if ($('emReset')) $('emReset').onclick = () => saveLayout({ [`layout/mobs/${keyFor(editMob.map)}/${keyFor(editMob.name)}`]: null }, 'Back to what players recorded');
}
function objAt(hit) {   // the smallest object picture covering the clicked tile
    if (!hit) return null;
    let best = null, bestA = Infinity;
    for (const ob of objsFor(hit.map) || []) {
        const im = img(`${IMG_BASE}objects/${ob.f}1_lower.png`) || img(`${IMG_BASE}objects/${ob.f}1_upper.png`);
        const w = im ? Math.max(1, Math.round(im.naturalWidth / PX_PER_TILE)) : 1, h = im ? Math.max(1, Math.round(im.naturalHeight / PX_PER_TILE)) : 1;
        if (hit.tx >= ob.x && hit.tx < ob.x + w && hit.ty >= ob.y && hit.ty < ob.y + h && w * h < bestA) { best = { map: hit.map, f: ob.f, x: ob.x, y: ob.y, w, h }; bestA = w * h; }
    }
    return best;
}
function renderObjEdit() {
    const o = editObj, k = objKey(o.f), here = (layoutObjs.get(o.map) || new Map()).get(k), every = (layoutObjs.get('all') || new Map()).get(k);
    const count = (objectsByMap.get(o.map) || []).filter(q => q.f === o.f).length;
    $('editBody').innerHTML = `<div class="ed-id"><b>${esc(titleCase(String(o.f).replace(/_/g, ' ')))}</b> <span class="al-k">${esc(o.f)} at (${o.x}, ${o.y}) · ${esc(placeLabel(o.map))}</span></div>
        <div class="ed-row"><button id="eoOne" class="danger">hide this one</button>${count > 1 ? `<button id="eoMap" class="danger">hide all ${count} on this map</button>` : ''}<button id="eoAll" class="danger">hide everywhere</button></div>
        <div class="ed-row">${here || every ? '<button id="eoReset">show again</button>' : ''}<button id="eoBack">back to the map</button></div>
        <div class="al-k" style="margin-top:6px">For things players' scripts saved that aren't really there, like a boss's fire. Hidden ones stay hidden even when scripts save them again.</div>`;
    const path = m => `layout/objects/${m}/${k}`;
    $('eoOne').onclick = () => {
        const cur = here instanceof Set ? [...here] : [];
        if (!cur.includes(o.x + '.' + o.y)) cur.push(o.x + '.' + o.y);
        saveLayout({ [path(keyFor(o.map))]: cur.slice(-50).join(',') }, 'Hidden'); editObj = null; renderEdit();
    };
    if ($('eoMap')) $('eoMap').onclick = () => { saveLayout({ [path(keyFor(o.map))]: 'x' }, `All ${o.f} hidden here`); editObj = null; renderEdit(); };
    $('eoAll').onclick = () => { if (!confirm(`Hide every "${o.f}" on every map, for everyone?`)) return; saveLayout({ [path('all')]: 'x' }, `${o.f} hidden everywhere`); editObj = null; renderEdit(); };
    if ($('eoReset')) $('eoReset').onclick = () => { saveLayout({ [path(keyFor(o.map))]: null, [path('all')]: null }, 'Shown again'); editObj = null; renderEdit(); };
    $('eoBack').onclick = () => { editObj = null; renderEdit(); };
}
function blockOf(map) { const r = regions.find(q => q.id === regionOf.get(map)); return r ? r.maps : [map]; }
function moveSel(dx, dy, block) {
    if (!editSel) return;
    const maps = block ? blockOf(editSel) : [editSel], up = {};
    for (const m of maps) { const [cx, cy] = layoutMoves.get(m) || [0, 0], nx = cx + dx, ny = cy + dy; up[`layout/moves/${keyFor(m)}`] = nx || ny ? { dx: nx, dy: ny } : null; }
    saveLayout(up, block ? `Moved ${maps.length} maps` : 'Moved ' + editSel);
}
function renderEdit() {
    const el = $('editPanel');
    if (!editMode) { el.hidden = true; return; }
    el.hidden = false;
    const hiddenList = [...layoutHidden].sort();
    if (editMob) { renderMobEdit(); $('editHidden').innerHTML = ''; return; }
    if (editObj) { renderObjEdit(); $('editHidden').innerHTML = ''; return; }
    const step = !editStep ? '' : editStep.kind === 'obj' ? `Click an object on ${editSel} (the smallest one under the mouse is picked). (Esc cancels)` : editStep.kind === 'area'
        ? (editStep.first ? `Now click the opposite corner of the door (or the same tile again for a 1-tile door). (Esc cancels)` : `Click one corner of the door on ${editStep.door ? editStep.door.a : editSel}. (Esc cancels)`)
        : `Door from (${editStep.fx}, ${editStep.fy})${(editStep.w || 1) > 1 || (editStep.h || 1) > 1 ? `, ${editStep.w}×${editStep.h}` : ''}: now click where it comes out, on any map. Use the dropdown or doors to get there. (Esc cancels)`;
    if (!editSel) {
        $('editBody').innerHTML = step ? `<div class="ed-step">${esc(step)}</div>` : `<div class="al-k">Click a map to edit it, a door (outlined) to edit the door, or a faded mob to move or delete it.</div>`;
    } else {
        const [mx, my] = layoutMoves.get(editSel) || [0, 0], n = blockOf(editSel).length;
        $('editBody').innerHTML = `<div class="ed-id"><b>${esc(editSel)}</b> <span class="al-k">${esc(placeLabel(editSel))}${mx || my ? ` · moved ${mx}, ${my}` : ''}</span></div>
            <form id="edName" class="al-add"><input id="edNameIn" placeholder="name shown on the map" maxlength="40" value="${esc(layoutNames.get(editSel) || '')}"><button type="submit">rename</button></form>
            <div class="ed-row"><span class="al-k">move</span><button data-mv="-1,0">←</button><button data-mv="0,1">↑</button><button data-mv="0,-1">↓</button><button data-mv="1,0">→</button>
              <label class="al-o" style="margin:0"><input type="checkbox" id="edBlock"> whole block (${n})</label></div>
            <div class="ed-row"><button id="edObj">pick an object…</button><span class="al-k">to hide junk like a boss's fire</span></div>
            <div class="ed-row"><button id="edDoor">add door from here</button><button id="edHide" class="danger">hide map</button><button id="edReset">reset</button></div>
            ${PARENT_RE.test(editSel) ? (() => {
                const L = layerOf(editSel), put = layoutSurface.get(editSel), mine = layoutSurface.has(editSel) ? ' (set by you)' : offLayer.has(editSel) ? ' (it would cover another area on its layer)' : '';
                const zid = zoneOf.get(editSel), zn = zid && zones.find(z => z.id === zid);
                const state = L ? `on ${layerLabel(L)}` : surfaceNamed.has(editSel) ? 'on the surface' : zn ? `in ${zoneName(zn)}` : 'its own view';
                const cur = put === true ? 'S' : put === false ? 'O' : typeof put === 'string' ? put : '';
                const layers = [...new Set([...layersKnown(), '1', '2', '3'].map(x => parseInt(x)).filter(Number.isFinite))].sort((p, q) => p - q);
                const places = zones.filter(z => !z.maps.includes(editSel)).sort((p, q) => zoneName(p).localeCompare(zoneName(q)));
                const opt = (v, t) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`;
                return `<div class="ed-row"><span class="al-k">${esc(state + mine)}</span></div>
                    <div class="ed-row"><span class="al-k">put it in</span><select id="edPut">${opt('', 'automatic')}${opt('S', 'the surface')}${opt('O', 'its own place')}
                        <optgroup label="Underground">${layers.map(n => opt('L' + n, 'Layer ' + n)).join('')}</optgroup>
                        <optgroup label="A place">${places.map(z => opt('P' + z.maps[0], zoneName(z))).join('')}</optgroup></select><button id="edPutGo">save</button></div>`;
            })() : ''}
            ${step ? `<div class="ed-step">${esc(step)}</div>` : ''}
            <div class="al-k" style="margin-top:6px">Arrow keys move the map (Shift: whole block). Click a door (outlined) to change where it leads, redraw it or delete it.</div>`;
        $('edName').onsubmit = e => { e.preventDefault(); const v = $('edNameIn').value.trim().slice(0, 40); saveLayout({ [`layout/names/${keyFor(editSel)}`]: v || null }, v ? 'Renamed' : 'Name removed'); };
        for (const b of el.querySelectorAll('[data-mv]')) b.onclick = () => { const [dx, dy] = b.dataset.mv.split(',').map(Number); moveSel(dx, WORLD.yUp ? dy : -dy, $('edBlock').checked); };
        $('edDoor').onclick = () => { editStep = { kind: 'area', door: null }; renderEdit(); };
        $('edObj').onclick = () => { editStep = { kind: 'obj' }; renderEdit(); };
        $('edHide').onclick = () => { if (confirm(`Hide ${editSel} from the map for everyone?`)) { saveLayout({ [`layout/hidden/${keyFor(editSel)}`]: true }, 'Hidden ' + editSel); editSel = null; } };
        if ($('edPutGo')) $('edPutGo').onclick = () => {
            const v = $('edPut').value, key = `layout/surface/${keyFor(editSel)}`;
            const val = v === '' ? null : v === 'S' ? true : v === 'O' ? false : v;
            saveLayout({ [key]: val }, v === '' ? 'Back to automatic' : `Put in ${$('edPut').selectedOptions[0].textContent}`);
        };
        $('edReset').onclick = () => { if (confirm(`Undo your moves and name for ${editSel}?`)) saveLayout({ [`layout/moves/${keyFor(editSel)}`]: null, [`layout/names/${keyFor(editSel)}`]: null }, 'Reset ' + editSel); };
    }
    $('editHidden').innerHTML = hiddenList.length ? '<div class="al-s">Hidden maps</div>' + hiddenList.map(m => `<span class="chip">${esc(m)}<button type="button" data-unhide="${esc(m)}" title="Show again">×</button></span>`).join(' ') : '';
    for (const b of el.querySelectorAll('[data-unhide]')) b.onclick = () => saveLayout({ [`layout/hidden/${keyFor(b.dataset.unhide)}`]: null }, 'Shown again');
}
function doorValue(fx, fy, tx, ty, w, h) { return `${fx}|${fy}|${tx}|${ty}` + ((w || 1) > 1 || (h || 1) > 1 ? `|${Math.min(w, 99)}|${Math.min(h, 99)}` : ''); }
function editTap(x, y) {
    const hit = mapAt(x, y);
    if (editStep && editStep.kind === 'area') {   // two clicks: opposite corners of the door (the same tile twice = one tile)
        const onMap = editStep.door ? editStep.door.a : editSel;
        if (!hit || hit.map !== onMap) { alertNow('Click on ' + onMap, 'The door area has to be on that map.', null, true, 3000); return; }
        if (!editStep.first) { editStep.first = [hit.tx, hit.ty]; renderEdit(); return; }
        const [ax, ay] = editStep.first, fx = Math.min(ax, hit.tx), fy = Math.min(ay, hit.ty), w = Math.abs(ax - hit.tx) + 1, h = Math.abs(ay - hit.ty) + 1;
        const d = editStep.door;
        if (d && d.b) {   // redraw an existing door: keep where it leads
            editStep = null;
            saveLayout({ [`layout/doors/${keyFor(d.a)}/${keyFor(d.b)}`]: doorValue(fx, fy, d.admin ? d.tx : d.tx, d.ty, w, h) }, 'Door area changed');
        } else editStep = { kind: 'to', a: onMap, fx, fy, w, h, replace: null };
        renderEdit(); return;
    }
    if (editStep && editStep.kind === 'to') {
        if (!hit) return;
        if (hit.map === editStep.a) { alertNow('Pick another map', 'A door goes from one map to another.', null, true, 3000); return; }
        const s = editStep; editStep = null;
        const up = { [`layout/doors/${keyFor(s.a)}/${keyFor(hit.map)}`]: doorValue(s.fx, s.fy, hit.tx, hit.ty, s.w, s.h) };
        if (s.replace && s.replace.b !== hit.map) { up[`world/links/${keyFor(s.a)}/${keyFor(s.replace.b)}`] = null; up[`layout/doors/${keyFor(s.a)}/${keyFor(s.replace.b)}`] = null; }
        saveLayout(up, `Door: ${placeLabel(s.a)} → ${placeLabel(hit.map)}`);
        renderEdit(); return;
    }
    if (editStep && editStep.kind === 'mob') {
        const m = mobSel(); editStep = null;
        if (!m || !hit || hit.map !== editMob.map) { alertNow('Click on ' + placeLabel(editMob.map), 'A mob spot stays on its own map.', null, true, 3000); renderEdit(); return; }
        saveMobPts(m.pts.map((p, j) => j === editMob.i ? { x: hit.tx, y: hit.ty } : p), 'Mob moved');
        renderEdit(); return;
    }
    if (editStep && editStep.kind === 'obj') {
        const ob = hit && hit.map === editSel && objAt(hit);
        if (!ob) { alertNow('No object there', 'Click an object on ' + editSel + ', or press Esc.', null, true, 3000); return; }
        editStep = null; editObj = ob; renderEdit(); return;
    }
    const mob = showMobs && mobAt(hit);
    if (mob) { editMob = mob; editObj = null; editSel = null; renderEdit(); return; }
    const door = doorAt(x, y); if (door) return openDoorCard(door, x, y);
    editMob = null; editObj = null; editSel = hit ? hit.map : null; renderEdit();
}
function drawEdit(scene) {
    if (!editMode) return;
    const box = (map, dash, col, lw) => {
        const q = scene.find(s => s.map === map); if (!q || !q.o) return;
        const mi = getMapImage(map), w = mi.ok ? mi.w : WORLD.mapW, h = mi.ok ? mi.h : WORLD.mapH;
        const [x0, y0] = toScreen(q.o.x, q.o.y), [x1, y1] = toScreen(q.o.x + w, q.o.y + h);
        ctx.setLineDash(dash); ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.strokeRect(x0 + 1, y0 + 1, x1 - x0 - 2, y1 - y0 - 2); ctx.setLineDash([]);
        if (dash.length === 0 && cam.zoom >= 3) { ctx.font = SUB_FONT; ctx.textAlign = 'left'; ctx.textBaseline = 'top'; const t = map, tw = ctx.measureText(t).width + 10; ctx.fillStyle = 'rgba(14,16,19,.85)'; roundRect(x0 + 6, y0 + 6, tw, 16, 5); ctx.fill(); ctx.fillStyle = col; ctx.fillText(t, x0 + 11, y0 + 8); }
    };
    if (editHover && editHover !== editSel) box(editHover, [6, 5], 'rgba(232,163,61,.6)', 1.5);
    if (editSel) box(editSel, [], ACCENT, 3);
    if (editObj) {
        const q = scene.find(s => s.map === editObj.map);
        if (q && q.o) { const [x0, y0] = toScreen(q.o.x + editObj.x, q.o.y + editObj.y), [x1, y1] = toScreen(q.o.x + editObj.x + editObj.w, q.o.y + editObj.y + editObj.h); ctx.strokeStyle = '#e0605a'; ctx.lineWidth = 2.5; ctx.strokeRect(x0, y0, x1 - x0, y1 - y0); }
    }
    const m = mobSel();
    if (m && m.pts[editMob.i]) {
        const q = scene.find(s => s.map === editMob.map);
        if (q && q.o) {
            const p = m.pts[editMob.i], [x0, y0] = toScreen(q.o.x + p.x, q.o.y + p.y), [x1, y1] = toScreen(q.o.x + p.x + 1, q.o.y + p.y + 1);
            ctx.strokeStyle = ACCENT; ctx.lineWidth = 2.5; ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
            if (editStep && editStep.kind === 'mob' && editHoverTile && editHoverTile.map === editMob.map) {
                const [a0, b0] = toScreen(q.o.x + editHoverTile.tx, q.o.y + editHoverTile.ty), [a1, b1] = toScreen(q.o.x + editHoverTile.tx + 1, q.o.y + editHoverTile.ty + 1);
                ctx.setLineDash([5, 4]); ctx.strokeRect(a0, b0, a1 - a0, b1 - b0); ctx.setLineDash([]);
            }
        }
    }
    const rect = (map, fx, fy, w, h, fill) => {
        const q = scene.find(s => s.map === map); if (!q || !q.o) return;
        const [x0, y0] = toScreen(q.o.x + fx, q.o.y + fy), [x1, y1] = toScreen(q.o.x + fx + w, q.o.y + fy + h);
        ctx.fillStyle = fill; ctx.fillRect(x0, y0, x1 - x0, y1 - y0); ctx.strokeStyle = ACCENT; ctx.lineWidth = 2; ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
    };
    if (editStep && editStep.kind === 'to') rect(editStep.a, editStep.fx, editStep.fy, editStep.w || 1, editStep.h || 1, 'rgba(232,163,61,.3)');   // the door being linked
    if (editStep && editStep.kind === 'area' && editStep.first) {   // the area so far, up to the tile under the mouse
        const onMap = editStep.door ? editStep.door.a : editSel, [ax, ay] = editStep.first;
        const [bx, by] = editHoverTile && editHoverTile.map === onMap ? [editHoverTile.tx, editHoverTile.ty] : [ax, ay];
        rect(onMap, Math.min(ax, bx), Math.min(ay, by), Math.abs(ax - bx) + 1, Math.abs(ay - by) + 1, 'rgba(232,163,61,.25)');
    }
}
$('editBtn').onclick = () => {
    editMode = !editMode; editStep = null;
    $('editBtn').classList.toggle('on', editMode);
    if (editMode) stopFollow();
    renderEdit();
};
$('editClose').onclick = () => { editMode = false; editStep = null; editMob = null; editObj = null; $('editBtn').classList.remove('on'); renderEdit(); };
addEventListener('keydown', e => {
    if (!editMode || /INPUT|TEXTAREA/.test((document.activeElement || {}).tagName || '')) return;
    if (e.key === 'Escape' && editStep) { editStep = null; renderEdit(); return; }
    const k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    if (k && editMob) { e.preventDefault(); moveMob(k[0], -k[1]); return; }   // tile rows go down the screen
    if ((e.key === 'Delete' || e.key === 'Backspace') && editMob) { e.preventDefault(); const d = $('emDelSpot'); if (d) d.click(); return; }
    if (k && editSel) { e.preventDefault(); moveSel(k[0], WORLD.yUp ? k[1] : -k[1], e.shiftKey); }
});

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
// trails: all (followed one bright, others faint) -> one (only the followed player) -> off
const TRAIL_MODES = ['all', 'one', 'off'];
let trailMode = 'all';
try { if (TRAIL_MODES.includes(localStorage.getItem('dsLiveMap_trails'))) trailMode = localStorage.getItem('dsLiveMap_trails'); } catch (e) { /* storage may be blocked */ }
const trailsBtn = $('trails');
function showTrailMode() { trailsBtn.textContent = 'trails · ' + trailMode; trailsBtn.classList.toggle('on', trailMode !== 'off'); }
trailsBtn.onclick = () => {
    trailMode = TRAIL_MODES[(TRAIL_MODES.indexOf(trailMode) + 1) % TRAIL_MODES.length];
    try { localStorage.setItem('dsLiveMap_trails', trailMode); } catch (e) { /* fine */ }
    showTrailMode();
};
showTrailMode();
const mobsBtn = $('mobsBtn');
mobsBtn.title = 'Show mobs and NPCs: live ones, and faded where they\'re usually found';
mobsBtn.classList.toggle('on', showMobs);
mobsBtn.onclick = () => { showMobs = !showMobs; mobsBtn.classList.toggle('on', showMobs); try { localStorage.setItem('dsLiveMap_mobs', showMobs ? '1' : '0'); } catch {} if (showMobs) loadMobs(true); };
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
    for (const z of [...zones].sort((a, b) => zoneName(a).localeCompare(zoneName(b)))) opts.push(opt(z.id, zoneName(z), count(p => p.space === z.id)));
    const known = isArea(viewSpace);
    const sel = selected && players.get(selected);
    const here = sel && sel.space === viewSpace ? placeName(sel.data) : destName(viewSpace);
    const html = (known ? '' : `<option value="" selected>${esc(here)}</option>`) + opts.join('');
    if (regionSel.dataset.html !== html) { regionSel.innerHTML = html; regionSel.dataset.html = html; }
    // the compact menu that replaces the long dropdown: surface areas, underground layers as small buttons, places as a grid
    const cur = regionSel.selectedOptions[0];
    viewBtn.textContent = (cur ? cur.textContent : 'Surface').replace(/^Town:\s*/, '');
    const nice = s => String(s).replace(/^Town:\s*/, '');
    const menu = {
        surface: regions.map(r => ({ id: r.id, label: regions.length > 1 ? regionName(r) : 'Surface', n: count(p => p.space === r.id || (!isArea(p.space) && regionNear(parentMap(p.data.map)) === r.id)) })),
        under: layersKnown().map(L => { const m = /^(\d+)\s*(.*)$/.exec(L) || [, L, '']; return { id: 'U:' + L, label: m[2] ? titleCase(m[2]) + ' ' + m[1] : m[1], title: layerLabel(L), n: count(p => p.space === 'U:' + L) }; }),
        places: [...zones].sort((p, q) => nice(zoneName(p)).localeCompare(nice(zoneName(q)))).map(z => ({ id: z.id, label: nice(zoneName(z)), group: placeGroup(z), n: count(p => p.space === z.id) })),
    };
    const seenLabel = {};   // two areas with the same name: "Volcano", "Volcano 2"
    for (const it of menu.places) { seenLabel[it.label] = (seenLabel[it.label] || 0) + 1; if (seenLabel[it.label] > 1) it.label += ' ' + seenLabel[it.label]; }
    const sig = JSON.stringify(menu) + viewSpace;
    if (sig !== viewMenu.dataset.sig) { viewMenu.dataset.sig = sig; viewMenuData = menu; if (!viewMenu.hidden) drawViewMenu(); }
}
const viewBtn = $('viewBtn'), viewMenu = $('viewMenu');
let viewMenuData = { surface: [], under: [], places: [] };
const VM_OPEN_KEY = 'dsLiveMap_menuOpen';
let vmOpen = (() => { try { return new Set(JSON.parse(localStorage.getItem(VM_OPEN_KEY) || '[]')); } catch { return new Set(); } })();
function drawViewMenu() {
    const q = (($('vmFilter') || {}).value || '').trim().toLowerCase();
    const scroll = viewMenu.scrollTop;
    const item = (it, cls) => `<button type="button" class="${cls}${it.id === viewSpace ? ' on' : ''}" data-view="${esc(it.id)}" title="${esc(it.title || it.label)}">${esc(it.label)}${it.n ? `<span class="vm-n">${it.n}</span>` : ''}</button>`;
    const D = viewMenuData, all = [...D.surface, ...D.under, ...D.places];
    let html = '';
    // where people are right now, so you rarely need to dig
    const busy = all.filter(it => it.n > 0 && !(D.surface.length === 1 && it === D.surface[0])).sort((x, y) => y.n - x.n);
    if (busy.length && !q) html += `<div class="vm-s">Players now</div><div class="vm-chips">${busy.slice(0, 8).map(it => item(it, 'vm-chip vm-busy')).join('')}</div>`;
    html += `<div class="vm-s">Surface</div><div class="${D.surface.length > 3 ? 'vm-grid' : 'vm-list'}">${D.surface.map(it => item(it, D.surface.length > 3 ? 'vm-cell' : 'vm-row')).join('')}</div>`;
    if (D.under.length) html += `<div class="vm-s">Underground</div><div class="vm-chips">${D.under.map(it => item(it, 'vm-chip')).join('')}</div>`;
    if (D.places.length) {
        html += `<div class="vm-s">Places <span class="vm-total">${D.places.length}</span>${D.places.length > 8 ? `<input id="vmFilter" placeholder="filter places…" autocomplete="off" spellcheck="false" value="${esc(q)}">` : ''}</div>`;
        if (q) {
            const hits = D.places.filter(it => it.label.toLowerCase().includes(q) || it.group.toLowerCase().includes(q));
            html += `<div class="vm-grid">${hits.map(it => item(it, 'vm-cell')).join('') || '<span class="vm-none">no match</span>'}</div>`;
        } else if (D.places.length <= 12) {
            html += `<div class="vm-grid">${D.places.map(it => item(it, 'vm-cell')).join('')}</div>`;
        } else {
            // folded groups by the surface area they're in; the one you're looking at opens by itself
            const groups = new Map();
            for (const it of D.places) { if (!groups.has(it.group)) groups.set(it.group, []); groups.get(it.group).push(it); }
            const rank = g => { const i = REGION_ORDER.indexOf(g); return g === 'Elsewhere' ? 1e9 : i < 0 ? 1e6 : i; };   // the wiki's order
            const names = [...groups.keys()].sort((x, y) => rank(x) - rank(y) || x.localeCompare(y));
            for (const g of names) {
                const list = groups.get(g).sort((x, y) => (y.n > 0) - (x.n > 0) || x.label.localeCompare(y.label));
                const open = vmOpen.has(g) || list.some(it => it.id === viewSpace);
                const n = list.reduce((s, it) => s + it.n, 0);
                html += `<button type="button" class="vm-g${open ? ' open' : ''}" data-group="${esc(g)}"><span>${esc(g)}</span><span class="vm-gc">${list.length}</span>${n ? `<span class="vm-n">${n}</span>` : ''}</button>`;
                if (open) html += `<div class="vm-grid vm-sub">${list.map(it => item(it, 'vm-cell')).join('')}</div>`;
            }
        }
    }
    viewMenu.innerHTML = html;
    viewMenu.scrollTop = scroll;
    const f = $('vmFilter'); if (f) { f.oninput = () => { drawViewMenu(); const g = $('vmFilter'); g.focus(); g.setSelectionRange(g.value.length, g.value.length); }; }
}
viewBtn.onclick = e => {
    e.stopPropagation(); viewMenu.hidden = !viewMenu.hidden;
    if (!viewMenu.hidden) { drawViewMenu(); const f = $('vmFilter'); if (f && matchMedia('(hover: hover)').matches) f.focus(); }
};
viewMenu.addEventListener('click', e => {
    e.stopPropagation();
    const g = e.target.closest('[data-group]');
    if (g) { const k = g.dataset.group; vmOpen.has(k) ? vmOpen.delete(k) : vmOpen.add(k); try { localStorage.setItem(VM_OPEN_KEY, JSON.stringify([...vmOpen])); } catch {} drawViewMenu(); return; }
    const b = e.target.closest('[data-view]'); if (!b) return;
    viewRegion = b.dataset.view; stopFollow(); fittedFor = null; viewMenu.hidden = true; renderRegions();
});
document.addEventListener('click', () => { viewMenu.hidden = true; });
addEventListener('keydown', e => {
    if (e.key === 'Escape') viewMenu.hidden = true;
    if (e.key === 'Enter' && e.target.id === 'vmFilter') { const b = viewMenu.querySelector('.vm-grid [data-view]'); if (b) b.click(); }
});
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
canvas.addEventListener('pointerleave', () => { mouse.in = false; doorHover = null; });
canvas.addEventListener('pointermove', e => {
    if (e.pointerType === 'mouse') { mouse.x = e.clientX; mouse.y = e.clientY; mouse.in = true; }
    if (editMode && !pointers.size) { const h = mapAt(e.clientX, e.clientY); editHover = h ? h.map : null; editHoverTile = h; }
    if (!pointers.size) { doorHover = e.pointerType === 'mouse' ? doorAt(e.clientX, e.clientY) || null : null; canvas.style.cursor = (tagAt(e.clientX, e.clientY) || doorHover || (hoverAt(e.clientX, e.clientY) || {}).t?.kind === 'player') ? 'pointer' : ''; }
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
    if (e.type === 'pointerup' && drag && !drag.moved && !pinch && pointers.size === 1) { touchTap = e.pointerType !== 'mouse'; tapAt(e.clientX, e.clientY); }
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (!pointers.size) { drag = null; canvas.classList.remove('dragging'); }
};
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);

// a map someone has been to: put it on the surface or its layer for good (no player needs to be there)
const learnedNames = new Set();
function learnMap(map, area) {
    if (!map) return;
    learnedNames.add(map);
    if (area && area !== 'None' && area !== 'n/a' && areaByMap.get(map) !== area) { areaByMap.set(map, area); zoneNameVer++; }
    // only once its picture really exists, so a glitched name (e.g. a half-loaded "m1013_114") never lands on the map
    const mi = getMapImage(map);
    const place = () => {
        if (gridOffset(map)) addGridMaps([map]);
        else if (layerOf(map) && parentMap(map)) knownUnder.add(map);
        else if (isZoneMap(map)) addZoneMap(map);
    };
    if (mi.ok) place(); else mi.img.addEventListener('load', place, { once: true });
}

// ---------- Data sources ----------
let fb = null, heatStarted = false;
async function startFirebase() {
    const V = '10.12.2';
    const app = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
    const d = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-database.js`);
    const fbApp = app.initializeApp(FB), db = d.getDatabase(fbApp);
    fb = { db, app: fbApp, V, ...d };

    d.onValue(d.ref(db, '.info/serverTimeOffset'), s => { serverOffset = s.val() || 0; });
    d.onValue(d.ref(db, '.info/connected'), s => {
        connected = !!s.val(); if (connected) everConnected = true;
        if (mode === 'live') errorText = connected ? null : (players.size ? 'Reconnecting…' : null);
    });

    const recent = d.query(d.ref(db, 'players'), d.orderByChild('t'), d.startAt(Date.now() - HIDE_MIN * 60000));
    const onErr = e => { errorText = "Can't read the map data: " + e.message; };
    d.onChildAdded(recent, s => upsert(s.key, fromFb(s.val())), onErr);
    d.onChildChanged(recent, s => upsert(s.key, fromFb(s.val())), onErr);
    d.onChildRemoved(recent, s => players.delete(s.key), onErr);
    // sprites
    d.onValue(d.ref(db, 'looks'), s => { lookByName.clear(); for (const [k, v] of Object.entries(s.val() || {})) lookByName.set(k, String(v)); });
    // map objects (world/props) and live NPCs / nearby players (world/live) are fetched per map, only for maps on screen:
    // see syncSubs below. (The older world/objects had indoor objects mixed into outdoor maps and is no longer read.)
    // self-learning: every map anyone with the script has visited, with its area name
    d.onValue(d.ref(db, 'world/maps'), s => { for (const [k, v] of Object.entries(s.val() || {})) learnMap(k, v && v.area); computeLadderDepth(); });
    loadMobs(true);
    // doors and map joins players have walked through (only small: a few numbers per door)
    d.onValue(d.ref(db, 'world/links'), s => setLinks(s.val()));
    d.onValue(d.ref(db, 'layout'), s => setLayout(s.val()));
    d.onValue(d.ref(db, 'world/respawnTimes'), s => setRespawnTimes(s.val()));
    d.onValue(d.ref(db, 'hidden'), s => { hiddenNames = new Set(Object.keys(s.val() || {}).map(k => k.toLowerCase())); for (const k of [...players.keys()]) if (hiddenNames.has(k.toLowerCase())) players.delete(k); });
    d.onValue(d.query(d.ref(db, 'world/sightings'), d.orderByChild('t'), d.startAt(Date.now() - SIGHT_KEEP_MS)), s => setSightings(s.val()));
    setInterval(syncSubs, 500);
    if (showHeat) startHeat();
    startSaver();
    checkAdmin();
}

// ---------- Connection saver ----------
// Firebase's free plan allows only 100 open connections at once (each open map tab is one; the game script isn't, it
// sends short one-off requests). So a tab only keeps its live connection while someone is looking at it:
//  - in the background for 30 s, or untouched for an hour: it drops the connection and just checks every 20 s
//    (enough for alerts), and reconnects the moment you come back;
//  - if it can't connect at all (the 100 are taken), it checks every 4 s instead and tries to get a live spot again
//    every 2 minutes.
let mode = 'live', connected = false, everConnected = false, lastInput = Date.now(), hiddenSince = 0, pollTimer = null, busySince = 0;
const HIDDEN_MS = 30000, IDLE_MS = 60 * 60000, BUSY_RETRY_MS = 120000;
function restUrl(path, params = {}) {
    const u = new URL(FB.databaseURL);
    u.pathname = (u.pathname.replace(/\/$/, '') + '/' + path + '.json').replace(/\/\//g, '/');
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    return u.toString();
}
const getJson = async (path, params) => { const r = await fetch(restUrl(path, params)); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
function setMode(m) {
    if (m === mode) return;
    const was = mode; mode = m;
    if (m === 'live') {
        fb.goOnline(fb.db); clearTimeout(pollTimer); pollTimer = null;
        errorText = null;
    } else {
        if (was === 'live') fb.goOffline(fb.db);
        errorText = m === 'busy' ? 'The map is very busy right now, so it updates every few seconds for you.'
            : m === 'idle' ? 'Paused to save space for others. Tap anywhere to carry on.' : null;
        if (!pollTimer) poll();
    }
}
let pollMeta = false;
async function poll() {
    pollTimer = null;
    if (mode === 'live') return;
    try {
        if (!pollMeta) {   // never got these over the live connection: fetch them once
            pollMeta = true;
            const [looks, maps, links, rt, mobs] = await Promise.all([getJson('looks'), getJson('world/maps'), getJson('world/links'), getJson('world/respawnTimes'), getJson('world/mobs')]);
            if (!mobsLoadedAt) setMobs(mobs);
            setRespawnTimes(rt);
            if (!lookByName.size) for (const [k, v] of Object.entries(looks || {})) lookByName.set(k, String(v));
            for (const [k, v] of Object.entries(maps || {})) learnMap(k, v && v.area);
            if (!doorLinks.length) setLinks(links); else computeLadderDepth();
        }
        setSightings(await getJson('world/sightings', { orderBy: '"t"', startAt: String(Date.now() - SIGHT_KEEP_MS) }));
        const v = await getJson('players', { orderBy: '"t"', startAt: String(Date.now() - HIDE_MIN * 60000) });
        const keep = new Set(Object.keys(v || {}));
        for (const [k, d] of Object.entries(v || {})) upsert(k, fromFb(d));
        for (const k of [...players.keys()]) if (!keep.has(k)) players.delete(k);
        if (!document.hidden) for (const map of mapsOnScreen().slice(0, 9)) {   // someone's looking: also NPCs and objects on screen
            const key = keyFor(map);
            const live = await getJson(`world/live/${key}`); if (live) parseLive(map, live); else liveByMap.delete(map);
            if (!objectsByMap.has(map)) { const pr = await getJson(`world/props/${key}`); if (pr) setObjs(map, parseObjects(pr)); }
            setRespawn(map, await getJson(`world/respawn/${key}`));
        }
    } catch (e) { /* try again next round */ }
    if (mode === 'busy' && Date.now() - busySince > BUSY_RETRY_MS) { busySince = Date.now(); everConnected = false; setMode('live'); setTimeout(checkBusy, 12000); return; }
    if (mode !== 'live') pollTimer = setTimeout(poll, document.hidden ? 20000 : mode === 'busy' ? 4000 : 20000);
}
function checkBusy() {   // still no live connection after a while (and the internet is up): the 100 spots are probably taken
    if (mode === 'live' && !connected && navigator.onLine !== false) { busySince = busySince || Date.now(); setMode('busy'); }
}
function startSaver() {
    setTimeout(checkBusy, 12000);
    const wake = () => {
        lastInput = Date.now();
        if (mode === 'idle' || (mode === 'hidden' && !document.hidden)) setMode('live');
    };
    for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(ev, wake, { passive: true });
    addEventListener('pointermove', () => { lastInput = Date.now(); }, { passive: true });
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) hiddenSince = Date.now();
        else { hiddenSince = 0; if (mode === 'hidden') setMode('live'); }
    });
    setInterval(() => {
        if (mode !== 'live') return;
        if (document.hidden && hiddenSince && Date.now() - hiddenSince > HIDDEN_MS) setMode('hidden');
        else if (!document.hidden && Date.now() - lastInput > IDLE_MS) setMode('idle');
    }, 5000);
}

// ---------- Fetch only what's on screen ----------
// Each viewer listens to world/live/<map> and world/props/<map> only for maps in view, and only when zoomed in enough to
// see sprites. Maps that leave the screen are dropped after a few seconds. This keeps Firebase downloads small as more
// people use the map.
const subs = new Map();   // "live|map" or "props|map" -> { off, last }
const LIVE_LINGER_MS = 8000, PROPS_LINGER_MS = 30000;
function mapsOnScreen() {
    if (cam.zoom < 6) return [];   // zoomed out: only dots are drawn, so nothing to fetch
    const scene = isArea(viewSpace) ? placedMaps(viewSpace) : [{ map: viewSpace, o: { x: 0, y: 0 } }];
    return scene.filter(({ o }) => o && inView(o.x - 2, o.y - 2, WORLD.mapW + 4, WORLD.mapH + 4)).map(({ map }) => map);
}
function syncSubs() {
    if (!fb) return;
    const now = Date.now();
    for (const map of mapsOnScreen()) {
        const key = keyFor(map);
        for (const kind of ['live', 'props', 'respawn']) {
            const id = kind + '|' + map;
            const sub = subs.get(id);
            if (sub) { sub.last = now; continue; }
            const off = fb.onValue(fb.ref(fb.db, `world/${kind}/${key}`), snap => {
                const v = snap.val();
                if (kind === 'live') { if (v) parseLive(map, v); else liveByMap.delete(map); }
                else if (kind === 'respawn') setRespawn(map, v);
                else if (v) setObjs(map, parseObjects(v));
            });
            subs.set(id, { off, last: now });
        }
    }
    for (const [id, sub] of subs) {
        const live = !id.startsWith('props|');
        if (now - sub.last > (live ? LIVE_LINGER_MS : PROPS_LINGER_MS)) {
            sub.off(); subs.delete(id);
            if (id.startsWith('live|')) liveByMap.delete(id.slice(5));   // objects stay cached; they rarely change
        }
    }
}

function setHeat(v) {
    heatData = v || {};
    heatMax = 1;
    for (const m of Object.values(heatData)) for (const [k, n] of Object.entries(m || {})) if (k !== '_t' && typeof n === 'number' && n > heatMax) heatMax = n;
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
        unsub = fb.onValue(fb.ref(fb.db, 'crowd/' + today), s => { setHeat(s.val()); });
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
    demoLinks();
    setInterval(() => { for (const k of ['demo2', 'demo3', 'demo4', 'demo5', 'demo6', 'demo7', 'demo8', ...crowdNames.map((_, i) => 'crowd' + i)]) { const p = players.get(k); if (p) p.data.t = Date.now(); } }, 1000);
}
function demoLinks() {
    const v = (fx, fy, tx, ty, n) => ({ demoA: `${fx}|${fy}|${tx}|${ty}|${n}`, demoB: `${fx}|${fy}|${tx}|${ty}|${n}` });
    setLinks({
        m1001_1001: { m1001_1001_inside1: v(12, 6, 11, 12, 5) },
        m1001_1001_inside1: { m1001_1001: v(11, 13, 12, 7, 5) },
        m1000_1000: { m1001_1000: v(23, 8, 0, 8, 9) },   // an edge crossing: joins, no door marker
    });
}
function demoHeat() {
    const d = {};
    const blob = (m, cx, cy, peak) => { const o = d[m] = d[m] || { _t: Date.now() }; for (let x = -2; x <= 2; x++) for (let y = -2; y <= 2; y++) { const n = Math.round(peak / (1 + x * x + y * y)); if (n > 0 && cx + x >= 0 && cy + y >= 0 && cx + x < 12 && cy + y < 7) o[`${cx + x}_${cy + y}`] = (o[`${cx + x}_${cy + y}`] || 0) + n; } };
    blob('m1000_1000', 6, 3, 60); blob('m1000_1000', 2, 4, 14); blob('m1001_1000', 4, 4, 30);
    setHeat(d);
}

resize();
(C.namedMaps || []).forEach(m => learnMap(m));   // built-in named maps (each appears once its picture loads)
fitRegion(mainRegion());
requestAnimationFrame(frame);
if (DEMO) startDemo();
else startFirebase().catch(e => { errorText = 'Failed to start: ' + e.message; });
