'use strict';
/* =====================================================================
   Pixel-art engine.
   Everything is painted on small "art pixel" canvases (1 art px = PXS
   logical px), then post-processed (lit/shadowed edges, grain, coloured
   outline) and scaled up with nearest-neighbour so it reads as real
   pixel art with texture instead of flat vector shapes.
   ===================================================================== */
const PXS = 2;

/* ---------- small utilities ---------- */
function hash2(x, y, s) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul((s || 0) | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x, y, s) {                 // smooth value noise 0..1
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash2(x0, y0, s), b = hash2(x0 + 1, y0, s), c = hash2(x0, y0 + 1, s), d = hash2(x0 + 1, y0 + 1, s);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}
const hexRGB = c => {
  if (c[0] !== '#') return [128, 128, 128];
  if (c.length === 4) return [parseInt(c[1] + c[1], 16), parseInt(c[2] + c[2], 16), parseInt(c[3] + c[3], 16)];
  return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
};
const clamp8 = v => v < 0 ? 0 : v > 255 ? 255 : v | 0;
const rgbHex = (r, g, b) => '#' + [r, g, b].map(v => clamp8(v).toString(16).padStart(2, '0')).join('');
function shade(c, f) { const [r, g, b] = hexRGB(c); return rgbHex(r * f, g * f, b * f); }
function mixc(a, b, t) { const A = hexRGB(a), B = hexRGB(b); return rgbHex(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t); }
const mkCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const ctx2 = cv => cv.getContext('2d', { willReadFrequently: true });
const FR = (c, col, x, y, w, h) => { c.fillStyle = col; c.fillRect(Math.round(x), Math.round(y), Math.max(1, Math.round(w)), Math.max(1, Math.round(h))); };
const PX = (c, col, x, y) => { c.fillStyle = col; c.fillRect(Math.round(x), Math.round(y), 1, 1); };
function disc(c, cx, cy, r, col) {          // crisp filled circle
  c.fillStyle = col;
  for (let y = -Math.ceil(r); y <= Math.ceil(r); y++) {
    const w = Math.sqrt(Math.max(0, r * r - (y + 0.0) * (y + 0.0)));
    if (w >= 0.5) c.fillRect(Math.round(cx - w), Math.round(cy + y), Math.max(1, Math.round(w * 2)), 1);
  }
}
function ell(c, cx, cy, rx, ry, col) {
  c.fillStyle = col;
  for (let y = -Math.ceil(ry); y <= Math.ceil(ry); y++) {
    const k = 1 - (y * y) / (ry * ry); if (k < 0) continue;
    const w = rx * Math.sqrt(k); if (w >= 0.5) c.fillRect(Math.round(cx - w), Math.round(cy + y), Math.max(1, Math.round(w * 2)), 1);
  }
}
function poly(c, pts, col) { c.fillStyle = col; c.beginPath(); c.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]); c.closePath(); c.fill(); }

