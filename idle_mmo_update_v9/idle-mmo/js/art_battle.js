'use strict';
/* =====================================================================
   Battle art: per-area backdrops, textured enemy sprites, icons.
   Enemies/icons reuse the shape code in draw.js, rendered at art-pixel
   resolution, then given extra detail strokes and the finishing filter.
   ===================================================================== */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
function ditherBand(c, x0, y0, w, h, top, bot, steps) {
  const A = hexRGB(top), B = hexRGB(bot);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = (y / Math.max(1, h - 1)) * (steps - 1), lo = Math.floor(v), fr = v - lo, st = (BAYER[(y & 3) * 4 + (x & 3)] + 0.5) / 16 < fr ? lo + 1 : lo, t = st / (steps - 1);
    PX(c, rgbHex(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t), x0 + x, y0 + y);
  }
}
function groundTex(c, y0, w, h, pal, seed, sc) {
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const persp = 1 + y / h * 0.8;
    const v = vnoise(x / (sc * 1.4), y / sc * persp, seed) * 0.6 + hash2(x, y, seed + 2) * 0.4;
    PX(c, pal[Math.min(pal.length - 1, Math.floor(v * pal.length))], x, y0 + y);
  }
}
function cloud(c, x, y, s, col) { col = col || '#ffffff'; for (const [dx, dy, r] of [[0, 0, 7], [8, -3, 9], [17, 0, 7], [8, 2, 8]]) disc(c, x + dx * s, y + dy * s, r * s, col); for (const [dx, dy, r] of [[2, 3, 5], [10, 4, 6]]) disc(c, x + dx * s, y + dy * s, r * s, mixc(col, '#7a8aa8', 0.22)); }
function hills(c, y, w, col, amp, seed, freq) { for (let x = 0; x < w; x++) { const h = Math.round(amp * (vnoise(x / (freq || 30), seed, seed) * 0.8 + vnoise(x / 9, seed, seed + 1) * 0.2)); FR(c, col, x, y - h, 1, h + 40); } }
function dtree(c, x, y, s, a, b) { FR(c, '#4a301a', x - 1, y - 8 * s, 2 * s, 8 * s); disc(c, x, y - 11 * s, 6 * s, a); disc(c, x - 2 * s, y - 13 * s, 3.5 * s, b); }

