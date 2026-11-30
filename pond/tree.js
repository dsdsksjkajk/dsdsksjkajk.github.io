// Flatfish's Pond: Christmas trees you can decorate (1 December to 6 January).
// Players buy decorations in game ("-hang bell"), get a code with "-login", log in here and drag their
// decorations anywhere on their own tree or the shared town tree. The database functions in
// supabase/xmas-tree.sql check the code on every change, so nothing secret lives on this page.
// Decorations still in someone's box are hung on their own tree automatically.
(() => {
  const CFG = window.CONFIG || {};
  const GAME = window.GAME || {};
  const G = window.TREE_GEO;
  const DECOS = GAME.decorations || {
    bauble: { name: "Bauble", plural: "Baubles", cost: 1 },
    bell: { name: "Bell", plural: "Bells", cost: 3 },
    candy: { name: "Candy Cane", plural: "Candy Canes", cost: 5 },
    gift: { name: "Gift Box", plural: "Gift Boxes", cost: 10 },
    angel: { name: "Angel", plural: "Angels", cost: 25 },
  };
  const LEVELS = GAME.treeLevels || { lights: 50, star: 100, golden: 300 };
  // Christmas fish ornaments: free, one per Christmas fish caught that December
  const FISH = GAME.fishOrnaments || {};
  for (const [k, fish] of Object.entries(FISH)) DECOS[k] = { name: `${fish} ornament`, plural: `${fish} ornaments`, cost: 0, fish };
  // rare decorations: earned, never bought (boss trophies, icicles, Town Star, Winner's Wreath)
  const SPECIAL = GAME.specialDecos || {};
  for (const [k, d] of Object.entries(SPECIAL)) DECOS[k] = { ...d, cost: 0, special: true };
  const TOWN_GOALS = GAME.townGoals || [];
  const BUY_KINDS = Object.keys(DECOS).filter((k) => !DECOS[k].fish && !DECOS[k].special);
  const FISH_KINDS = Object.keys(FISH);
  const EARNED_KINDS = Object.keys(SPECIAL);
  const KINDS = [...BUY_KINDS, ...FISH_KINDS, ...EARNED_KINDS];
  const seasonRange = (season) => [Date.UTC(season, 11, 1), Date.UTC(season + 1, 0, 7)];
  const TOWN = "#town";
  const BOT = CFG.BOT_NAME || "flatfish";
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const num = (n) => Number(n || 0).toLocaleString("en-GB");
  const hash = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  // mulberry32: similar seeds still give very different numbers
  const seeded = (seed) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const plural = (n, kind) => `${num(n)} ${n === 1 ? DECOS[kind].name : DECOS[kind].plural}`;

  // ---------- who's logged in (this browser only) ----------
  const LOGIN_KEY = "pond.treeLogin";
  const getLogin = () => {
    try {
      return JSON.parse(localStorage.getItem(LOGIN_KEY)) || null;
    } catch {
      return null;
    }
  };
  const setLogin = (v) => {
    try {
      if (v) localStorage.setItem(LOGIN_KEY, JSON.stringify(v));
      else localStorage.removeItem(LOGIN_KEY);
    } catch {
      /* private browsing: stays logged in until the page closes */
    }
    memLogin = v;
  };
  let memLogin = getLogin();
  const login = () => memLogin;

  // ---------- talking to the database ----------
  const real = {
    async get(path) {
      const rows = [];
      for (let offset = 0; ; offset += 1000) {
        const res = await fetch(`${CFG.SUPABASE_URL.replace(/\/+$/, "")}/rest/v1/${path}&limit=1000&offset=${offset}`, {
          headers: { apikey: CFG.SUPABASE_PUBLISHABLE_KEY },
        });
        if (!res.ok) throw new Error(`The pond's database answered ${res.status}.`);
        const page = await res.json();
        rows.push(...page);
        if (page.length < 1000) return rows;
      }
    },
    async rpc(fn, body) {
      const res = await fetch(`${CFG.SUPABASE_URL.replace(/\/+$/, "")}/rest/v1/rpc/${fn}`, {
        method: "POST",
        headers: { apikey: CFG.SUPABASE_PUBLISHABLE_KEY, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.status === 404) return { ok: false, error: "Tree decorating isn't switched on yet. Check back soon!" };
      if (!res.ok) return { ok: false, error: `The pond's database answered ${res.status}. Try again in a minute.` };
      return res.json();
    },
    decos: (season, player) => real.get(`xmas_decos?season=eq.${season}&player=eq.${encodeURIComponent(player)}&select=kind,owned,spent`),
    onTree: (season, tree) =>
      real.get(`deco_layout?season=eq.${season}&tree=eq.${encodeURIComponent(tree)}&select=id,tree,owner,kind,x,y&order=id.asc`),
    byOwner: (season, owner) =>
      real.get(`deco_layout?season=eq.${season}&owner=eq.${encodeURIComponent(owner)}&select=id,tree,owner,kind,x,y&order=id.asc`),
    // which Christmas fish they caught that December -> { kind: 1 }
    async fishOwned(season, player) {
      if (!FISH_KINDS.length) return {};
      const [from, to] = seasonRange(season);
      const names = Object.values(FISH).map((f) => `"${f}"`).join(",");
      const rows = await real.get(
        `catches?player=eq.${encodeURIComponent(player)}&fish=in.(${encodeURIComponent(names)})&caught_at=gte.${from}&caught_at=lt.${to}&select=fish`
      );
      const got = new Set(rows.map((r) => r.fish));
      return Object.fromEntries(FISH_KINDS.filter((k) => got.has(FISH[k])).map((k) => [k, 1]));
    },
    likes: (season, tree) => real.get(`tree_likes?season=eq.${season}&tree=eq.${encodeURIComponent(tree)}&select=liker`),
    like: (lg, tree, on) => real.rpc("deco_like", { p_player: lg.player, p_code: lg.code, p_tree: tree, p_like: on }),
    totw: (season, player) => real.get(`xmas_totw?season=eq.${season}&player=eq.${encodeURIComponent(player)}&select=week`),
    presents: (season, player) =>
      real.get(`xmas_presents?season=eq.${season}&player=eq.${encodeURIComponent(player)}&select=id,opened,from_display&order=id.asc`),
    login: (player, code) => real.rpc("deco_login", { p_player: player, p_code: code }),
    place: (lg, tree, kind, x, y, id = null) =>
      real.rpc("deco_place", { p_player: lg.player, p_code: lg.code, p_tree: tree, p_kind: kind, p_x: x, p_y: y, p_id: id }),
    remove: (lg, id) => real.rpc("deco_remove", { p_player: lg.player, p_code: lg.code, p_id: id }),
  };

  // Demo mode (no Supabase, or ?demo): made-up trees, and any code logs in
  function makeDemo() {
    const names = ["dsdsksjkajk", "winton", "pietateip", "bobek", "zubaduthan", "jimbob", "snygget", "kfymnik"];
    const owned = {};
    const layout = [];
    let nextId = 1;
    const ownedFor = (p) =>
      (owned[p] ||= (() => {
        const r = seeded(hash(p) || 1);
        const o = {};
        for (const k of BUY_KINDS) o[k] = Math.floor(r() * ({ bauble: 40, bell: 12, candy: 8, gift: 5, angel: 3 }[k] || 3));
        // a few rare ones to show off
        if (p === "dsdsksjkajk") Object.assign(o, { leviathan: 1, leviathan_gold: 1, icicle: 2, townstar: 1, wreath: 1 });
        else if (hash(p) % 2) Object.assign(o, { leviathan: 1, icicle: hash(p) % 3 });
        return o;
      })());
    const r = seeded(99);
    for (const p of names) {
      const o = ownedFor(p);
      for (const k of BUY_KINDS) {
        for (let i = 0; i < Math.floor(o[k] / 3); i++) {
          const s = G.randomSpot(G.tierCount(90), r);
          layout.push({ id: nextId++, tree: TOWN, owner: p, kind: k, ...s });
        }
        for (let i = 0; i < Math.floor(o[k] / 3); i++) {
          const s = G.randomSpot(G.tierCount(o[k]), r);
          layout.push({ id: nextId++, tree: p, owner: p, kind: k, ...s });
        }
      }
    }
    const wait = (v) => new Promise((ok) => setTimeout(() => ok(v), 120));
    const fishFor = (p) => Object.fromEntries(FISH_KINDS.filter((k, i) => p === "dsdsksjkajk" || (hash(p + k) % 3) > 0 || i === 0).map((k) => [k, 1]));
    const hearts = {};
    const heartsFor = (t) => (hearts[t] ||= new Set(names.filter((n) => n !== t && hash(n + t) % 3 === 0)));
    return {
      fishOwned: (s, p) => wait(fishFor(p)),
      likes: (s, t) => wait([...heartsFor(t)].map((liker) => ({ liker }))),
      like: (lg, t, on) => {
        if (lg.player === t) return wait({ ok: false, error: "No hearting your own tree!" });
        heartsFor(t)[on ? "add" : "delete"](lg.player);
        return wait({ ok: true, liked: on, loves: heartsFor(t).size });
      },
      totw: (s, p) => wait(p === "winton" ? [{ week: "2026-12-13" }] : []),
      presents: (s, p) =>
        wait(Array.from({ length: hash(p) % 5 }, (_, i) => ({ id: hash(p) + i, opened: i === 0 && p === "dsdsksjkajk", from_display: i === 0 && p === "dsdsksjkajk" ? "winton" : null }))),
      decos: (s, p) => wait([...BUY_KINDS, ...EARNED_KINDS].filter((k) => ownedFor(p)[k]).map((k) => ({ kind: k, owned: ownedFor(p)[k], spent: ownedFor(p)[k] * DECOS[k].cost }))),
      onTree: (s, t) => wait(layout.filter((x) => x.tree === t).map((x) => ({ ...x }))),
      byOwner: (s, o) => wait(layout.filter((x) => x.owner === o).map((x) => ({ ...x }))),
      login: (p, c) => wait(c ? { ok: true, player: p.toLowerCase(), display: p, season: 0 } : { ok: false, error: "Type the code." }),
      place: (lg, tree, kind, x, y, id) => {
        if (id) {
          const row = layout.find((x) => x.id === id && x.owner === lg.player);
          if (!row) return wait({ ok: false, error: "That isn't one of your decorations." });
          Object.assign(row, { tree, x, y });
          return wait({ ok: true, id });
        }
        const used = layout.filter((x) => x.owner === lg.player && x.kind === kind).length;
        if (used >= ((DECOS[kind].fish ? fishFor(lg.player) : ownedFor(lg.player))[kind] || 0)) return wait({ ok: false, error: `No more of those in your box. Buy more in game with -hang ${kind}` });
        layout.push({ id: nextId, tree, owner: lg.player, kind, x, y });
        return wait({ ok: true, id: nextId++ });
      },
      remove: (lg, id) => {
        const i = layout.findIndex((x) => x.id === id && x.owner === lg.player);
        if (i < 0) return wait({ ok: false, error: "That isn't one of your decorations." });
        layout.splice(i, 1);
        return wait({ ok: true });
      },
    };
  }
  let demoBackend = null;
  const backendFor = (demo) => (demo ? (demoBackend ||= makeDemo()) : real);

  // ---------- drawing ----------
  // Everything is drawn on a half-pixel grid (P = 0.5 tree units): twice the detail of the old sprites.
  const P = 0.5;
  const C = {
    main: "#2e7a48", mid: "#3a8a52", light: "#58a865", shade: "#215c37", edge: "#17462b", tip: "#123a23",
    trunk: "#6b4426", trunkDark: "#4d2f19", bark: "#5a3820",
    pot: "#b8322f", potLight: "#d24a42", potDark: "#8a2321", band: "#e9b949", bandDark: "#b8862a",
    star: "#f6e7a1", gold: "#ffd34d", goldDark: "#b8860b",
    lights: ["#ff5a5a", "#ffd84d", "#5ad1ff", "#7dff8a", "#ff8ae0"],
  };
  const r3 = (n) => Math.round(n * 1000) / 1000;
  const rect = (x, y, w, h, fill, cls = "") =>
    `<rect x="${r3(x)}" y="${r3(y)}" width="${r3(w)}" height="${r3(h)}" fill="${fill}"${cls ? ` class="${cls}"` : ""}/>`;

  // colour helpers (cached: the same few colours get mixed thousands of times)
  const mixCache = new Map();
  function mix(a, b, t) {
    const key = a + b + t;
    if (mixCache.has(key)) return mixCache.get(key);
    const p = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
    const [x, y] = [p(a), p(b)];
    const out = "#" + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("");
    mixCache.set(key, out);
    return out;
  }
  const lighten = (c, t) => mix(c, "#ffffff", t);
  const darken = (c, t) => mix(c, "#000000", t);

  // Paint a shape one half-pixel at a time: fn(x, y) returns a colour (or nothing) at each pixel's centre.
  // Neighbouring pixels of the same colour merge into one rectangle.
  function paint(x0, y0, x1, y1, fn) {
    let out = "";
    const nx = Math.round((x1 - x0) / P);
    const ny = Math.round((y1 - y0) / P);
    for (let j = 0; j < ny; j++) {
      const y = y0 + j * P;
      let run = null;
      let start = 0;
      for (let i = 0; i <= nx; i++) {
        const c = i < nx ? fn(x0 + (i + 0.5) * P, y + P / 2) || null : null;
        if (c !== run) {
          if (run) out += rect(x0 + start * P, y, (i - start) * P + 0.02, P + 0.02, run);
          run = c;
          start = i;
        }
      }
    }
    return out;
  }
  // hand-drawn rows at half-pixel size, centred on (0, 0)
  function spriteP(rows, pal) {
    const w = Math.max(...rows.map((r) => r.length)) * P;
    const h = rows.length * P;
    return paint(-w / 2, -h / 2, w / 2, h / 2, (x, y) => {
      const row = rows[Math.floor((y + h / 2) / P)] || "";
      return pal[row[Math.floor((x + w / 2) / P)]];
    });
  }

  // a shiny ball: dark rim, light from the top left, a white glint. pattern(dx, dy) can repaint the base.
  function sphere(cx, cy, r, base, pattern = null) {
    return paint(cx - r, cy - r, cx + r, cy + r, (x, y) => {
      const dx = (x - cx) / r;
      const dy = (y - cy) / r;
      const d2 = dx * dx + dy * dy;
      if (d2 > 1) return null;
      const col = (pattern && pattern(dx, dy)) || base;
      if (d2 > 0.8) return darken(col, 0.42);
      const hx = dx + 0.38;
      const hy = dy + 0.42;
      if (hx * hx + hy * hy < 0.04) return "#ffffff";
      if (hx * hx + hy * hy < 0.11) return lighten(col, 0.5);
      const l = -(dx * 0.55 + dy * 0.75);
      if (l > 0.38) return lighten(col, 0.2);
      if (l < -0.42) return darken(col, 0.25);
      return col;
    });
  }
  // the metal cap and wire loop every hanging ornament has; top = where the ornament's body starts
  function cap(top, width = 1.5) {
    const loopY = top - 1.75;
    const loop = paint(-0.75, loopY - 0.5, 0.75, loopY + 1, (x, y) => {
      const d = Math.hypot(x, y - loopY);
      return d > 0.2 && d < 0.65 ? "#c9a227" : null;
    });
    const metal = paint(-width / 2, top - 0.75, width / 2, top + 0.25, (x) =>
      x < -width / 4 ? "#fff3c0" : x > width / 4 ? C.goldDark : "#f2c230"
    );
    return loop + metal;
  }

  const BAUBLE_COLOURS = ["#e0453a", "#3a7be0", "#f2c230", "#9b4de0", "#c9ced9", "#2fb595", "#ef6aa8"];
  const GIFT_COLOURS = [["#d23a3a", "#ffd34d"], ["#2f8fd8", "#ffffff"], ["#8a4fd6", "#ffd34d"], ["#2fae5c", "#e0453a"], ["#efe6d2", "#d23a3a"]];

  function bauble(v) {
    const base = BAUBLE_COLOURS[v % BAUBLE_COLOURS.length];
    const style = Math.floor(v / BAUBLE_COLOURS.length) % 4;
    const pattern =
      style === 1 ? (dx, dy) => (Math.abs(dy) < 0.16 ? "#ffd34d" : Math.abs(dy) < 0.26 ? "#fff3c0" : null) // gold band
      : style === 2 ? (dx, dy) => ((Math.round(dx * 3) + Math.round(dy * 3)) % 2 === 0 && Math.abs(dx * 3 - Math.round(dx * 3)) < 0.3 && Math.abs(dy * 3 - Math.round(dy * 3)) < 0.3 ? "#ffffff" : null) // dots
      : style === 3 ? (dx) => (Math.floor((dx + 1) * 3) % 2 ? lighten(base, 0.35) : null) // stripes
      : null;
    return cap(-2.5) + sphere(0, 0.5, 2.9, base, pattern);
  }

  function bell() {
    const base = "#f2c230";
    const body = paint(-3, -2.25, 3, 2.75, (x, y) => {
      const t = (y + 2.25) / 5; // 0 top, 1 rim
      let hw = 1.3 + 0.5 * t + Math.max(0, t - 0.7) * 5;
      if (t < 0.2) hw = Math.sqrt(Math.max(0, 1 - ((0.2 - t) / 0.2) ** 2)) * 1.4;
      if (Math.abs(x) > hw) return null;
      if (Math.abs(x) > hw - 0.45 || t > 0.9) return darken(base, 0.4);
      const k = x / hw;
      if (k < -0.5) return "#fff3c0";
      if (k < -0.2) return lighten(base, 0.3);
      if (k > 0.45) return darken(base, 0.2);
      return base;
    });
    const clapper = paint(-0.5, 2.75, 0.5, 3.75, (x, y) => (Math.hypot(x, y - 3.2) < 0.55 ? "#8a5a00" : null));
    const bow = paint(-2.25, -3.75, 2.25, -1.75, (x, y) => {
      const ax = Math.abs(x);
      if (ax < 0.4 && Math.abs(y + 2.75) < 0.45) return "#8f1d1d";
      if (ax >= 0.4 && ax < 2.1 && Math.abs(y + 2.75) < 0.2 + 0.55 * (ax / 2.1)) return ax > 1.7 ? "#a52626" : "#d63333";
      return null;
    });
    return clapper + body + bow;
  }

  function candy() {
    const dist = (x, y) => {
      let d = Infinity;
      if (y >= -1.5 && y <= 3.5) d = Math.min(d, Math.abs(x - 0.75));
      if (y <= -1.5) d = Math.min(d, Math.abs(Math.hypot(x + 0.25, y + 1.5) - 1));
      if (y > -1.5 && y <= -0.5) d = Math.min(d, Math.abs(x + 1.25));
      return d;
    };
    return paint(-2, -3.25, 1.5, 4, (x, y) => {
      const d = dist(x, y);
      if (d > 0.55) return null;
      const red = Math.floor((x + y) * 1.25) % 2 === 0;
      const col = red ? "#e23b3b" : "#fbf6f0";
      if (d > 0.35) return darken(col, 0.3);
      return x < 0.6 && y > -1 ? lighten(col, 0.2) : col;
    });
  }

  function gift(v) {
    const [box, ribbon] = GIFT_COLOURS[v % GIFT_COLOURS.length];
    return giftShape(0, 2.75, 4.5, 3.5, box, ribbon, false);
  }
  // a wrapped box standing on `bottom`, centred on cx
  function giftShape(cx, bottom, w, h, box, ribbon, opened) {
    const top = bottom - h;
    const half = w / 2;
    const bodyTop = top + (opened ? 0.5 : 0.75);
    const body = paint(cx - half, bodyTop, cx + half, bottom, (x, y) => {
      const rx = x - cx;
      if (Math.abs(rx) < 0.4) return y > bottom - 0.5 ? darken(ribbon, 0.25) : ribbon;
      if (!opened && Math.abs(y - (bodyTop + (bottom - bodyTop) / 2)) < 0.3) return ribbon;
      if (rx > half - 0.5 || y > bottom - 0.5) return darken(box, 0.3);
      if (rx < -half + 0.5) return lighten(box, 0.2);
      return box;
    });
    // lid: on top, or tipped up beside the box once opened
    const lidY = opened ? top - 1.5 : top;
    const lid = paint(cx - half - 0.25, lidY, cx + half + 0.25 + (opened ? 0.5 : 0), lidY + 0.75, (x, y) => {
      const rx = x - cx;
      if (Math.abs(rx - (opened ? 0.25 : 0)) < 0.4) return ribbon;
      return y < lidY + 0.3 ? lighten(box, 0.25) : darken(box, 0.12);
    });
    const bow = opened
      ? paint(cx - 0.5, top - 0.25, cx + 0.5, top + 0.5, () => "#fff7d6") // a little sparkle of light inside
      : paint(cx - 1.75, top - 1.5, cx + 1.75, top + 0.25, (x, y) => {
          const rx = x - cx;
          const ry = y - (top - 0.6);
          if (Math.abs(rx) < 0.35 && Math.abs(ry) < 0.35) return darken(ribbon, 0.25);
          const e = ((Math.abs(rx) - 0.95) / 0.8) ** 2 + (ry / 0.55) ** 2;
          return e < 1 ? (e > 0.45 ? ribbon : lighten(ribbon, 0.35)) : null;
        });
    return body + lid + bow;
  }

  const ANGEL = [
    ".....yyyy.....",
    "....y....y....",
    ".....yyyy.....",
    ".....hhhh.....",
    "....hssssh....",
    ".....ssss.....",
    "ww....WW....ww",
    "wwww.WWWw.wwww",
    ".wwwwWWWWwwww.",
    "..wwWWWWWDww..",
    "....WWWWWD....",
    "...WWWWWWDD...",
    "...WWWWWWWD...",
    "..WWWWWWWWDD..",
    "..WWWWWWWWWD..",
    ".ddddddddddd..",
  ];
  const angel = () => spriteP(ANGEL, { y: "#ffd34d", h: "#f2c230", s: "#f2c9a0", W: "#fbfbff", D: "#d6dcf0", w: "#bcd8ff", d: "#c9a227" });

  // Leviathan Ornament: an icy glass ball with the sea serpent curling round it (the golden one swaps colours)
  function leviathan(gold) {
    const base = gold ? "#f2c230" : "#5fb8e8";
    const serpent = gold ? "#2b6fa8" : "#123a5c";
    return (
      cap(-2.5, 1.75) +
      sphere(0, 0.5, 3, base, (dx, dy) => {
        const s = dy - 0.3 * Math.sin(dx * 3.4);
        if (dx > 0.5 && dx < 0.72 && Math.abs(s + 0.04) < 0.1) return "#ff4060"; // eye
        if (Math.abs(s) < 0.27) return Math.abs(s) < 0.08 ? lighten(serpent, 0.35) : serpent;
        if (Math.abs(s) < 0.38 && Math.round(dx * 8) % 2 === 0) return lighten(base, 0.35); // frost spikes
        return null;
      })
    );
  }

  function icicle() {
    return (
      cap(-2.75, 1.25) +
      paint(-1, -2.75, 1, 3.5, (x, y) => {
        const t = (y + 2.75) / 6.25;
        const hw = 0.95 * Math.pow(1 - t, 0.85);
        if (Math.abs(x) > hw) return null;
        if (Math.abs(x) > hw - 0.3) return "#6fb8e8";
        if (x < -0.05) return "#ffffff";
        return t > 0.6 ? "#a8dcff" : "#cdeeff";
      })
    );
  }

  // five-pointed star, used for the Town Star and the treetop
  function starShape(cx, cy, outer, inner, base) {
    return paint(cx - outer, cy - outer, cx + outer, cy + outer, (x, y) => {
      const dx = x - cx;
      const dy = y - cy;
      const sector = (Math.PI * 2) / 5;
      const a = (((Math.atan2(dx, -dy) % sector) + sector) % sector) / sector;
      const tri = 1 - Math.abs(a * 2 - 1);
      const rad = inner + (outer - inner) * tri;
      const d = Math.hypot(dx, dy);
      if (d > rad) return null;
      if (d > rad - 0.45) return darken(base, 0.35);
      if (d < inner * 0.45) return "#ffffff";
      return a < 0.5 ? lighten(base, 0.3) : base;
    });
  }
  const townstar = () => cap(-3, 1.25) + starShape(0, 0.25, 3.25, 1.4, "#ffd34d");

  function wreath() {
    const ring = paint(-3, -3, 3, 3, (x, y) => {
      const d = Math.hypot(x, y);
      if (d < 1.3 || d > 2.9) return null;
      const n = hash(`${Math.round(x * 2)},${Math.round(y * 2)}`) % 13;
      if (n === 0 && y < 1.5) return "#e0453a";
      if (d > 2.6 || d < 1.55) return "#1e6b38";
      return n < 5 ? "#5fc078" : n < 9 ? "#3a9a55" : "#2f8a4a";
    });
    const bow = paint(-2, 1.5, 2, 3.5, (x, y) => {
      const ax = Math.abs(x);
      if (ax < 0.4 && Math.abs(y - 2.25) < 0.45) return "#9e1f1f";
      if (ax < 1.9 && Math.abs(y - 2.25) < 0.2 + 0.5 * (ax / 1.9)) return "#e0453a";
      if (ax < 1.1 && y > 2.6 && Math.abs(ax - (y - 2.6) * 0.6) < 0.3) return "#c23030"; // tails
      return null;
    });
    return ring + bow;
  }

  const DECO_ART = {
    bauble,
    bell,
    candy,
    gift,
    angel,
    leviathan: () => leviathan(false),
    leviathan_gold: () => leviathan(true),
    icicle,
    townstar,
    wreath,
  };

  // Christmas fish as hanging toy ornaments: wire hook, string, metal cap on the fish's back, a glint,
  // and a gentle sway (see .sway in style.css)
  for (const k of FISH_KINDS) {
    DECO_ART[k] = (v) => {
      const svg = window.SPRITES && SPRITES.svg ? SPRITES.svg(FISH[k]) : "";
      const m = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
      if (!m) return bauble(v);
      const w = 10.5;
      const h = Math.max(4, (w * Number(m[2])) / Number(m[1]));
      const top = -h / 2 + 1.5;
      const fish = svg
        .replace(/ width="[\d.]+" height="[\d.]+"/, ` x="${r3(-w / 2)}" y="${r3(top)}" width="${r3(w)}" height="${r3(h)}"`)
        .replace(/ class="[^"]*"/, "");
      const string = rect(-0.125, top - 2.5, 0.25, 2, "#efe6c8");
      const loop = paint(-0.75, top - 3.75, 0.75, top - 2.25, (x, y) => {
        const d = Math.hypot(x, y - (top - 3));
        return d > 0.2 && d < 0.65 ? "#c9a227" : null;
      });
      const metal = paint(-1, top - 0.75, 1, top + 0.5, (x) => (x < -0.4 ? "#fff3c0" : x > 0.4 ? C.goldDark : "#f2c230"));
      const glint = paint(1, top + 0.5, 3, top + 2.5, (x, y) => {
        const dx = Math.abs(x - 2);
        const dy = Math.abs(y - (top + 1.5));
        return (dx < 0.3 && dy < 0.8) || (dy < 0.3 && dx < 0.8) ? "#ffffff" : null;
      });
      const delay = -((v % 7) * 0.45).toFixed(2);
      return `<g class="sway" style="animation-delay:${delay}s">${loop}${string}${fish}${metal}<g class="glint">${glint}</g></g>`;
    };
  }
  // the same decoration drawn again and again: cache it
  const artCache = new Map();
  function decoArt(kind, v) {
    if (!DECO_ART[kind]) return "";
    const key = `${kind}:${v % 28}`;
    if (!artCache.has(key)) artCache.set(key, DECO_ART[kind](v % 28));
    return artCache.get(key);
  }

  // Secret Santa presents on the snow, either side of the pot. Unopened ones keep the sender secret.
  function presentsMarkup(list, sz, tiers) {
    if (!list.length) return { svg: "", reach: 0 };
    const ground = sz.branchesBottom + 9.5;
    const potHalf = (3 + Math.floor(tiers / 4) * 2 + 6) / 2 + 1;
    let out = "";
    let reach = 0;
    list.slice(0, 24).forEach((g, i) => {
      const side = i % 2 ? 1 : -1;
      const slot = Math.floor(i / 2);
      const v = hash(String(g.id));
      const w = 4 + (v % 3);
      const h = 3.5 + ((v >> 3) % 3) * 0.75;
      const cx = side * (potHalf + 1 + w / 2 + slot * 7.5);
      reach = Math.max(reach, Math.abs(cx) + w / 2 + 1);
      const [box, ribbon] = GIFT_COLOURS[v % GIFT_COLOURS.length];
      const title = g.opened ? `Present from ${g.from_display || "someone"} (opened)` : "A wrapped present. No peeking until Christmas!";
      out += `<g class="present"><title>${esc(title)}</title>${giftShape(cx, ground, w, h, box, ribbon, g.opened)}</g>`;
    });
    return { svg: out, reach };
  }

  function treeMarkup(tiers, hung, seed) {
    const sz = G.size(tiers);
    let out = "";
    const r = seeded(seed || 1);
    const half2 = (n) => Math.round(n * 2) / 2;
    // snowy ground with a few drifts
    const g = sz.branchesBottom + 9.5;
    out += rect(-sz.half - 400, g, sz.width + 800, 60, "#dfe9ee") + rect(-sz.half - 400, g, sz.width + 800, P, "#f6fbfd");
    for (let x = -sz.half - 30; x < sz.half + 30; x += 6.5) out += rect(x, g + 1.5 + ((Math.round(x * 7) & 3) * P), 2.5, P, "#c6d6de");
    // trunk with bark lines
    const tw = 3 + Math.floor(tiers / 4) * 2;
    const tx = -tw / 2;
    out += rect(tx, sz.branchesBottom - 2, tw, 7, C.trunk) + rect(tw / 2 - 1, sz.branchesBottom - 2, 1, 7, C.trunkDark);
    for (let x = tx + 1; x < tw / 2 - 1; x += 1.5) out += rect(x, sz.branchesBottom - 1 + ((Math.round(x * 2) & 1) ? 1 : 0), P, 2.5, C.bark);
    // pot: rim, body, gold band
    const pw = tw + 6;
    const px = -pw / 2;
    const potTop = sz.branchesBottom + 4;
    out += paint(px, potTop + 1, px + pw, g + 0.5, (x, y) => {
      if (Math.abs(y - (potTop + 2.75)) < 0.5) return x > pw / 2 - 1.5 ? C.bandDark : C.band;
      if (x > pw / 2 - 1.5) return C.potDark;
      if (x < px + 1) return C.potLight;
      return C.pot;
    });
    out += rect(px - P, potTop, pw + 1, 1, C.potLight) + rect(px - P, potTop + 0.75, pw + 1, P / 2, C.potDark);
    // branches: lowest tier first so each tier's skirt sits over the one below
    for (let i = tiers - 1; i >= 0; i--) {
      const t = G.tier(i);
      const top = Math.ceil(t.top * 2) / 2;
      const bottom = Math.floor(t.bottom * 2) / 2;
      for (let y = top; y <= bottom; y += P) {
        const k = (y - t.top) / (t.bottom - t.top);
        const hw = half2(t.halfTop + (t.halfBottom - t.halfTop) * k);
        const sw = Math.max(P, half2(hw * 0.35));
        if (y >= bottom) {
          // ragged skirt: needle tips hanging down in two staggered rows
          out += rect(-hw, y, hw * 2 + P, P, C.edge);
          for (let x = -hw; x <= hw; x += 1) out += rect(x, y + P, P, P, C.tip);
          for (let x = -hw + 0.5; x <= hw; x += 2) out += rect(x, y + 1, P, P, C.tip);
          continue;
        }
        out += rect(-hw, y, hw * 2 + P, P, k < 0.08 ? C.mid : C.main) + rect(hw - sw + P, y, sw, P, C.shade) + rect(-hw, y, P, P, C.light);
      }
      // needle texture: little strokes of light and shadow
      const area = (t.bottom - t.top) * (t.halfTop + t.halfBottom);
      for (let n = 0; n < area / 2.2; n++) {
        const y = half2(t.top + 1 + r() * (t.bottom - t.top - 2));
        const hw = G.halfWidth(y, i + 1) - 1;
        const x = half2((r() * 2 - 1) * hw);
        const right = x > hw * 0.35;
        const col = right ? (r() < 0.6 ? C.edge : C.shade) : r() < 0.55 ? C.light : C.mid;
        out += rect(x, y, r() < 0.4 ? 1 : P, P, col);
      }
    }
    // twinkling lights along garlands, once LEVELS.lights Ornaments are spent
    if (hung >= LEVELS.lights) {
      let n = 0;
      for (let i = 0; i < tiers; i++) {
        const t = G.tier(i);
        const yA = t.top + (t.bottom - t.top) * 0.35;
        const yB = t.top + (t.bottom - t.top) * 0.85;
        const left = -G.halfWidth(yA, tiers) + 1;
        const right = G.halfWidth(yB, tiers) - 1;
        for (let x = left; x <= right; x += 2.5) {
          const k = (x - left) / Math.max(1, right - left);
          const y = half2(yA + (yB - yA) * k + Math.sin(k * Math.PI) * 1.5);
          const xi = half2(x);
          if (!G.onBranches(xi, y, tiers, 0.5)) continue;
          const col = C.lights[n % 5];
          out += `<g class="tw tw${n % 3}">${rect(xi - 0.25, y - 0.5, 0.5, 0.5, "#2a2a2a")}${rect(xi - 0.5, y, 1, 1, col)}${rect(xi - 0.5, y, 0.5, 0.5, lighten(col, 0.6))}</g>`;
          n++;
        }
      }
    }
    // the star on top
    if (hung >= LEVELS.star) {
      const golden = hung >= LEVELS.golden;
      out += `<g class="${golden ? "star golden" : "star"}">${starShape(0, 1, 3.6, 1.5, golden ? C.gold : C.star)}</g>`;
    }
    return { svg: out, size: sz };
  }

  const DECO_SCALE = 0.8; // decorations a touch smaller than the tree's pixels, so small trees aren't swamped
  function decoMarkup(d, mine, selected) {
    const info = DECOS[d.kind] || {};
    const art = decoArt(d.kind, hash(String(d.id)));
    const cls = ["deco", mine ? "mine" : "", d.auto ? "auto" : "", selected ? "sel" : "", info.fish ? "fishy" : "", info.special ? "rare" : ""]
      .filter(Boolean)
      .join(" ");
    const who = d.auto ? `${d.owner}'s box (not placed yet)` : `hung by ${d.owner}`;
    const box = info.fish ? rect(-6, -6, 12, 11, "none", "sel-box") : rect(-4, -4.5, 8, 9, "none", "sel-box");
    return `<g class="${cls}" data-id="${esc(d.id)}" transform="translate(${d.x} ${d.y}) scale(${DECO_SCALE})"><title>${esc(info.name || d.kind)}, ${esc(who)}</title>${
      selected ? box : ""
    }${art}</g>`;
  }

  // ---------- one tree on the page ----------
  const mounted = new Set();
  let lastTouch = 0;
  const touched = () => (lastTouch = Date.now());

  function mount(el, { tree, season, demo = false, display = "", readOnly = false }) {
    const api = backendFor(demo);
    const isTown = tree === TOWN;
    const st = {
      rows: [], owned: {}, ownerAll: [], myOwned: {}, mineAll: [], hung: 0, list: [], tiers: 3, frameFor: null,
      armed: null, sel: null, dragging: null, view: null, msg: "", loaded: false, err: "",
      likers: [], totw: [], presents: [],
    };
    const ctl = { el, refresh: () => load(true), busy: () => !!(st.armed || st.sel || st.dragging) };
    mounted.add(ctl);

    const me = () => login();
    const canEdit = () => !readOnly && !!me() && (isTown || me().player === tree);

    // unplaced decorations of the tree's owner hang themselves (own trees only)
    function items() {
      const list = st.rows.map((r) => ({ ...r }));
      if (!isTown) {
        const placed = {};
        for (const r of st.ownerAll) placed[r.kind] = (placed[r.kind] || 0) + 1;
        for (const k of KINDS) {
          const extra = (st.owned[k] || 0) - (placed[k] || 0);
          for (let i = 0; i < extra; i++) list.push({ id: `auto-${k}-${i}`, kind: k, owner: tree, auto: true, x: 0, y: 0 });
        }
      }
      return list;
    }
    function tiersFor(list) {
      let t = G.tierCount(list.length);
      const lowest = list.reduce((m, d) => (d.auto ? m : Math.max(m, d.y)), 0);
      while (G.size(t).branchesBottom < lowest + 3 && t < 40) t++;
      return t;
    }
    function placeAutos(list, tiers) {
      const counts = {};
      for (const d of list) {
        if (!d.auto) continue;
        const i = (counts[d.kind] = (counts[d.kind] || 0) + 1);
        Object.assign(d, G.randomSpot(tiers, seeded(hash(`${tree}:${d.kind}:${i}`) || 1)));
      }
    }
    // what the logged-in player still has in their box
    function box() {
      const used = {};
      for (const r of st.mineAll) used[r.kind] = (used[r.kind] || 0) + 1;
      const out = {};
      for (const k of KINDS) out[k] = Math.max(0, (st.myOwned[k] || 0) - (used[k] || 0));
      return out;
    }

    async function load(quiet = false) {
      if (!season) return;
      try {
        const lg = me();
        const meName = lg ? lg.player : null;
        const editing = !readOnly && meName;
        const [rows, owned, ownerAll, myOwned, mineAll, ownerFish, myFish] = await Promise.all([
          api.onTree(season, tree),
          isTown ? Promise.resolve([]) : api.decos(season, tree),
          isTown ? Promise.resolve([]) : api.byOwner(season, tree),
          editing ? api.decos(season, meName) : Promise.resolve([]),
          editing ? api.byOwner(season, meName) : Promise.resolve([]),
          isTown ? Promise.resolve({}) : api.fishOwned(season, tree).catch(() => ({})),
          editing ? api.fishOwned(season, meName).catch(() => ({})) : Promise.resolve({}),
        ]);
        const [likers, totw, presents] = isTown
          ? [[], [], []]
          : await Promise.all([
              api.likes(season, tree).catch(() => []),
              api.totw(season, tree).catch(() => []),
              api.presents(season, tree).catch(() => []),
            ]);
        st.likers = likers.map((l) => l.liker);
        st.totw = totw.map((w) => w.week);
        st.presents = presents;
        if (quiet && ctl.busy()) return; // don't yank things from under someone mid-edit
        st.rows = rows;
        st.owned = { ...Object.fromEntries(owned.map((r) => [r.kind, r.owned])), ...ownerFish };
        st.ownerAll = ownerAll;
        st.myOwned = { ...Object.fromEntries(myOwned.map((r) => [r.kind, r.owned])), ...myFish };
        st.fullSet = !isTown && FISH_KINDS.length > 0 && FISH_KINDS.every((k) => ownerFish[k]);
        st.mineAll = mineAll;
        st.hung = isTown
          ? rows.reduce((s, r) => s + (DECOS[r.kind] ? DECOS[r.kind].cost : 0), 0)
          : owned.reduce((s, r) => s + r.spent, 0);
        st.loaded = true;
        st.err = "";
      } catch (e) {
        if (!quiet) st.err = e.message;
      }
      draw();
    }

    // ---- layout of the panel ----
    function frame() {
      const lg = me();
      const whose = isTown ? "The town tree" : `${display || tree}'s tree`;
      let account;
      if (readOnly) {
        account = `<span class="xt-note">${isTown ? "The town tree" : "Kept forever"}, as it was on 6 January ${season + 1}.</span>`;
      } else if (!lg) {
        account = `<button type="button" class="xt-login-btn">Log in to decorate</button>
          <span class="xt-note">Get a code: <code>/pm ${esc(BOT)} login</code></span>`;
      } else {
        account = `<span class="xt-note">Decorating as <b>${esc(lg.display || lg.player)}</b></span>
          <button type="button" class="xt-logout link-btn">Log out</button>`;
      }
      const heart = isTown
        ? ""
        : `<button type="button" class="xt-heart" aria-pressed="false" ${readOnly ? "disabled" : ""}><span aria-hidden="true">♥</span> <b>0</b><span class="sr-only"> hearts</span></button>`;
      el.innerHTML = `
        <div class="xt-bar">${account}${heart}</div>
        <div class="xt-stage">
          <svg class="xt-svg" role="img" aria-label="${esc(whose)}"></svg>
          <div class="xt-zoom" role="group" aria-label="Zoom">
            <button type="button" data-zoom="in" aria-label="Zoom in">+</button>
            <button type="button" data-zoom="out" aria-label="Zoom out">&minus;</button>
            <button type="button" data-zoom="fit">Fit</button>
          </div>
        </div>
        <div class="xt-tools"></div>
        <p class="xt-msg" aria-live="polite"></p>`;
      el.querySelector(".xt-login-btn")?.addEventListener("click", () => openLogin());
      el.querySelector(".xt-logout")?.addEventListener("click", () => {
        setLogin(null);
        mounted.forEach((m) => m.el.isConnected && m.refresh());
      });
      el.querySelectorAll("[data-zoom]").forEach((b) => b.addEventListener("click", () => zoom(b.dataset.zoom)));
      el.querySelector(".xt-heart")?.addEventListener("click", () => toggleHeart());
      wire();
    }

    let fitBox = null;
    function draw() {
      const who = JSON.stringify(me());
      if (!el.querySelector(".xt-svg") || st.frameFor !== who) {
        frame();
        st.frameFor = who;
      }
      const svg = el.querySelector(".xt-svg");
      const stage = el.querySelector(".xt-stage");
      stage.classList.toggle("editing", canEdit());
      if (st.err && !st.loaded) {
        svg.innerHTML = "";
        msg(`Couldn't load the tree. ${st.err}`);
        return;
      }
      const list = items();
      const tiers = tiersFor(list);
      placeAutos(list, tiers);
      const { svg: body, size } = treeMarkup(tiers, st.hung, hash(tree));
      const gifts = presentsMarkup(st.presents, size, tiers);
      const lg = me();
      const mine = (d) => !!lg && d.owner === lg.player && canEdit();
      // auto-placed decorations sit behind placed ones
      const decos = [...list.filter((d) => d.auto), ...list.filter((d) => !d.auto)];
      svg.classList.toggle("full-set", !!st.fullSet);
      svg.innerHTML = `<g class="xt-tree${st.hung >= LEVELS.golden ? " golden-star" : ""}">${body}</g>${gifts.svg}${decos
        .map((d) => decoMarkup(d, mine(d), st.sel === String(d.id)))
        .join("")}`;
      svg.setAttribute("aria-label", `${isTown ? "The town tree" : `${display || tree}'s tree`} with ${list.length} ${list.length === 1 ? "decoration" : "decorations"}`);
      svg.setAttribute("shape-rendering", "crispEdges");
      svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
      const half = Math.max(size.half, gifts.reach);
      fitBox = { x: -half - 6, y: -6, w: half * 2 + 13, h: size.height + 10 };
      if (!st.view || !st.zoomed) st.view = { ...fitBox }; // follow the tree as it grows until they zoom
      setView();
      st.list = list;
      st.tiers = tiers;
      tools();
      heartUI();
    }

    function tools() {
      const box_ = el.querySelector(".xt-tools");
      const list = st.list || [];
      const summary = list.length
        ? `${num(list.length)} ${list.length === 1 ? "decoration" : "decorations"}${isTown ? ` from ${new Set(list.map((d) => d.owner)).size} anglers` : `, ${num(st.hung)} Ornaments`}`
        : isTown ? "Nobody has decorated the town tree yet." : "No decorations yet.";
      const fmtWeek = (w) => new Date(`${w}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
      const full =
        (st.fullSet ? ` <span class="xt-full">Full set of Christmas fish!</span>` : "") +
        (st.totw.length ? ` <span class="xt-full">Tree of the Week (${st.totw.map(fmtWeek).join(", ")})</span>` : "") +
        (st.presents.length ? ` ${num(st.presents.length)} ${st.presents.length === 1 ? "present" : "presents"} underneath.` : "");
      const goalLine = isTown ? townGoalHTML(list.length) : "";
      if (readOnly) {
        box_.innerHTML = `<p class="xt-summary">${summary}.${full}</p>${goalLine}`;
        return;
      }
      if (!canEdit()) {
        const lg = me();
        const yours = lg && !isTown ? ` <a href="#/p/${encodeURIComponent(lg.player)}">Decorate your own tree</a>` : "";
        box_.innerHTML = `<p class="xt-summary">${summary}.${full}${yours}</p>${goalLine}
          <p class="xt-help">Buy decorations in game: <code>/pm ${esc(BOT)} hang bell</code>${isTown ? `, or <code>hang town bell</code> to put one here` : ""}.</p>`;
        return;
      }
      const b = box();
      const sel = st.sel && (st.list || []).find((d) => String(d.id) === st.sel);
      const button = (k) => {
        const n = b[k];
        return `<button type="button" class="xt-kind" data-kind="${k}" aria-pressed="${st.armed === k}" ${n ? "" : "disabled"}>
          <svg viewBox="${DECOS[k].fish ? "-6 -6 12 12" : "-4.5 -4.5 9 9"}" aria-hidden="true" shape-rendering="crispEdges">${decoArt(k, k === "bauble" ? 0 : 2)}</svg>
          <span>${esc(DECOS[k].fish || DECOS[k].name)}</span><b>${num(n)}</b></button>`;
      };
      const buttons = BUY_KINDS.map(button).join("");
      // fish ornaments: only the ones they've unlocked (caught) show up
      const fishes = FISH_KINDS.filter((k) => st.myOwned[k]);
      const fishRow = fishes.length
        ? `<div class="xt-box"><span class="xt-box-label">Fish ornaments</span>${fishes.map(button).join("")}</div>`
        : `<p class="xt-help">Catch Christmas fish to unlock free fish ornaments (${FISH_KINDS.length} to find).</p>`;
      const earned = EARNED_KINDS.filter((k) => st.myOwned[k]);
      const earnedRow = earned.length
        ? `<div class="xt-box"><span class="xt-box-label">Rare</span>${earned.map(button).join("")}</div>`
        : "";
      const howto = st.armed
        ? `Click the tree to hang your ${esc(DECOS[st.armed].fish || DECOS[st.armed].name.toLowerCase())}.`
        : isTown
          ? "Pick something from your box, then click the tree. Drag your own decorations to move them."
          : "Drag any of your decorations to move it. Faded ones aren't placed yet.";
      box_.innerHTML = `
        <p class="xt-summary">${summary}.${full}</p>
        ${goalLine}
        <div class="xt-box"><span class="xt-box-label">Your box</span>${buttons}</div>
        ${fishRow}
        ${earnedRow}
        <p class="xt-help">${howto} Buy more in game: <code>/pm ${esc(BOT)} hang bell</code></p>
        ${sel && !sel.auto ? `<p class="xt-sel">Selected: ${esc(DECOS[sel.kind].name)} <button type="button" class="xt-remove">Take it off</button></p>` : ""}`;
      box_.querySelectorAll(".xt-kind").forEach((btn) =>
        btn.addEventListener("click", () => {
          touched();
          st.armed = st.armed === btn.dataset.kind ? null : btn.dataset.kind;
          st.sel = null;
          draw();
        })
      );
      box_.querySelector(".xt-remove")?.addEventListener("click", () => removeSel());
    }

    function townGoalHTML(n) {
      const next = TOWN_GOALS.find((g) => n < g.at);
      if (!next) return TOWN_GOALS.length ? `<p class="xt-goal done">Every town goal reached. What a tree!</p>` : "";
      const prev = TOWN_GOALS.filter((g) => g.at <= n).pop();
      const from = prev ? prev.at : 0;
      const pct = Math.round(((n - from) / (next.at - from)) * 100);
      const prize = [
        next.coins ? `${num(next.coins)} coins` : "",
        next.lures ? `${next.lures} Glow Lures` : "",
        next.golden ? `Golden Bobber (${next.golden} casts)` : "",
        next.deco && SPECIAL[next.deco] ? SPECIAL[next.deco].name : "",
        next.title ? `the ${next.title} title` : "",
      ].filter(Boolean);
      const hour = next.goldenHour ? ` Plus a ${next.goldenHour}-minute Golden Hour for the whole server.` : "";
      return `<div class="xt-goal">
          <p><b>Next town goal: ${num(next.at)} decorations</b> (${num(next.at - n)} to go)</p>
          <div class="xt-goal-bar" role="progressbar" aria-valuemin="${from}" aria-valuemax="${next.at}" aria-valuenow="${n}"><i style="width:${pct}%"></i></div>
          <p class="xt-help">Everyone with a decoration on the town tree wins ${esc(prize.join(", "))}.${hour}</p>
        </div>`;
    }

    function msg(text) {
      const p = el.querySelector(".xt-msg");
      if (p) p.textContent = text || "";
    }

    // ---- zoom and pan ----
    function setView() {
      const v = st.view;
      el.querySelector(".xt-svg").setAttribute("viewBox", `${v.x} ${v.y} ${v.w} ${v.h}`);
    }
    function zoom(how, cx, cy) {
      touched();
      st.zoomed = how !== "fit";
      if (how === "fit") st.view = { ...fitBox };
      else {
        const f = how === "in" ? 0.7 : 1 / 0.7;
        const v = st.view;
        const w = Math.min(fitBox.w * 1.2, Math.max(24, v.w * f));
        const h = (v.h / v.w) * w;
        const px = cx ?? v.x + v.w / 2;
        const py = cy ?? v.y + v.h / 2;
        st.view = { x: px - ((px - v.x) * w) / v.w, y: py - ((py - v.y) * h) / v.h, w, h };
      }
      setView();
    }
    function toTree(e) {
      const svg = el.querySelector(".xt-svg");
      const pt = svg.createSVGPoint();
      pt.x = e.clientX;
      pt.y = e.clientY;
      return pt.matrixTransform(svg.getScreenCTM().inverse());
    }
    function snap(x, y) {
      const bottom = G.size(st.tiers).branchesBottom;
      y = Math.min(bottom - 1.5, Math.max(5, y));
      const hw = Math.max(0, G.halfWidth(y, st.tiers) - 1.5);
      x = Math.min(hw, Math.max(-hw, x));
      return { x: Math.round(x * 2) / 2, y: Math.round(y * 2) / 2 };
    }

    // ---- saving ----
    async function save(d, x, y) {
      const lg = me();
      const before = { x: d.x, y: d.y };
      const fresh = d.auto || d.fromBox;
      const res = await api.place(lg, tree, d.kind, x, y, fresh ? null : Number(d.id));
      if (!res || !res.ok) {
        if (res && /log in/i.test(res.error || "")) setLogin(null);
        msg(res ? res.error : "Couldn't save that. Try again.");
        Object.assign(d, before);
        await load();
        return;
      }
      msg("");
      await load();
      st.sel = String(res.id);
      draw();
    }
    // hearts: one per angler per tree, not your own
    function heartUI() {
      const b = el.querySelector(".xt-heart");
      if (!b) return;
      const lg = me();
      const mine = !!lg && lg.player === tree;
      const liked = !!lg && st.likers.includes(lg.player);
      b.querySelector("b").textContent = num(st.likers.length);
      b.setAttribute("aria-pressed", String(liked));
      b.title = readOnly ? "Hearts this tree got" : mine ? "Hearts from other anglers" : liked ? "Take your heart back" : lg ? "Give this tree a heart" : "Log in to give this tree a heart";
      b.classList.toggle("own", mine);
    }
    async function toggleHeart() {
      const lg = me();
      if (readOnly) return;
      if (!lg) return openLogin();
      if (lg.player === tree) return msg("Hearts are for other people's trees. Share yours so they can heart it!");
      touched();
      const on = !st.likers.includes(lg.player);
      st.likers = on ? [...st.likers, lg.player] : st.likers.filter((n) => n !== lg.player);
      heartUI();
      const res = await api.like(lg, tree, on);
      if (!res || !res.ok) {
        if (res && /log in/i.test(res.error || "")) setLogin(null);
        msg(res ? res.error : "Couldn't save that heart.");
        await load();
        return;
      }
      msg("");
    }

    async function removeSel() {
      const d = (st.list || []).find((x) => String(x.id) === st.sel);
      if (!d || d.auto) return;
      st.sel = null;
      const res = await api.remove(me(), Number(d.id));
      msg(res && res.ok ? `${DECOS[d.kind].name} is back in your box.` : (res && res.error) || "Couldn't take that off.");
      await load();
    }

    // ---- pointer: drag decorations, click to hang, drag the background to pan ----
    function wire() {
      const svg = el.querySelector(".xt-svg");
      let down = null;
      svg.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        touched();
        const g = e.target.closest(".deco.mine");
        const p = toTree(e);
        down = { x: e.clientX, y: e.clientY, p, view: { ...st.view }, moved: false };
        if (g && canEdit()) {
          const d = st.list.find((x) => String(x.id) === g.dataset.id);
          if (d) down.deco = { d, g, dx: p.x - d.x, dy: p.y - d.y };
        }
        svg.setPointerCapture(e.pointerId);
      });
      svg.addEventListener("pointermove", (e) => {
        if (!down) return;
        if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) down.moved = true;
        if (!down.moved) return;
        if (down.deco) {
          st.dragging = true;
          const p = toTree(e);
          const s = snap(p.x - down.deco.dx, p.y - down.deco.dy);
          down.deco.g.setAttribute("transform", `translate(${s.x} ${s.y}) scale(${DECO_SCALE})`);
          down.deco.at = s;
        } else {
          // pan
          const p = toTree(e);
          const v = st.view;
          st.zoomed = true;
          v.x -= p.x - down.p.x;
          v.y -= p.y - down.p.y;
          setView();
        }
      });
      const up = (e) => {
        if (!down) return;
        const was = down;
        down = null;
        st.dragging = null;
        if (was.deco && was.moved && was.deco.at) {
          const { d, at } = was.deco;
          d.x = at.x;
          d.y = at.y;
          save(d, at.x, at.y);
          return;
        }
        if (was.moved) return; // a pan
        if (was.deco) {
          st.sel = st.sel === String(was.deco.d.id) ? null : String(was.deco.d.id);
          st.armed = null;
          draw();
          return;
        }
        if (st.armed && canEdit() && e.type === "pointerup") {
          const kind = st.armed;
          const s = snap(was.p.x, was.p.y);
          if (!isTown) {
            // own tree: use one of the auto-hung ones of that kind, if any
            const auto = st.list.find((d) => d.auto && d.kind === kind);
            if (auto) {
              st.armed = box()[kind] > 1 ? kind : null;
              save(auto, s.x, s.y);
              return;
            }
          }
          st.armed = box()[kind] > 1 ? kind : null;
          save({ id: "new", kind, fromBox: true, x: s.x, y: s.y }, s.x, s.y);
          return;
        }
        if (st.sel) {
          st.sel = null;
          draw();
        }
      };
      svg.addEventListener("pointerup", up);
      svg.addEventListener("pointercancel", up);
      svg.addEventListener(
        "wheel",
        (e) => {
          if (!e.ctrlKey && !e.metaKey && st.view.w >= fitBox.w) return; // let the page scroll until zoomed in
          e.preventDefault();
          const p = toTree(e);
          zoom(e.deltaY < 0 ? "in" : "out", p.x, p.y);
        },
        { passive: false }
      );
    }

    el.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && (st.armed || st.sel)) {
        st.armed = null;
        st.sel = null;
        draw();
      }
    });
    draw();
    load();
    return ctl;
  }

  // ---------- the login box ----------
  let dialog = null;
  function openLogin() {
    if (!dialog) {
      dialog = document.createElement("dialog");
      dialog.className = "xt-dialog";
      dialog.innerHTML = `
        <form method="dialog" class="xt-login">
          <h2>Log in to decorate</h2>
          <p>In FlatMMO, send <code>/pm ${esc(BOT)} login</code>. The bot messages you a secret code.</p>
          <label>Your FlatMMO name <input name="player" autocomplete="username" spellcheck="false" required maxlength="30"></label>
          <label>Code from the bot <input name="code" autocomplete="one-time-code" spellcheck="false" required maxlength="20"></label>
          <p class="xt-login-msg" aria-live="polite"></p>
          <div class="xt-login-actions">
            <button type="submit" class="primary" value="go">Log in</button>
            <button type="button" class="link-btn" data-close>Cancel</button>
          </div>
          <p class="xt-small">Never type your FlatMMO password here. This only needs the code, and it only lets you move your own decorations.</p>
        </form>`;
      document.body.append(dialog);
      dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
      dialog.querySelector("form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const f = e.target;
        const player = f.player.value.trim();
        const code = f.code.value.trim();
        const out = dialog.querySelector(".xt-login-msg");
        out.textContent = "Checking…";
        const demo = [...mounted].some((m) => m.el.dataset.demo === "1");
        let res;
        try {
          res = await backendFor(demo).login(player, code);
        } catch {
          res = { ok: false, error: "Couldn't reach the pond. Try again in a minute." };
        }
        if (!res || !res.ok) {
          out.textContent = (res && res.error) || "That didn't work.";
          return;
        }
        setLogin({ player: res.player, display: res.display, code });
        f.code.value = "";
        out.textContent = "";
        dialog.close();
        mounted.forEach((m) => m.el.isConnected && m.refresh());
      });
    }
    dialog.querySelector(".xt-login-msg").textContent = "";
    dialog.showModal();
    dialog.querySelector("input[name=player]").focus();
  }

  // keep trees fresh without fighting someone who's decorating
  setInterval(() => {
    for (const m of [...mounted]) {
      if (!m.el.isConnected) mounted.delete(m);
      else if (!document.hidden && Date.now() - lastTouch > 90 * 1000 && !m.busy()) m.refresh();
    }
  }, 60 * 1000);

  window.XTREE = {
    TOWN,
    mount(el, opts) {
      el.dataset.demo = opts.demo ? "1" : "0";
      return mount(el, opts);
    },
    // true while someone is mid-edit, so the page doesn't redraw underneath them
    busy: () => Date.now() - lastTouch < 90 * 1000 || [...mounted].some((m) => m.el.isConnected && m.busy()),
    loggedIn: () => !!login(),
    art: (kind, v = 0) => decoArt(kind, v), // one decoration's drawing (used for previews)
  };
})();