/* ---------- the finishing filter: bevel light, grain, outline ---------- */
function finishSprite(cv, o) {
  o = o || {};
  const w = cv.width, h = cv.height, ctx = ctx2(cv), img = ctx.getImageData(0, 0, w, h), d = img.data, out = new Uint8ClampedArray(d.length);
  const athr = o.athr || 110, A = (x, y) => (x < 0 || y < 0 || x >= w || y >= h) ? false : d[(y * w + x) * 4 + 3] >= athr;
  const grain = o.grain === undefined ? 0.07 : o.grain, seed = o.seed || 1, vgrad = o.vgrad === undefined ? 0.16 : o.vgrad, rim = o.rim === undefined ? 1 : o.rim, mottle = o.mottle || 0;
  let minY = h, maxY = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (A(x, y)) { if (y < minY) minY = y; if (y > maxY) maxY = y; }
  const span = Math.max(1, maxY - minY + 1);
  const cd = (i, j) => Math.abs(d[i] - d[j]) + Math.abs(d[i + 1] - d[j + 1]) + Math.abs(d[i + 2] - d[j + 2]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!A(x, y)) continue;
    const i = (y * w + x) * 4, n = A(x, y - 1), wv = A(x - 1, y), s = A(x, y + 1), e = A(x + 1, y);
    let f = 1 + vgrad * (0.5 - (y - minY) / span);
    if (!n) f += 0.26 * rim; else if (!wv) f += 0.15 * rim;
    if (!s) f -= 0.30 * rim; else if (!e) f -= 0.18 * rim;
    if (s && cd(i, ((y + 1) * w + x) * 4) > 70) f -= 0.11 * rim;
    if (n && cd(i, ((y - 1) * w + x) * 4) > 70) f += 0.07 * rim;
    if (wv && cd(i, (y * w + x - 1) * 4) > 70) f += 0.05 * rim;
    f += (hash2(x, y, seed) - 0.5) * grain * 2;
    if (mottle) f += (vnoise(x / 2.4, y / 2.4, seed + 3) - 0.5) * mottle;
    f = Math.round(f * 16) / 16;
    out[i] = clamp8(d[i] * f); out[i + 1] = clamp8(d[i + 1] * f); out[i + 2] = clamp8(d[i + 2] * f); out[i + 3] = o.keepAlpha ? Math.max(d[i + 3], 120) : 255;
  }
  if (o.outline !== false) {
    const oc = o.outlineMix || 0.30, snap = out.slice();
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (snap[(y * w + x) * 4 + 3]) continue;
      let r = -1, g = 0, b = 0;
      for (const [dx, dy] of [[0, 1], [-1, 0], [1, 0], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = (ny * w + nx) * 4; if (snap[j + 3]) { r = d[j]; g = d[j + 1]; b = d[j + 2]; break; }
      }
      if (r >= 0) { const i = (y * w + x) * 4; out[i] = clamp8(r * oc); out[i + 1] = clamp8(g * oc); out[i + 2] = clamp8(b * oc * 1.25 + 6); out[i + 3] = 255; }
    }
  }
  img.data.set(out); ctx.putImageData(img, 0, 0); return cv;
}
/* paint w x h art pixels with fn(ctx, w, h), 1px transparent margin, finish. Returns canvas (w+2 x h+2). */
function makeSprite(w, h, fn, o) {
  const cv = mkCanvas(w + 2, h + 2), c = ctx2(cv); c.translate(1, 1); fn(c, w, h); c.setTransform(1, 0, 0, 1, 0, 0);
  return finishSprite(cv, o);
}
/* nearest-neighbour blit of an art canvas at integer art position (x,y), upscaled by k */
function blit(dst, src, x, y, k) { dst.imageSmoothingEnabled = false; dst.drawImage(src, Math.round(x), Math.round(y), src.width * k, src.height * k); }
/* integer-step nearest upscale then smooth fit: keeps pixels uniform at any display size */
function upscaleTo(src, dw, dh) {
  const k = Math.max(1, Math.ceil(dw / src.width)), big = mkCanvas(src.width * k, src.height * k), bc = big.getContext('2d');
  bc.imageSmoothingEnabled = false; bc.drawImage(src, 0, 0, big.width, big.height);
  if (big.width === dw && big.height === dh) return big;
  const out = mkCanvas(dw, dh), oc = out.getContext('2d'); oc.imageSmoothingEnabled = true; oc.imageSmoothingQuality = 'high'; oc.drawImage(big, 0, 0, dw, dh); return out;
}