const BACKDROPS = {
  fields(c, W, H, G) {
    ditherBand(c, 0, 0, W, G, '#5d9be0', '#cfe8f7', 9); disc(c, 300, 28, 11, '#fff4b8'); disc(c, 300, 28, 8, '#fffbe0');
    hills(c, G - 26, W, '#7fb86a', 22, 3, 55); hills(c, G - 12, W, '#5da04a', 16, 7, 40);
    for (let i = 0; i < 40; i++) { const x = hash2(i, 1, 9) * W, y = G - 22 + hash2(i, 2, 9) * 18; PX(c, '#4a8a3c', x, y); }
    for (let x = 6; x < W; x += 14) { FR(c, '#8a5a30', x, G - 14, 2, 8); } FR(c, '#a8703a', 0, G - 12, W, 1); FR(c, '#a8703a', 0, G - 8, W, 1);
    groundTex(c, G, W, H - G, ['#356c2c', '#3d7433', '#46803a', '#4f8c40', '#5a9847'], 5, 3);
    for (let i = 0; i < 70; i++) { const x = hash2(i, 3, 5) * W, y = G + 3 + hash2(i, 4, 5) * (H - G - 4); const col = hash2(i, 5, 5) > 0.5 ? '#79b95a' : '#2a5f25'; PX(c, col, x, y); PX(c, col, x - 1, y - 1); PX(c, col, x + 1, y - 1); }
    for (let i = 0; i < 16; i++) { const x = hash2(i, 6, 5) * W, y = G + 6 + hash2(i, 7, 5) * (H - G - 10); PX(c, ['#ff7eb6', '#ffd23f', '#ffffff'][i % 3], x, y); }
  },
  beach(c, W, H, G) {
    ditherBand(c, 0, 0, W, G - 30, '#4aa8e8', '#bfe9f5', 8);
    ditherBand(c, 0, G - 30, W, 22, '#1f7fc4', '#3ec0d8', 6);
    for (let i = 0; i < 90; i++) { const x = hash2(i, 1, 4) * W, y = G - 30 + hash2(i, 2, 4) * 20; FR(c, '#bfefff', x, y, 2 + hash2(i, 3, 4) * 4, 1); }
    FR(c, '#e9f8ff', 0, G - 9, W, 2); for (let x = 0; x < W; x += 3) PX(c, '#ffffff', x, G - 9 + (Math.sin(x / 5) > 0 ? 1 : 0));
    groundTex(c, G - 8, W, H - G + 8, ['#c9a96a', '#d6b87a', '#e2c78c', '#ecd69f', '#f3e2b4'], 6, 3);
    for (let i = 0; i < 40; i++) { const x = hash2(i, 5, 6) * W, y = G + hash2(i, 6, 6) * (H - G); PX(c, '#b4955a', x, y); }
    for (const [x, s] of [[24, 1], [330, 0.85]]) { FR(c, '#7a5a30', x, G - 36 * s, 3, 40 * s); for (let a = 0; a < 6; a++) { const an = -Math.PI * 0.95 + a * 0.35; for (let k = 0; k < 15; k++) { const t = k / 15; FR(c, a % 2 ? '#3f9a3f' : '#2f7a2f', x + 1 + Math.cos(an) * k * 1.6 * s, G - 36 * s + Math.sin(an) * k * 0.9 * s + t * t * 10, 2, 2); } } }
    for (const [x, y] of [[90, G + 10], [200, G + 24], [270, G + 8]]) { ell(c, x, y, 5, 3, '#f09ab0'); ell(c, x, y - 1, 4, 2, '#ffc4d4'); }
  },
  forest(c, W, H, G) {
    ditherBand(c, 0, 0, W, G, '#1c3b2a', '#4e8a52', 8);
    for (let i = 0; i < 6; i++) { const x = 30 + i * 62; poly(c, [x, 0, x + 14, 0, x + 40, G, x + 18, G], 'rgba(255,240,170,0.09)'); }
    for (let x = 0; x < W; x += 20) { const h = 40 + hash2(x, 1, 3) * 30; disc(c, x, G - h, 14 + hash2(x, 2, 3) * 6, '#1f4a2a'); FR(c, '#27352a', x - 2, G - h, 4, h); }
    for (let x = 6; x < W; x += 38) { const h = 30 + hash2(x, 4, 3) * 26; FR(c, '#4a3220', x - 5, 0, 10, G - 4); FR(c, '#5e4129', x - 5, 0, 3, G - 4); FR(c, '#33210f', x + 3, 0, 2, G - 4); disc(c, x, G - 8, 12 + hash2(x, 5, 3) * 5, '#2a6a30'); disc(c, x - 3, G - 11, 6, '#388a3a'); }
    groundTex(c, G, W, H - G, ['#26521f', '#2c5e25', '#336b2b', '#3c7a32', '#4a8a3a'], 7, 3);
    for (let i = 0; i < 60; i++) { const x = hash2(i, 1, 8) * W, y = G + hash2(i, 2, 8) * (H - G); const k = i % 4; if (k === 0) { PX(c, '#8a5a2c', x, y); PX(c, '#a8703a', x + 1, y); } else if (k === 1) { PX(c, '#79b95a', x, y); PX(c, '#79b95a', x - 1, y - 1); PX(c, '#79b95a', x + 1, y - 1); } else PX(c, '#1c3a18', x, y); }
    for (const [x, y] of [[40, G + 18], [300, G + 14]]) { ell(c, x, y, 7, 3, '#5a4a38'); ell(c, x, y - 2, 5, 3, '#c0392b'); PX(c, '#fff', x - 2, y - 3); PX(c, '#fff', x + 1, y - 2); FR(c, '#e8dcc0', x - 1, y, 2, 3); }
  },
  caves(c, W, H, G) {
    texNoise(c, 0, 0, W, G, ['#14121a', '#1c1824', '#241f2f', '#2c2638', '#352d44'], 2, 4);
    for (let x = 0; x < W; x += 6) { const h = 8 + hash2(x, 1, 4) * 34; poly(c, [x - 5, 0, x + 6, 0, x + hash2(x, 2, 4) * 3, h], '#3a3248'); poly(c, [x - 5, 0, x, 0, x, h * 0.9], '#4a405a'); }
    for (const [x, col] of [[60, '#4dd2ff'], [150, '#b44dff'], [230, '#4dd2ff'], [310, '#ff7ad9']]) { const y = G - 30 + (x % 3) * 6; for (let k = -1; k <= 1; k++) { poly(c, [x + k * 5 - 2, y + 20, x + k * 5, y - 8 - (1 - Math.abs(k)) * 8, x + k * 5 + 2, y + 20], mixc(col, '#ffffff', 0.15 * (k + 2) / 3)); } disc(c, x, y + 8, 22, col.replace('#', '#') + '18'); }
    for (const [x, y] of [[100, G - 10], [210, G - 16], [280, G - 6]]) { FR(c, '#cdb8e0', x, y, 2, 6); disc(c, x + 1, y, 4, '#6ae0ff'); disc(c, x, y - 1, 2, '#c8f4ff'); }
    groundTex(c, G, W, H - G, ['#2a2430', '#332c3c', '#3d3548', '#483f55', '#554b64'], 8, 3);
    for (let i = 0; i < 30; i++) { const x = hash2(i, 1, 9) * W, y = G + 3 + hash2(i, 2, 9) * (H - G - 6); ell(c, x, y, 3, 1.5, '#5e5470'); PX(c, '#7a6e90', x - 1, y - 1); }
  },
  swamp(c, W, H, G) {
    ditherBand(c, 0, 0, W, G, '#3a4a3a', '#8aa07a', 8);
    disc(c, 80, 40, 12, '#cfd8a8'); disc(c, 80, 40, 9, '#e6ecc0');
    for (let i = 0; i < 5; i++) { const x = 20 + i * 80 + hash2(i, 1, 2) * 20; FR(c, '#2a2a22', x, 20 - i % 2 * 6, 4, G - 14 + i % 2 * 6); for (let b = 0; b < 3; b++) { const by = 40 + b * 18; FR(c, '#2a2a22', x + (b % 2 ? 4 : -14), by, 14, 2); disc(c, x + (b % 2 ? 16 : -14), by + 6, 4, '#4a6a3a'); disc(c, x + (b % 2 ? 14 : -12), by + 8, 3, '#5a7a44'); } }
    for (let i = 0; i < 7; i++) { const x = hash2(i, 5, 5) * W, y = 20 + hash2(i, 6, 5) * 80; ell(c, x, y, 40, 6, 'rgba(210,225,200,0.13)'); }
    groundTex(c, G, W, H - G, ['#2a3a24', '#31432a', '#3b5030', '#3f5a3a', '#2e4a44'], 10, 3);
    for (let i = 0; i < 6; i++) { const x = 20 + hash2(i, 7, 5) * (W - 60), y = G + 6 + hash2(i, 8, 5) * (H - G - 14); ell(c, x, y, 22, 5, '#243a3a'); ell(c, x, y - 1, 20, 3, '#3a5a54'); for (let k = 0; k < 5; k++) PX(c, '#6aa090', x - 14 + k * 7, y); }
    for (let i = 0; i < 22; i++) { const x = hash2(i, 9, 5) * W, y = G + 3 + hash2(i, 10, 5) * (H - G - 4); FR(c, '#5a7a3a', x, y - 4, 1, 4); FR(c, '#5a3a22', x - 1, y - 7, 3, 3); }
    for (const [x, y] of [[100, G - 6], [250, G - 12]]) { disc(c, x, y, 6, 'rgba(120,255,170,0.18)'); disc(c, x, y, 2, '#c8ffd8'); }
  },
  ghost(c, W, H, G) {
    ditherBand(c, 0, 0, W, G, '#0d0a1f', '#3a2f5a', 8); disc(c, 290, 34, 15, '#e8e8ff'); disc(c, 284, 30, 11, '#fbfbff'); for (const [x, y, r] of [[286, 40, 3], [294, 32, 2]]) disc(c, x, y, r, '#c8c8e8');
    for (let i = 0; i < 40; i++) PX(c, '#ffffff', hash2(i, 1, 3) * W, hash2(i, 2, 3) * 70);
    texBrick(c, 0, 0, W, G, '#2c2640', '#1a1530', 5); FR(c, 'rgba(10,8,25,0.55)', 0, 0, W, G);
    for (const x of [50, 150, 250]) { FR(c, '#100c20', x - 1, 20, 36, 60); FR(c, '#8aa0d0', x + 1, 22, 32, 56); FR(c, '#a8bce8', x + 1, 22, 32, 8); FR(c, '#100c20', x + 16, 22, 2, 56); FR(c, '#100c20', x + 1, 48, 32, 2); poly(c, [x + 4, 78, x + 20, 22, x + 30, 22, x + 14, 78], 'rgba(255,255,255,0.12)'); FR(c, '#3a2a50', x - 3, 78, 40, 3); }
    for (const x of [100, 200, 305]) { FR(c, '#5a4a3a', x, 60, 2, 34); FR(c, '#ffb347', x - 1, 54, 4, 6); disc(c, x + 1, 56, 7, 'rgba(255,170,60,0.18)'); PX(c, '#fff4c0', x + 1, 56); }
    groundTex(c, G, W, H - G, ['#2a1f2e', '#33263a', '#3d2e45', '#47364f'], 11, 3);
    for (let y = G + 2; y < H; y += 7) FR(c, 'rgba(0,0,0,0.35)', 0, y, W, 1); for (let x = 0; x < W; x += 24) for (let y = G; y < H; y += 14) FR(c, 'rgba(0,0,0,0.25)', x + ((y - G) / 14 % 2) * 12, y, 1, 7);
    for (let i = 0; i < 4; i++) { ell(c, 40 + i * 90, G + 20 + (i % 2) * 8, 28, 3, 'rgba(180,200,255,0.08)'); }
  },
  ice(c, W, H, G) {
    ditherBand(c, 0, 0, W, G, '#8fb8e8', '#e8f6ff', 9);
    for (let i = 0; i < 70; i++) PX(c, '#ffffff', hash2(i, 1, 3) * W, hash2(i, 2, 3) * G);
    for (const [x, h, w] of [[40, 62, 60], [140, 82, 70], [250, 70, 64], [335, 54, 50]]) { poly(c, [x - w, G - 10, x, G - 10 - h, x + w, G - 10], '#8aa8c8'); poly(c, [x - w, G - 10, x, G - 10 - h, x + 2, G - 10], '#b8d0ea'); poly(c, [x, G - 10 - h, x - 14, G - 10 - h + 24, x + 10, G - 10 - h + 18], '#ffffff'); poly(c, [x, G - 10 - h, x + 16, G - 10 - h + 26, x + 4, G - 10 - h + 20], '#e8f4ff'); }
    for (const x of [30, 310]) { for (let k = 0; k < 3; k++) { poly(c, [x + k * 7 - 4, G - 4, x + k * 7, G - 36 + k * 5, x + k * 7 + 4, G - 4], ['#bff0ff', '#9adcf5', '#d8f8ff'][k]); } }
    groundTex(c, G - 6, W, H - G + 6, ['#c4d8ee', '#d4e4f4', '#e2eefa', '#eef6ff', '#ffffff'], 12, 3);
    for (let i = 0; i < 12; i++) { const x = hash2(i, 1, 13) * W, y = G + hash2(i, 2, 13) * (H - G - 4); poly(c, [x, y, x + 14, y - 2, x + 22, y + 3, x + 6, y + 4], 'rgba(120,180,230,0.35)'); }
    for (let i = 0; i < 50; i++) { const x = hash2(i, 3, 13) * W, y = G + hash2(i, 4, 13) * (H - G); PX(c, hash2(i, 5, 13) > 0.5 ? '#ffffff' : '#9ac0e0', x, y); }
  },
  volcano(c, W, H, G) {
    ditherBand(c, 0, 0, W, G, '#2a0f10', '#d9582a', 9);
    for (let i = 0; i < 6; i++) ell(c, 50 + i * 60, 22 + (i % 3) * 14, 36, 9, 'rgba(40,20,20,0.45)');
    poly(c, [100, G - 8, 150, 20, 190, 14, 250, G - 8], '#3a2420'); poly(c, [100, G - 8, 150, 20, 160, 20, 140, G - 8], '#5a3a30'); poly(c, [150, 20, 190, 14, 186, 28, 156, 28], '#ff6a1c'); poly(c, [160, 18, 184, 15, 180, 22, 164, 24], '#ffd23f');
    for (let k = 0; k < 7; k++) FR(c, hash2(k, 1, 3) > 0.5 ? '#ff7a2a' : '#ffae3a', 168 + (k - 3) * 3, 28 + k * 9, 2, 8 + k % 3 * 3);
    poly(c, [0, G - 8, 40, G - 40, 100, G - 8], '#2a1816'); poly(c, [230, G - 8, 300, G - 44, 360, G - 8], '#2a1816');
    groundTex(c, G, W, H - G, ['#1c1414', '#241a18', '#2e2220', '#3a2c28', '#483832'], 14, 3);
    for (let i = 0; i < 9; i++) { let x = hash2(i, 1, 15) * W, y = G + hash2(i, 2, 15) * 10; for (let k = 0; k < 14; k++) { x += (hash2(i, k, 16) - 0.35) * 8; y += 2 + hash2(i, k, 17) * 3; if (y > H) break; FR(c, '#ff6a1c', x, y, 2, 2); PX(c, '#ffd23f', x, y); } }
    for (let i = 0; i < 24; i++) PX(c, '#ffae3a', hash2(i, 1, 18) * W, hash2(i, 2, 18) * G);
  },
};
const BOSS_BG = { slime_king: 'caves', bone_colossus: 'ghost', bog_queen: 'swamp', ancient_dragon: 'volcano' };
function areaOfMob(mobId) { for (const k of D.AREA_ORDER) if (D.AREAS[k].mobs.some(m => m.id === mobId)) return k; return 'fields'; }
function backdropKey(b) { return b.bossId ? (BOSS_BG[b.bossId] || 'caves') : areaOfMob(b.mob && b.mob.id); }
function backdropFor(b) {
  const key = backdropKey(b), id = key + (b.bossId ? '!' : '');
  return artGet('bg_' + id, () => {
    const W = BW / PXS, H = BH / PXS, G = 135, cv = mkCanvas(W, H), c = ctx2(cv);
    BACKDROPS[key](c, W, H, G);
    ell(c, 85, G + 4, 40, 6, 'rgba(0,0,0,0.38)'); ell(c, 85, G + 9, 28, 4, 'rgba(0,0,0,0.25)'); ell(c, 270, G + 9, 46, 7, 'rgba(0,0,0,0.38)'); ell(c, 270, G + 9, 32, 4.5, 'rgba(0,0,0,0.25)');
    if (b.bossId) { c.fillStyle = 'rgba(30,0,40,0.32)'; c.fillRect(0, 0, W, H); const g = c.createRadialGradient(W * 0.75, 100, 20, W * 0.75, 100, 130); g.addColorStop(0, 'rgba(180,60,255,0.18)'); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(0, 0, W, H); }
    // vignette
    const vg = c.createRadialGradient(W / 2, H / 2, H * 0.45, W / 2, H / 2, W * 0.62); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.38)'); c.fillStyle = vg; c.fillRect(0, 0, W, H);
    return cv;
  });
}