/* ---------- texture painters (art-pixel rects) ---------- */
function texNoise(c, x, y, w, h, pal, seed, sc) {
  sc = sc || 3;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const v = vnoise((x + i) / sc, (y + j) / sc, seed) * 0.6 + hash2(x + i, y + j, seed + 7) * 0.4;
    PX(c, pal[Math.min(pal.length - 1, Math.floor(v * pal.length))], x + i, y + j);
  }
}
function texBrick(c, x, y, w, h, base, mortar, seed) {
  FR(c, mortar, x, y, w, h);
  const bh = 4;
  for (let r = 0, yy = y; yy < y + h; r++, yy += bh) {
    const off = (r % 2) * 3;
    for (let xx = x - off; xx < x + w; xx += 7) {
      const t = 0.86 + hash2(xx, yy, seed) * 0.28, x0 = Math.max(x, xx), x1 = Math.min(x + w, xx + 6), y1 = Math.min(y + h, yy + bh - 1);
      if (x1 > x0 && y1 > yy) FR(c, shade(base, t), x0, yy, x1 - x0, y1 - yy);
      if (hash2(xx, yy, seed + 3) > 0.8 && x1 > x0) PX(c, shade(base, 1.25), x0 + 1, yy);
    }
  }
}
function texPlanks(c, x, y, w, h, base, seed, vertical) {
  const pw = 4;
  if (vertical === false) {
    for (let yy = y, r = 0; yy < y + h; yy += pw, r++) {
      FR(c, shade(base, 0.86 + hash2(r, 3, seed) * 0.26), x, yy, w, Math.min(pw - 1, y + h - yy));
      FR(c, shade(base, 0.55), x, Math.min(y + h - 1, yy + pw - 1), w, 1);
      for (let k = 0; k < 2; k++) { const gx = x + Math.floor(hash2(r, k, seed + 5) * (w - 4)); FR(c, shade(base, 0.78), gx, yy + 1, 3, 1); }
    }
  } else {
    for (let xx = x, r = 0; xx < x + w; xx += pw, r++) {
      FR(c, shade(base, 0.86 + hash2(r, 3, seed) * 0.26), xx, y, Math.min(pw - 1, x + w - xx), h);
      FR(c, shade(base, 0.55), Math.min(x + w - 1, xx + pw - 1), y, 1, h);
      for (let k = 0; k < 2; k++) { const gy = y + Math.floor(hash2(r, k, seed + 5) * (h - 4)); FR(c, shade(base, 0.78), xx + 1, gy, 1, 3); }
      if (hash2(r, 9, seed) > 0.75) { const ky = y + 2 + Math.floor(hash2(r, 4, seed) * (h - 6)); PX(c, shade(base, 0.45), xx + 1, ky); PX(c, shade(base, 0.45), xx + 1, ky + 1); }
    }
  }
}
function texShingles(c, x, y, w, h, base, seed) {
  FR(c, shade(base, 0.5), x, y, w, h);
  const rh = 4;
  for (let r = 0, yy = y; yy < y + h; r++, yy += rh) {
    const off = (r % 2) * 3;
    for (let xx = x - off; xx < x + w; xx += 6) {
      const t = 0.82 + hash2(xx, yy, seed) * 0.34, x0 = Math.max(x, xx), x1 = Math.min(x + w, xx + 6);
      if (x1 > x0) { FR(c, shade(base, t), x0, yy, x1 - x0, Math.min(rh - 1, y + h - yy)); if (x1 - x0 > 2) PX(c, shade(base, t * 0.8), x0 + 2, Math.min(y + h - 1, yy + rh - 2)); }
      if (x1 > x0) FR(c, shade(base, 1.18 * t), x0, yy, x1 - x0, 1);
    }
  }
}
function texStone(c, x, y, w, h, base, seed) {
  FR(c, shade(base, 0.55), x, y, w, h);
  for (let yy = y, r = 0; yy < y + h; r++) {
    const bh = 4 + Math.floor(hash2(r, 1, seed) * 3);
    for (let xx = x - Math.floor(hash2(r, 2, seed) * 5); xx < x + w;) {
      const bw = 5 + Math.floor(hash2(xx, yy, seed) * 6), t = 0.8 + hash2(xx, yy, seed + 4) * 0.4;
      const x0 = Math.max(x, xx), x1 = Math.min(x + w, xx + bw - 1), y1 = Math.min(y + h, yy + bh - 1);
      if (x1 > x0 && y1 > yy) { FR(c, shade(base, t), x0, yy, x1 - x0, y1 - yy); FR(c, shade(base, t * 1.2), x0, yy, x1 - x0, 1); if (hash2(xx, yy, seed + 8) > 0.6) PX(c, shade(base, t * 0.75), x0 + 1 + Math.floor(hash2(xx, yy, 2) * Math.max(1, x1 - x0 - 2)), y1 - 1); }
      xx += bw;
    }
    yy += bh;
  }
}
function texCobble(c, x, y, w, h, base, seed) {
  FR(c, shade(base, 0.5), x, y, w, h);
  for (let yy = y; yy < y + h; yy += 4) for (let xx = x + ((yy - y) / 4 % 2) * 2; xx < x + w; xx += 5) {
    const t = 0.8 + hash2(xx, yy, seed) * 0.4; ell(c, xx + 2, yy + 1.5, 2, 1.5, shade(base, t));
  }
}

/* =====================================================================
   WORLD ART
   ===================================================================== */
const LW = WW / PXS, LH = WH / PXS, LC = CELL / PXS;          // 480 x 320 art px, 16 px cells
const GRASS = ['#3d7433', '#46803a', '#4f8c40', '#5a9847', '#66a44f'];
const DIRT = ['#a98c5c', '#b79a68', '#c3a574', '#cdb07e', '#d6ba88'];
const DEEP = ['#1f5fa8', '#2870b8', '#3180c6', '#3b90d2', '#4aa3e0'];

function treeSprite(variant, seed) {
  const w = 24, h = 30;
  return makeSprite(w, h, (c) => {
    const cx = 12;
    // trunk with bark
    FR(c, '#5b3a1e', cx - 2, h - 11, 5, 11); FR(c, '#74492a', cx - 2, h - 11, 2, 11); FR(c, '#3d2512', cx + 2, h - 11, 1, 11);
    FR(c, '#5b3a1e', cx - 4, h - 3, 9, 3); FR(c, '#74492a', cx - 4, h - 3, 3, 1);
    for (let i = 0; i < 5; i++) PX(c, '#3d2512', cx - 1 + (i % 2), h - 10 + i * 2);
    if (variant === 3) {                                             // pine
      const cols = ['#1f5a44', '#2a6e50', '#348060'];
      for (let t = 0; t < 4; t++) {
        const y0 = 3 + t * 5, half = 5 + t * 2;
        poly(c, [cx, y0 - 3, cx + half, y0 + 6, cx - half, y0 + 6], cols[t % 3]);
        poly(c, [cx, y0 - 3, cx - half, y0 + 6, cx - 1, y0 + 6], shade(cols[t % 3], 1.2));
      }
      return;
    }
    const ramps = [['#2a5e27', '#357332', '#418a3d', '#52a24a'], ['#2f6a2c', '#3b8236', '#4a9a44', '#5db355'], ['#8a4a1c', '#b3641f', '#d98128', '#f0a23a']];
    const rp = ramps[variant % 3 === 2 && variant !== 2 ? 0 : variant];
    const blobs = [[7, 15, 6], [17, 15, 6], [12, 10, 7.5], [8, 8, 5], [16, 8, 5], [12, 15, 6.5], [12, 5, 5]];
    blobs.forEach(([bx, by, r], i) => disc(c, bx, by, r, rp[Math.min(3, Math.floor(i / 2))]));
    blobs.slice().reverse().forEach(([bx, by, r], i) => { disc(c, bx - 1.5, by - 1.5, r * 0.62, rp[2 + (i % 2)]); });
    for (let i = 0; i < 34; i++) { const lx = 3 + Math.floor(hash2(i, 1, seed) * 18), ly = 2 + Math.floor(hash2(i, 2, seed) * 17); PX(c, hash2(i, 3, seed) > 0.5 ? rp[3] : rp[0], lx, ly); }
  }, { seed: seed, grain: 0.09 });
}
function rockSprite(seed) {
  return makeSprite(14, 11, (c) => {
    const s = hash2(seed, 1, 5);
    poly(c, [1, 10, 0, 6, 3, 2, 8, 0, 12, 3, 13, 7, 12, 10], '#8d8d96');
    poly(c, [3, 3, 8, 1, 7, 5, 4, 7], '#b0b0ba'); poly(c, [8, 1, 12, 3, 13, 7, 9, 6], '#7a7a84'); poly(c, [4, 7, 9, 6, 12, 10, 1, 10], '#6c6c76');
    if (s > 0.4) { PX(c, '#5e8f46', 3, 3); PX(c, '#5e8f46', 4, 3); PX(c, '#6aa04e', 3, 2); PX(c, '#5e8f46', 10, 6); }
    PX(c, '#c8c8d2', 5, 2);
  }, { seed: seed });
}
function flowerSprite(col, seed) {
  return makeSprite(5, 6, (c) => { FR(c, '#3d7a33', 2, 3, 1, 3); PX(c, '#4f9a44', 1, 4); PX(c, col, 2, 0); PX(c, col, 1, 1); PX(c, col, 3, 1); PX(c, col, 2, 2); PX(c, '#ffe27a', 2, 1); }, { outline: false, grain: 0.04, rim: 0.3 });
}