/* ---------- enemies ---------- */
function enemyDetail(k, sp, c1, c2, O, R, Pg, L, s) {
  const dk = shade(c1, 0.6), lt = mixc(c1, '#ffffff', 0.35), dk2 = shade(c2, 0.65);
  if (k === 'slime') {
    O(-26, 6, 26, 22, shade(c1, 0.8)); O(-22, 12, 22, 22, shade(c1, 0.68)); O(-22, -20, -16, -14, '#ffffff'); O(-12, -22, -8, -18, '#ffffffcc');
    for (const [x, y, r] of [[-18, 6, 3], [10, 10, 4], [18, -2, 2.5], [-4, 14, 2]]) { O(x - r, y - r, x + r, y + r, lt); O(x - r + 1, y - r + 1, x - 0.3, y - 0.3, '#ffffffaa'); }
    O(-8, 14, -4, 24, shade(c1, 0.75)); R(-10, 3, 10, 5, '#1a3a1a'); R(-7, 4, -4, 7, '#ffffff'); R(4, 4, 7, 7, '#ffffff');
  } else if (k === 'skeleton') {
    for (let i = 0; i < 3; i++) { L(-14, -4 + i * 8, 14, -4 + i * 8, shade(c1, 0.55), 2); L(-14, -6 + i * 8, -14, -1 + i * 8, shade(c1, 0.8), 2); } for (let i = 0; i < 6; i++) O(-2, -12 + i * 6, 2, -8 + i * 6, shade(c1, 0.7));
    for (let i = 0; i < 6; i++) R(-6 + i * 2.4, -13, -5 + i * 2.4, -10, '#e8e4d0'); R(-8, -14, 8, -13, '#1a1a1a'); L(-5, -34, -2, -26, shade(c1, 0.6), 1); R(-1, -26, 1, -20, shade(c1, 0.55)); O(-24, 8, -16, 14, c1); O(16, 8, 24, 14, c1);
    R(-14, 22, -4, 26, c1); R(4, 22, 14, 26, c1); R(-5, 20, 5, 24, shade(c1, 0.6));
  } else if (k === 'dragon') {
    for (let i = 0; i < 6; i++) L(-12 + i * 4.4, 8, -10 + i * 4.4, 8, dk, 1); for (let i = -2; i < 6; i++) { L(-12 + i * 5, -4 + i * 3, 14 + i * 5, 12, shade(c2, 0.8), 2); }
    L(-40, -20, -20, -8, dk, 2); L(-52, -36, -30, -8, dk, 2); L(40, -20, 20, -8, dk, 2); L(52, -36, 30, -8, dk, 2);
    for (let i = 0; i < 6; i++) Pg([[-18 + i * 7, -14], [-15 + i * 7, -24 + (i % 2) * 4], [-12 + i * 7, -14]], shade(c2, 0.9));
    O(52, -22, 56, -18, '#2a0a0a'); L(32, -20, 56, -16, dk, 1); R(36, -18, 38, -14, '#ffffff'); R(42, -17, 44, -13, '#ffffff'); O(47, -37, 52, -29, '#ffe066'); R(49, -37, 50.5, -29, '#201000');
    for (let i = 0; i < 5; i++) Pg([[-26 + i * 5, 24], [-24 + i * 5, 30], [-22 + i * 5, 24]], '#f0e4c0');
  } else if (k === 'beast') {
    for (let i = 0; i < 26; i++) { const x = -30 + (i * 7) % 56, y = -8 + ((i * 13) % 22); L(x, y, x + 4, y + 5, i % 2 ? dk : lt, 1); }
    L(-30, 6, -2, 10, dk, 1); O(-4, 4, 12, 14, shade(c2, 0.9)); O(33, -9, 36, -6, '#ff3b3b'); O(31, -12, 40, -8, '#00000000'); L(31, -15, 38, -13, dk, 2);
    Pg([[19, -22], [22, -31], [26, -22]], shade(c2, 1)); Pg([[31, -22], [36, -31], [39, -22]], shade(c2, 1)); O(40, -2, 44, 2, '#1a1a1a'); L(38, 4, 42, 4, '#1a1a1a', 1);
    for (const x of [-24, -10, 8, 20]) { R(x, 24, x + 6, 27, '#222'); L(x + 1, 27, x + 1, 30, '#ddd', 1); L(x + 4, 27, x + 4, 30, '#ddd', 1); }
  } else if (k === 'bird') {
    for (let i = 0; i < 5; i++) L(-30 + i * 3, -20 + i * 5, -8 + i * 3, -6 + i * 3, shade(c2, 0.7), 2); for (let i = 0; i < 6; i++) L(-20 + i * 5, -10, -18 + i * 5, 8, shade(c1, 0.85), 1);
    O(-14, -4, 8, 14, shade(c1, 1.2)); O(16, -27, 26, -17, '#ffffff'); O(20, -26, 24, -20, '#ffd23f'); O(21, -25, 23, -22, '#111'); L(-24, -10, -34, -14, shade(c1, 0.7), 3); L(-24, -4, -36, -4, shade(c1, 0.8), 3);
    L(-8, 26, -14, 28, '#d9a03a', 2); L(-8, 26, -4, 28, '#d9a03a', 2); L(8, 26, 2, 28, '#d9a03a', 2); L(8, 26, 12, 28, '#d9a03a', 2);
  } else if (k === 'spider') {
    for (const sg of [-1, 1]) for (const ang of [-60, -30, 30, 60]) { const ex = sg * (34 + Math.abs(ang) * 0.1), ey = ang * 0.5; L(ex, ey, ex + sg * 4, ey + 12, shade(c1, 1.4), 2); O(sg * 22 - 2, ang * 0.25 - 2, sg * 22 + 2, ang * 0.25 + 2, shade(c1, 1.6)); }
    Pg([[-4, -8], [4, -8], [0, 0], [4, 8], [-4, 8], [0, 0]], c2); O(-9, -6, 0, 0, shade(c1, 1.5)); for (const [x, y] of [[12, -2], [16, -3], [20, -2], [24, -3]]) O(x - 1.6, y - 1.6, x + 1.6, y + 1.6, '#ff3030'); L(22, 4, 24, 10, '#ddd', 1); L(26, 4, 28, 10, '#ddd', 1);
    for (let i = 0; i < 12; i++) L(-14 + (i * 5) % 26, -8 + (i * 7) % 20, -13 + (i * 5) % 26, -6 + (i * 7) % 20, shade(c1, 1.7), 1);
  } else if (k === 'bat') {
    for (const sg of [-1, 1]) { L(sg * 8, -4, sg * 50, -28, shade(c2, 0.55), 2); L(sg * 8, -2, sg * 44, 0, shade(c2, 0.55), 2); L(sg * 8, 0, sg * 30, 8, shade(c2, 0.55), 2); L(sg * 36, 6, sg * 44, 0, shade(c2, 1.4), 1); }
    for (const sg of [-1, 1]) { L(sg * 2, 6, sg * 3, 10, '#ffffff', 2); } for (const sg of [-1, 1]) Pg([[sg * 8, -14], [sg * 10, -24], [sg * 3, -14]], '#a05a6a'); O(-6, 2, 6, 10, shade(c1, 1.4));
    for (let i = 0; i < 12; i++) L(-8 + (i * 3) % 16, -10 + (i * 5) % 22, -7 + (i * 3) % 16, -8 + (i * 5) % 22, shade(c1, 1.5), 1);
  } else if (k === 'golem') {
    Pg([[-26, -20], [-8, -20], [-26, -6]], shade(c1, 1.25)); Pg([[-16, -42], [0, -42], [-16, -30]], shade(c1, 1.25)); Pg([[26, 22], [8, 22], [26, 8]], shade(c1, 0.7)); Pg([[-36, -14], [-26, -14], [-36, 0]], shade(c1, 1.2));
    L(-22, -16, -12, 0, dk, 2); L(-12, 0, -18, 12, dk, 2); L(14, -18, 8, -4, dk, 2); L(8, -4, 18, 6, dk, 2); L(-8, -40, -2, -28, dk, 1); R(-4, -10, 6, -2, c2); R(-2, -8, 4, -4, '#ffffff66'); L(-26, 4, 26, 4, shade(c2, 0.9), 1);
    for (const [x, y] of [[-20, 10], [18, -12], [-4, -38]]) { O(x - 3, y - 2, x + 3, y + 2, '#4a7a3a'); } L(-36, 14, -26, 10, dk, 2);
    R(-10, -34, -4, -28, '#ffffff'); R(4, -34, 10, -28, '#ffffff'); R(-8, -33, -6, -30, c2); R(6, -33, 8, -30, c2); R(-10, 0, -9, 0, c2);
  } else if (k === 'ghost') {
    O(-34, -42, 34, 26, 'rgba(255,255,255,0.10)'); O(-30, -38, 30, 22, 'rgba(255,255,255,0.10)');
    for (let i = 0; i < 5; i++) { const x = -20 + i * 10; Pg([[x, 14], [x + 5, 30 + (i % 2) * 8], [x + 10, 14]], c1); }
    O(-18, -30, -12, -24, '#ffffff55'); O(-10, -14, -4, -12, '#00000000'); R(-6, -2, 6, 6, '#080810'); O(-16, 0, -8, 4, 'rgba(255,150,180,0.35)'); O(8, 0, 16, 4, 'rgba(255,150,180,0.35)');
    R(-9, -17, -5, -11, '#ffffff'); R(6, -17, 10, -11, '#ffffff');
  } else if (k === 'humanoid') {
    L(-14, -14, 14, 10, shade(c1, 0.8), 1); R(-14, 4, 14, 8, '#3a2a1a'); R(-3, 4, 3, 8, '#d9b34a'); O(-8, 22, 0, 28, '#2a1d12'); O(1, 22, 9, 28, '#2a1d12'); R(-14, -14, -11, 10, shade(c1, 1.2)); R(11, -14, 14, 10, shade(c1, 0.75));
    for (let i = 0; i < 4; i++) L(-12 + i * 7, -10, -10 + i * 7, 2, shade(c1, 0.7), 1); L(-3, -20, 0, -17, shade(c2, 0.6), 1); L(-4, -14, 4, -14, '#3a1f1f', 1); O(-20, 4, -14, 10, c2); O(14, 4, 20, 10, c2);
    if (sp.hat) { R(-20, -34, 20, -31, shade(c1, 1.2)); R(-8, -48, 8, -46, shade(c1, 1.3)); R(-8, -40, 8, -37, shade(c1, 0.6)); } L(24, -30, 24, 14, '#8a7a6a', 3); O(20, -36, 28, -26, '#c8c8d0');
  } else if (k === 'crab') {
    for (let i = -2; i <= 2; i++) O(i * 9 - 3, -5, i * 9 + 3, 1, lt); for (const sg of [-1, 1]) { Pg([[sg * 36, -22], [sg * 44, -30], [sg * 40, -18]], shade(c2, 0.8)); Pg([[sg * 30, -22], [sg * 36, -32], [sg * 38, -20]], c2); L(sg * 26, -6, sg * 36, -16, c1, 3); }
    O(-14, -22, -10, -18, '#111'); O(10, -22, 14, -18, '#111'); L(-20, 6, 20, 6, shade(c1, 0.75), 1); L(-22, 12, 22, 12, shade(c1, 0.8), 1); R(-6, 4, 6, 6, '#3a1a10');
  } else if (k === 'kraken') {
    for (let i = 0; i < 5; i++) { const x = -30 + i * 15, dir = i % 2 ? -6 : 6; for (let j = 1; j < 5; j++) O(x + dir * j / 5 * 1.0 - 1.6, 6 + j * 5, x + dir * j / 5 + 1.6, 9 + j * 5, lt); }
    for (const [x, y, r] of [[-20, -20, 3], [8, -26, 4], [20, -14, 3], [-4, -10, 2.5], [-24, -4, 2]]) O(x - r, y - r, x + r, y + r, shade(c1, 0.7)); O(-24, -30, -8, -22, mixc(c1, '#ffffff', 0.25)); L(-30, -2, 30, -2, shade(c1, 0.7), 1);
    O(-14, -13, -8, -3, '#ffee88'); O(6, -13, 12, -3, '#ffee88'); O(-12, -12, -10, -4, '#111'); O(8, -12, 10, -4, '#111');
  }
}
function enemySprite(sp, scale) {
  const s = scale !== undefined ? scale : (sp.scale || 1.5), key = 'en_' + JSON.stringify(sp) + '|' + s;
  return artGet(key, () => {
    const AW = Math.ceil(76 * s) + 6, AH = Math.ceil(54 * s) + 6, ox = AW >> 1, oy = Math.ceil(30 * s) + 3;
    const cv = mkCanvas(AW, AH), c = ctx2(cv); c.scale(1 / PXS, 1 / PXS);
    const pen = new Pen(c), cx = ox * PXS, cy = oy * PXS, k = sp.kind, c1 = sp.c1 || '#888888', c2 = sp.c2 || '#cccccc';
    drawEnemy(pen, sp, cx, cy, s, true);
    const O = (a, b, cc, d, f) => pen.O(cx + a * s, cy + b * s, cx + cc * s, cy + d * s, f);
    const R = (a, b, cc, d, f) => pen.R(cx + a * s, cy + b * s, cx + cc * s, cy + d * s, f);
    const Pg = (pts, f) => { const o = []; for (const p of pts) o.push(cx + p[0] * s, cy + p[1] * s); pen.P(o, f); };
    const L = (a, b, cc, d, col, w = 2) => pen.L(cx + a * s, cy + b * s, cx + cc * s, cy + d * s, col, Math.max(1, w * s));
    enemyDetail(k, sp, c1, c2, O, R, Pg, L, s);
    finishSprite(cv, { seed: 3 + k.length, grain: 0.09, mottle: 0.2, vgrad: 0.22 });
    cv.ox = ox + 1; cv.oy = oy + 1; return cv;
  });
}
/* draw an enemy into a logical-px ctx at logical (x,y) origin */
function blitEnemy(c, sp, x, y, scale) {
  const sprite = enemySprite(sp, scale); c.imageSmoothingEnabled = false;
  c.drawImage(sprite, Math.round(x - sprite.ox * PXS), Math.round(y - sprite.gy * PXS), sprite.width * PXS, sprite.height * PXS);
}
function blitHero(c, g, x, feetY, u, fr, flip) {
  const sp = heroSprite(g, fr === undefined ? -1 : fr, u); c.imageSmoothingEnabled = false;
  c.save(); c.translate(Math.round(x), 0); if (flip) c.scale(-1, 1);
  c.drawImage(sp, Math.round(-sp.feetX * PXS), Math.round(feetY - sp.feetY * PXS), sp.width * PXS, sp.height * PXS); c.restore();
}