/* ---- ground ---- */
function distRect(px, py, x0, y0, x1, y1) { const dx = Math.max(x0 - px, 0, px - x1), dy = Math.max(y0 - py, 0, py - y1); if (dx > 0 || dy > 0) return Math.hypot(dx, dy); return -Math.min(px - x0, x1 - px, py - y0, y1 - py); }
function paintGround(T, dyn) {
  const cv = mkCanvas(LW, LH), c = ctx2(cv), img = c.createImageData(LW, LH), d = img.data;
  const pathRects = [[LC, 9 * LC, (COLS - 1) * LC, 11 * LC], [14 * LC, 5 * LC, 16 * LC, (ROWS - 2) * LC]];
  const R = k => T.rects[k].map(v => v / PXS);
  const [fx0, fy0, fx1, fy1] = R('forest'), [qx0, qy0, qx1, qy1] = R('quarry'), [mx0, my0, mx1, my1] = R('farm');
  const [pxa, pya, pxb, pyb] = R('pond'), pcx = (pxa + pxb) / 2, pcy = (pya + pyb) / 2, prx = (pxb - pxa) / 2 + 2, pry = (pyb - pya) / 2 + 2;
  for (let y = 0; y < LH; y++) for (let x = 0; x < LW; x++) {
    let col;
    const border = x < LC || x >= LW - LC || y < 2 * LC || y >= LH - 2 * LC;
    const v = vnoise(x / 6, y / 6, 3) * 0.5 + vnoise(x / 2.3, y / 2.3, 4) * 0.28 + hash2(x, y, 5) * 0.22;
    let gi = Math.min(4, Math.floor(v * 5));
    col = GRASS[gi];
    if (border) col = shade(GRASS[Math.max(0, gi - 1)], 0.62);
    // pond
    const nx = (x - pcx) / prx, ny = (y - pcy) / pry, wob = (vnoise(x / 4, y / 4, 8) - 0.5) * 0.22, rr = Math.sqrt(nx * nx + ny * ny) + wob;
    if (rr < 1.0) {
      const depth = 1 - rr;
      const wi = Math.min(4, Math.floor((depth * 1.6 + vnoise(x / 3, y / 5, 11) * 0.5) * 3.2));
      col = DEEP[Math.max(0, Math.min(4, wi))];
      if (rr > 0.86) col = '#9fd6f2'; else if (rr > 0.8) col = '#6cbbe8';
      if (hash2(x, y, 12) > 0.965) col = '#bfe6fa';
    } else if (rr < 1.1) col = hash2(x, y, 13) > 0.5 ? '#c9b684' : '#b4a070';
    else if (rr < 1.17 && hash2(x, y, 14) > 0.45) col = '#6a5a3a';
    // paths
    let best = 99; for (const r of pathRects) best = Math.min(best, distRect(x, y, r[0], r[1], r[2], r[3]));
    const jag = (hash2(x >> 1, y >> 1, 20) - 0.5) * 2.4 + (vnoise(x / 7, y / 7, 21) - 0.5) * 2.4;
    if (best + jag < 0 && rr >= 1.1) {
      const dv = vnoise(x / 3, y / 3, 22) * 0.55 + hash2(x, y, 23) * 0.45;
      col = DIRT[Math.min(4, Math.floor(dv * 5))];
      if (best + jag > -2.2) col = shade(col, 0.86);
      const pb = hash2(x, y, 24); if (pb > 0.988) col = '#9a9384'; else if (pb > 0.978) col = '#7d766a'; else if (pb < 0.012) col = '#8f7548';
    } else if (best + jag < 2.2 && rr >= 1.1 && hash2(x, y, 25) > 0.45) col = shade(GRASS[0], 0.8);
    // farm soil
    if (x >= mx0 && x < mx1 && y >= my0 && y < my1) {
      const row = Math.floor((y - my0) / ((my1 - my0) / 5)), fy = (y - my0) % Math.floor((my1 - my0) / 5);
      const sv = vnoise(x / 2, y / 2, 30) * 0.6 + hash2(x, y, 31) * 0.4;
      col = ['#5c3a1c', '#6b4423', '#775029', '#82592f'][Math.min(3, Math.floor(sv * 4))];
      if (row >= 0 && row < 5 && fy >= 7 && fy <= 8) col = '#3f2711'; else if (fy === 9) col = '#8f6637';
    }
    // quarry gravel
    if (x >= qx0 && x < qx1 && y >= qy0 && y < qy1) { const g = vnoise(x / 2.5, y / 2.5, 40) * 0.6 + hash2(x, y, 41) * 0.4; col = ['#5f5b55', '#6e6a63', '#7b776f', '#8a867d'][Math.min(3, Math.floor(g * 4))]; }
    // forest floor
    if (x >= fx0 && x < fx1 && y >= fy0 && y < fy1) { const g = vnoise(x / 3, y / 3, 50) * 0.6 + hash2(x, y, 51) * 0.4; col = ['#26521f', '#2c5e25', '#336b2b', '#3c7a32'][Math.min(3, Math.floor(g * 4))]; if (hash2(x, y, 52) > 0.985) col = '#7a5a2e'; }
    const [r, g, b] = hexRGB(col), i = (y * LW + x) * 4; d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255;
  }
  c.putImageData(img, 0, 0);
  // tufts of tall grass + flowers
  const rng = mulberry32(77);
  for (let k = 0; k < 520; k++) {
    const x = Math.floor(rng() * LW), y = Math.floor(rng() * LH);
    const px = c.getImageData(x, y, 1, 1).data; if (px[1] < 100 || px[0] > 140) continue;
    const lite = rng() > 0.5 ? '#79b95a' : '#2f6a2b';
    PX(c, lite, x, y); PX(c, lite, x - 1, y - 1); PX(c, lite, x + 1, y - 1); if (rng() > 0.5) PX(c, lite, x, y - 2);
  }
  return cv;
}

/* ---- scenery sprites cache ---- */
const ART = { cache: {} };
function artGet(key, make) { return ART.cache[key] || (ART.cache[key] = make()); }
function shadowAt(c, cx, cy, rx, ry, a) { c.fillStyle = `rgba(10,28,14,${a || 0.32})`; c.beginPath(); c.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); c.fill(); }