/* ---------- icons (24x24 art px, shown at 2x) ---------- */
const iconCache2 = {};
function artIconURL(id) {
  if (iconCache2[id]) return iconCache2[id];
  const cv = mkCanvas(26, 26), c = ctx2(cv); c.translate(13, 13); c.scale(0.78, 0.78);
  const pen = new Pen(c); drawIcon(pen, iconSpec(id), 0, 0, 1);
  c.setTransform(1, 0, 0, 1, 0, 0); finishSprite(cv, { seed: id.length * 7, grain: 0.1, mottle: 0.18, vgrad: 0.2 });
  const out = upscaleTo(cv, 52, 52); return (iconCache2[id] = out.toDataURL());
}
function artSpriteURL(sp) {
  const key = JSON.stringify(sp); if (iconCache2[key]) return iconCache2[key];
  const e = enemySprite(sp, 1.2), out = mkCanvas(60, 60), c = out.getContext('2d'); c.imageSmoothingEnabled = false;
  const k = Math.min(2, Math.floor(56 / Math.max(e.width, e.height))) || 1, w = e.width * k, h = e.height * k;
  c.drawImage(e, Math.round(30 - w / 2), Math.round(31 - h / 2), w, h); return (iconCache2[key] = out.toDataURL());
}

/* =====================================================================
   Animated backdrop layers (drawn every frame in art-pixel coords).
   back() is drawn behind the fighters, front() over them.
   ===================================================================== */
const CW = 360, CH = 200, GY = 135;
const rnd = (i, s) => hash2(i, s, 91);
function cloudSprite(i, tint, dark) {
  return artGet('cloud' + i + tint, () => makeSprite(46 + (i % 3) * 10, 20, (c, w, h) => {
    const base = tint, sh = dark ? shade(tint, 0.55) : mixc(tint, '#7a8aa8', 0.3), n = 5 + (i % 3);
    for (let k = 0; k < n; k++) { const x = 8 + k * (w - 16) / (n - 1), r = 6 + rnd(i * 9 + k, 1) * 5, y = h - 8 - Math.sin(k / (n - 1) * Math.PI) * (4 + rnd(i, k) * 4); disc(c, x, y + 2, r, sh); }
    for (let k = 0; k < n; k++) { const x = 8 + k * (w - 16) / (n - 1), r = 6 + rnd(i * 9 + k, 1) * 5, y = h - 8 - Math.sin(k / (n - 1) * Math.PI) * (4 + rnd(i, k) * 4); disc(c, x - 1, y - 1, r * 0.82, base); }
    FR(c, sh, 4, h - 4, w - 8, 2);
  }, { outline: false, grain: 0.03, rim: 0.7, vgrad: 0.1, mottle: 0.1, seed: i + 2 }));
}
function drawClouds(c, t, n, y0, y1, tint, speed, dark) {
  for (let i = 0; i < n; i++) {
    const sp = cloudSprite(i, tint, dark), x = ((rnd(i, 3) * (CW + 80) + t * speed * (0.6 + rnd(i, 4) * 0.8)) % (CW + 80)) - 60, y = y0 + rnd(i, 5) * (y1 - y0);
    c.globalAlpha = dark ? 0.8 : 0.95; c.drawImage(sp, Math.round(x), Math.round(y)); c.globalAlpha = 1;
  }
}
function particles(c, t, n, seed, o) {
  for (let i = 0; i < n; i++) {
    const sp = o.speed * (0.6 + rnd(i, seed + 1) * 0.8), x = ((rnd(i, seed) * CW + (o.dx || 0) * t * sp + Math.sin(t * 0.02 + i) * (o.wob || 0)) % CW + CW) % CW, y = ((o.y0 + rnd(i, seed + 2) * (o.y1 - o.y0) + (o.dy || 0) * t * sp) % (o.y1 - o.y0) + (o.y1 - o.y0)) % (o.y1 - o.y0) + o.y0;
    c.fillStyle = o.col(i); const s = o.size ? o.size(i) : 1; c.fillRect(Math.round(x), Math.round(y), s, s);
  }
}
const ANIM = {
  fields: {
    back(c, t) {
      drawClouds(c, t, 5, 6, 52, '#ffffff', 0.09);
      for (let i = 0; i < 3; i++) { const x = ((i * 140 + t * 0.35) % (CW + 40)) - 20, y = 30 + i * 18 + Math.sin(t * 0.03 + i) * 4, f = Math.floor(t / 7 + i) % 2; c.fillStyle = '#2a2a33'; c.fillRect(Math.round(x) - 2, Math.round(y) - f, 2, 1); c.fillRect(Math.round(x) + 1, Math.round(y) - f, 2, 1); c.fillRect(Math.round(x), Math.round(y), 1, 1); }
    },
    front(c, t) {
      for (let x = 2; x < CW; x += 5) { const h = 5 + rnd(x, 2) * 5, sw = Math.round(Math.sin(t * 0.04 + x * 0.3) * 1.2 + Math.sin(t * 0.017 + x) * 0.6); c.fillStyle = rnd(x, 3) > 0.5 ? '#3d7a30' : '#2f6a28'; c.fillRect(x + sw, CH - h, 1, h); c.fillRect(x + sw * 2, CH - h - 1, 1, 1); }
      for (let i = 0; i < 2; i++) { const x = ((i * 200 + t * 0.25) % (CW + 20)) - 10, y = 150 + Math.sin(t * 0.05 + i * 3) * 10 + i * 12, f = Math.floor(t / 6) % 2; c.fillStyle = i ? '#ffd23f' : '#ff7eb6'; c.fillRect(Math.round(x) - (f ? 1 : 2), Math.round(y), 2, 2); c.fillRect(Math.round(x) + (f ? 1 : 0), Math.round(y), 2, 2); }
    },
  },
  beach: {
    back(c, t) {
      drawClouds(c, t, 4, 6, 40, '#ffffff', 0.1);
      for (let r = 0; r < 4; r++) { const y = 107 + r * 5; for (let x = 0; x < CW; x++) { const w = Math.sin(x * 0.07 + t * (0.03 + r * 0.01) + r * 2); if (w > 0.82) { c.fillStyle = 'rgba(235,252,255,0.8)'; c.fillRect(x, y + (w > 0.95 ? -1 : 0), 1, 1); } } }
      for (let i = 0; i < 18; i++) { if ((Math.floor(t / 14) + i * 5) % 9 === 0) { c.fillStyle = '#ffffff'; c.fillRect(Math.floor(rnd(i, 7) * CW), 104 + Math.floor(rnd(i, 8) * 22), 1, 1); } }
    },
    front(c, t) {
      const k = (Math.sin(t * 0.025) + 1) / 2, y = GY - 8 + Math.round(k * 4);
      for (let x = 0; x < CW; x++) { const o = Math.round(Math.sin(x * 0.09 + t * 0.04) * 1.5); c.fillStyle = 'rgba(240,252,255,0.85)'; c.fillRect(x, y + o, 1, 1); if ((x + Math.floor(t / 5)) % 7 === 0) { c.fillStyle = 'rgba(255,255,255,0.7)'; c.fillRect(x, y + o + 1, 2, 1); } }
      c.fillStyle = 'rgba(200,170,110,0.18)'; c.fillRect(0, y + 2, CW, 1);
    },
  },
  forest: {
    back(c, t) {
      for (let i = 0; i < 6; i++) { const x = 30 + i * 62, a = 0.05 + 0.05 * (Math.sin(t * 0.02 + i * 1.7) + 1) / 2; c.fillStyle = `rgba(255,244,170,${a})`; c.beginPath(); c.moveTo(x, 0); c.lineTo(x + 14, 0); c.lineTo(x + 40, GY); c.lineTo(x + 18, GY); c.fill(); }
      particles(c, t, 26, 3, { y0: 10, y1: GY + 40, speed: 0.12, dx: 0.4, dy: 0.15, wob: 6, col: i => `rgba(255,240,170,${0.35 + rnd(i, 9) * 0.4})` });
    },
    front(c, t) {
      particles(c, t, 14, 12, { y0: -10, y1: CH + 10, speed: 0.45, dx: -0.25, dy: 0.6, wob: 14, size: () => 2, col: i => ['#8a5a1c', '#b3641f', '#4f9a3a', '#d9a02a'][i % 4] });
    },
  },
  caves: {
    back(c, t) {
      for (const [x, col] of [[60, '#4dd2ff'], [150, '#b44dff'], [230, '#4dd2ff'], [310, '#ff7ad9']]) { const y = GY - 30 + (x % 3) * 6, a = 0.1 + 0.12 * (Math.sin(t * 0.03 + x) + 1) / 2; c.fillStyle = col; c.globalAlpha = a; c.beginPath(); c.arc(x, y + 6, 26, 0, 7); c.fill(); c.globalAlpha = 1; if ((Math.floor(t / 20) + x) % 5 === 0) { c.fillStyle = '#ffffff'; c.fillRect(x - 1, y - 2, 1, 2); } }
      for (let i = 0; i < 5; i++) { const x = 20 + i * 75 + rnd(i, 4) * 30, p = ((t * 0.9 + i * 47) % 90) / 90, y = 20 + p * (GY + 12 - 20); if (p < 0.99) { c.fillStyle = '#9ad4ff'; c.fillRect(Math.round(x), Math.round(y), 1, 2 + Math.round(p * 2)); } else { } if (p > 0.93) { c.fillStyle = 'rgba(160,210,255,0.7)'; c.fillRect(Math.round(x) - 2, GY + 10, 5, 1); } }
    },
    front(c, t) { particles(c, t, 30, 21, { y0: 20, y1: CH, speed: 0.1, dy: -0.12, dx: 0.1, wob: 5, col: i => ['rgba(120,230,255,0.7)', 'rgba(210,150,255,0.7)', 'rgba(255,255,255,0.5)'][i % 3] }); },
  },
  swamp: {
    back(c, t) {
      for (let i = 0; i < 6; i++) { const w = 130 + rnd(i, 1) * 70, x = ((rnd(i, 2) * (CW + w) + t * (0.1 + rnd(i, 3) * 0.1)) % (CW + w)) - w, y = 20 + i * 15 + Math.sin(t * 0.01 + i) * 3; c.fillStyle = 'rgba(205,225,195,0.13)'; c.beginPath(); c.ellipse(x + w / 2, y, w / 2, 6, 0, 0, 7); c.fill(); }
      for (let i = 0; i < 4; i++) { const x = 40 + i * 90, p = ((t * 0.5 + i * 31) % 50) / 50; c.fillStyle = `rgba(160,200,180,${0.7 - p * 0.6})`; c.fillRect(x + Math.round(Math.sin(p * 9) * 2), GY + 10 + (i % 2) * 14 - Math.round(p * 12), 1 + (i % 2), 1 + (i % 2)); }
    },
    front(c, t) {
      for (let i = 0; i < 9; i++) { const x = 20 + rnd(i, 5) * 320 + Math.sin(t * 0.02 + i * 2) * 14, y = 60 + rnd(i, 6) * 110 + Math.sin(t * 0.027 + i * 3) * 8, a = 0.5 + 0.5 * Math.sin(t * 0.06 + i * 4); c.fillStyle = `rgba(190,255,150,${0.12 * a})`; c.beginPath(); c.arc(x, y, 5, 0, 7); c.fill(); c.fillStyle = `rgba(230,255,190,${0.35 + 0.6 * Math.max(0, a)})`; c.fillRect(Math.round(x), Math.round(y), 2, 2); }
      for (let i = 0; i < 4; i++) { const w = 200, x = ((i * 130 + t * 0.18) % (CW + w)) - w, y = GY + 25 + i * 11; c.fillStyle = 'rgba(190,215,185,0.1)'; c.beginPath(); c.ellipse(x + w / 2, y, w / 2, 5, 0, 0, 7); c.fill(); }
    },
  },
  ghost: {
    back(c, t) {
      for (const x of [100, 200, 305]) { const f = 0.15 + 0.1 * Math.sin(t * 0.25 + x) + 0.06 * Math.sin(t * 0.61 + x * 2); c.fillStyle = `rgba(255,170,60,${f})`; c.beginPath(); c.arc(x + 1, 56, 14, 0, 7); c.fill(); c.fillStyle = Math.sin(t * 0.3 + x) > 0 ? '#fff4c0' : '#ffd070'; c.fillRect(x, 54 - (Math.sin(t * 0.4 + x) > 0.3 ? 1 : 0), 2, 3); }
      const ph = t % 420; if (ph > 400 || (ph > 380 && ph < 386)) { const a = ph > 400 ? (1 - (ph - 400) / 20) * 0.45 : 0.3; c.fillStyle = `rgba(210,220,255,${a})`; c.fillRect(0, 0, CW, GY); }
    },
    front(c, t) {
      for (let i = 0; i < 5; i++) { const w = 180, x = ((i * 90 + t * 0.2) % (CW + w)) - w, y = GY + 14 + i * 9 + Math.sin(t * 0.02 + i) * 2; c.fillStyle = 'rgba(180,200,255,0.1)'; c.beginPath(); c.ellipse(x + w / 2, y, w / 2, 4, 0, 0, 7); c.fill(); }
      particles(c, t, 26, 33, { y0: 0, y1: CH, speed: 0.1, dy: -0.15, dx: 0.1, wob: 7, col: i => `rgba(200,210,255,${0.2 + rnd(i, 7) * 0.4})` });
    },
  },
  ice: {
    back(c, t) {
      for (let k = 0; k < 3; k++) { c.beginPath(); for (let x = 0; x <= CW; x += 6) { const y = 16 + k * 7 + Math.sin(x * 0.03 + t * 0.012 + k * 2) * 9; if (x) c.lineTo(x, y); else c.moveTo(x, y); } for (let x = CW; x >= 0; x -= 6) c.lineTo(x, 28 + k * 7 + Math.sin(x * 0.03 + t * 0.012 + k * 2) * 9); c.fillStyle = ['rgba(120,255,200,0.12)', 'rgba(140,200,255,0.12)', 'rgba(200,150,255,0.1)'][k]; c.fill(); }
      drawClouds(c, t, 4, 4, 30, '#f2f8ff', 0.07);
    },
    front(c, t) { particles(c, t, 90, 41, { y0: -4, y1: CH + 4, speed: 0.5, dx: -0.2, dy: 0.7, wob: 10, size: i => (i % 5 === 0 ? 2 : 1), col: i => `rgba(255,255,255,${0.55 + rnd(i, 8) * 0.45})` }); },
  },
  volcano: {
    back(c, t) {
      drawClouds(c, t, 5, 4, 46, '#4a3030', 0.12, true);
      for (let i = 0; i < 8; i++) { const p = ((t * 0.35 + i * 22) % 176) / 176, x = 172 + p * 120 + Math.sin(i + t * 0.01) * 4, y = 18 - p * 14, r = 4 + p * 14; c.fillStyle = `rgba(60,40,40,${0.55 * (1 - p)})`; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); }
      const g = 0.15 + 0.1 * Math.sin(t * 0.05); c.fillStyle = `rgba(255,120,30,${g})`; c.fillRect(0, GY - 4, CW, 6);
    },
    front(c, t) {
      particles(c, t, 55, 51, { y0: -6, y1: CH, speed: 0.7, dx: 0.12, dy: -0.8, wob: 8, size: i => (i % 4 === 0 ? 2 : 1), col: i => ['#ffd23f', '#ff9a2a', '#ff6a1c', '#ffe9a0'][i % 4] });
      for (let i = 0; i < 6; i++) { const x = 20 + i * 62, k = (Math.sin(t * 0.04 + i * 2) + 1) / 2; c.fillStyle = `rgba(255,${100 + k * 80},30,${0.25 + k * 0.3})`; c.fillRect(x, GY + 24 + (i % 3) * 14, 1 + (i % 2) * 2, 1); }
    },
  },
};
function animLayer(c, b, t, layer) {
  const key = backdropKey(b), a = ANIM[key]; if (!a) return;
  c.save(); c.scale(PXS, PXS); c.imageSmoothingEnabled = false; a[layer](c, t); c.restore();
}
