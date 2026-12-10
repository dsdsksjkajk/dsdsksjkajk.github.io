'use strict';
/* =====================================================================
   World art: buildings, hero, workers, crops, and scene composition.
   All sizes are in art pixels (1 art px = 2 logical px, tile = 16).
   ===================================================================== */

/* ---------- small animated sprites ---------- */
function flameFrames() {
  return artGet('flames', () => [0, 1, 2].map(f => makeSprite(7, 10, (c) => {
    const w = [3, 4, 3][f], tip = [1, 0, 2][f];
    poly(c, [3.5, tip, 6.5, 6, 6, 9, 1, 9, 0.5, 6], '#e8571c');
    poly(c, [3.5, tip + 2, 5.5, 6.5, 5, 9, 2, 9, 1.5, 6.5], '#ff9f1c');
    poly(c, [3.5, tip + 4, 4.8, 7.5, 4.3, 9, 2.7, 9, 2.2, 7.5], '#ffe066');
  }, { grain: 0.03, outline: false, rim: 0.3 })));
}
function crystalSprite(ready) {
  return artGet('crystal' + ready, () => makeSprite(14, 24, (c) => {
    const a = ready ? ['#e0b3ff', '#c48cff', '#a066f0', '#7c3fd0'] : ['#c8a4f5', '#a77ae6', '#8a55d6', '#6a3cb0'];
    poly(c, [7, 0, 13, 9, 11, 20, 7, 23, 3, 20, 1, 9], a[2]);
    poly(c, [7, 0, 1, 9, 3, 20, 7, 23], a[1]); poly(c, [7, 0, 7, 23, 11, 20, 13, 9], a[3]);
    poly(c, [7, 1, 4, 9, 5, 16, 7, 12], a[0]); PX(c, '#ffffff', 5, 7); PX(c, '#ffffff', 5, 8);
  }, { grain: 0.05 }));
}
function workerSprite(color, frame) {
  return artGet('worker' + color + frame, () => makeSprite(9, 15, (c) => {
    const f = frame ? 1 : 0;
    FR(c, '#3b3b52', 2, 10, 2, 4 - f); FR(c, '#3b3b52', 5, 10, 2, 3 + f); FR(c, '#2b1d12', 2, 13 - f, 2, 1); FR(c, '#2b1d12', 5, 13 + f - 1, 2, 1);
    FR(c, color, 1, 5, 7, 6); FR(c, shade(color, 0.7), 1, 9, 7, 1);
    FR(c, '#f1c79a', 0, 6 + f, 1, 3); FR(c, '#f1c79a', 8, 6 - f, 1, 3);
    ell(c, 4.5, 3, 3, 3, '#f1c79a'); FR(c, '#7a4a22', 1, 0, 7, 2); FR(c, '#7a4a22', 1, 1, 1, 3);
    PX(c, '#1a1a1a', 3, 3); PX(c, '#1a1a1a', 6, 3);
    FR(c, '#8a6a3a', 9, 2, 1, 9);
  }, { seed: 4 }));
}
function cropSprite(kind) {
  return artGet('crop' + kind, () => makeSprite(10, 13, (c) => {
    if (kind === 'sprout') { FR(c, '#3f8a3a', 4, 6, 1, 6); poly(c, [4, 8, 0, 5, 1, 4, 4, 7], '#5fd35f'); poly(c, [5, 7, 9, 4, 9, 6, 5, 9], '#6fe36f'); return; }
    const col = kind === 'dragon' ? '#e5484d' : '#ffd23f', dk = kind === 'dragon' ? '#9c1f26' : '#c99a14';
    FR(c, '#3f8a3a', 4, 6, 2, 7); poly(c, [4, 10, 0, 7, 1, 6, 4, 9], '#4fa646'); poly(c, [6, 9, 10, 6, 9, 5, 6, 8], '#4fa646');
    disc(c, 5, 4, 3.6, col); disc(c, 4, 3, 1.5, mixc(col, '#ffffff', 0.5)); PX(c, dk, 7, 6); PX(c, dk, 6, 7);
    if (kind === 'dragon') { poly(c, [5, 0, 7, 2, 3, 2], '#5b1018'); }
  }, { seed: 6 }));
}

/* ---------- hero ---------- */
function paintHero(c, cx, fy, u, g, fr) {
  const R = (x0, y0, x1, y1, col) => FR(c, col, cx + Math.round(x0 * u), fy + Math.round(y0 * u), Math.max(1, Math.round((x1 - x0) * u)), Math.max(1, Math.round((y1 - y0) * u)));
  const E = (x0, y0, x1, y1, col) => ell(c, cx + ((x0 + x1) / 2) * u, fy + ((y0 + y1) / 2) * u, Math.max(0.6, (x1 - x0) / 2 * u), Math.max(0.6, (y1 - y0) / 2 * u), col);
  const t = Math.min(3, g.armor), A = D.ARMOR_COLORS[t], W = D.WEAPON_COLORS[Math.min(3, g.weapon)];
  const walk = fr >= 0, ph = walk ? fr % 4 : 0, bob = walk ? (ph % 2 ? -1 : 0) : (fr === -2 ? -1 : 0);
  const lift = [0, 2.5, 0, 0][ph], liftR = [0, 0, 0, 2.5][ph], swing = [0, 2, 0, -2][ph];
  fy += Math.round(bob * u * 0.6);
  if (t === 3) { poly(c, [cx - 8 * u, fy - 27 * u, cx + 8 * u, fy - 27 * u, cx + 11 * u, fy - 3 * u, cx - 11 * u, fy - 3 * u], '#7a1e1e'); R(-9, -8, 9, -3, '#5e1414'); }
  // legs and boots
  R(-6, -12, -1, -3 - lift, '#3b3b52'); R(1, -12, 6, -3 - liftR, '#3b3b52');
  R(-7, -4 - lift, -1, 0 - lift, '#2b1d12'); R(1, -4 - liftR, 7, 0 - liftR, '#2b1d12'); R(-7, -4 - lift, -3, -3 - lift, '#4a3220'); R(1, -4 - liftR, 5, -3 - liftR, '#4a3220');
  // arms (behind torso), swinging
  R(-12, -26 + swing * 0.3, -8, -13 + swing * 0.3, shade(A, 0.82)); R(-12, -14 + swing * 0.3, -8, -11 + swing * 0.3, '#f1c79a');
  // torso
  R(-8, -27, 8, -11, A); R(-8, -27, -5, -11, shade(A, 1.14)); R(5, -27, 8, -11, shade(A, 0.82));
  R(-8, -14, 8, -11, '#3a2a1a'); R(-2, -14, 2, -11, '#d9b34a'); R(-1, -13, 1, -12, '#6b4a00');
  if (t === 0) { poly(c, [cx - 3 * u, fy - 27 * u, cx + 3 * u, fy - 27 * u, cx, fy - 21 * u], shade(A, 1.3)); for (let i = 0; i < 3; i++) R(-6 + i * 5, -19, -5 + i * 5, -17, shade(A, 0.75)); }
  if (t === 1) { for (let yy = -25; yy < -15; yy += 3) for (let xx = -7; xx < 7; xx += 3) R(xx + ((yy / 3) % 2 ? 1.5 : 0), yy, xx + 1.5 + ((yy / 3) % 2 ? 1.5 : 0), yy + 1.5, shade(A, 0.72)); }
  if (t === 2) { R(-1, -27, 1, -14, shade(A, 0.7)); R(-7, -25, 7, -24, shade(A, 1.3)); for (const [rx, ry] of [[-6, -22], [5, -22], [-6, -17], [5, -17]]) R(rx, ry, rx + 1.5, ry + 1.5, '#e8eef5'); }
  if (t === 3) { for (let yy = -25; yy < -14; yy += 3) for (let xx = -7; xx < 7; xx += 3) { R(xx + ((yy / 3) % 2 ? 1.5 : 0), yy, xx + 2.5 + ((yy / 3) % 2 ? 1.5 : 0), yy + 2, shade(A, 0.7)); R(xx + ((yy / 3) % 2 ? 1.5 : 0), yy, xx + 2.5 + ((yy / 3) % 2 ? 1.5 : 0), yy + 0.8, shade(A, 1.35)); } R(-8, -27, 8, -26, '#d9b34a'); }
  // shoulders
  if (t >= 1) { E(-13, -29, -6, -23, shade(A, 0.9)); E(6, -29, 13, -23, shade(A, 0.9)); if (t === 3) { poly(c, [cx - 11 * u, fy - 28 * u, cx - 13 * u, fy - 35 * u, cx - 8 * u, fy - 28 * u], '#d9b34a'); poly(c, [cx + 11 * u, fy - 28 * u, cx + 13 * u, fy - 35 * u, cx + 8 * u, fy - 28 * u], '#d9b34a'); } }
  // head
  R(-2, -29, 2, -26, '#e0b088');
  E(-6.5, -39, 6.5, -25, '#f1c79a'); E(-6.5, -38, 0, -28, '#f8d6b0');
  if (t >= 2) { E(-7.5, -42, 7.5, -30, shade(A, 1.1)); R(-7.5, -34, 7.5, -32.5, shade(A, 0.8)); R(-1, -42, 1, -34, shade(A, 0.7)); R(-6, -33, 6, -29, '#f1c79a'); }
  else { E(-7, -42, 7, -31, '#4a2f1b'); R(-7, -36, -5, -29, '#4a2f1b'); R(5, -36, 7, -31, '#4a2f1b'); R(-4, -39, 3, -37, '#6b4528'); R(-5, -40, -2, -38.5, '#7a5230'); }
  R(-3, -33.5, -1, -31, '#1a1a1a'); R(2, -33.5, 4, -31, '#1a1a1a'); PX(c, '#ffffff', cx + Math.round(-2.6 * u), fy + Math.round(-33.2 * u)); PX(c, '#ffffff', cx + Math.round(2.4 * u), fy + Math.round(-33.2 * u));
  R(-1, -29.2, 2, -28.4, '#a8624a');
  // weapon + front arm
  R(8, -26 - swing * 0.3, 12, -13 - swing * 0.3, shade(A, 0.95)); R(8, -14 - swing * 0.3, 12, -11 - swing * 0.3, '#f1c79a');
  if (g.ranged) {
    const bx = 15, by = -22;
    for (let a = -1.25; a <= 1.25; a += 0.08) R(bx + Math.cos(a) * 7 - 0.5, by + Math.sin(a) * 14 - 0.5, bx + Math.cos(a) * 7 + 1, by + Math.sin(a) * 14 + 1, W);
    R(bx, by - 14, bx + 0.6, by + 14, '#e8e4d0'); R(bx - 6, by - 0.5, bx + 9, by + 0.5, '#8b5a2b'); poly(c, [cx + (bx + 9) * u, fy + (by - 1.5) * u, cx + (bx + 12) * u, fy + by * u, cx + (bx + 9) * u, fy + (by + 1.5) * u], '#d4dde6');
  } else {
    R(13, -17, 16, -11, '#5a3d22'); R(10, -19, 19, -17, '#d9b34a'); poly(c, [cx + 13 * u, fy - 19 * u, cx + 14.5 * u, fy - 40 * u, cx + 16 * u, fy - 19 * u], W);
    R(14, -38, 14.8, -20, shade(W, 1.4)); R(15, -36, 16, -20, shade(W, 0.75)); E(12.5, -12, 16.5, -9, '#d9b34a');
  }
}
function heroSprite(g, fr, u) {
  return artGet('hero' + g.armor + '|' + g.weapon + '|' + g.ranged + '|' + fr + '|' + u, () => {
    const w = Math.ceil(30 * u) + 8, h = Math.ceil(50 * u) + 6, cv = mkCanvas(w + 2, h + 2), c = ctx2(cv);
    c.translate(1, 1); paintHero(c, Math.floor(w / 2) - 1, h - 3, u, g, fr); c.setTransform(1, 0, 0, 1, 0, 0);
    finishSprite(cv, { seed: 9, grain: 0.06 }); cv.feetX = Math.floor(w / 2) - 1 + 1; cv.feetY = h - 3 + 1; return cv;
  });
}

/* ---------- stations ---------- */
function oreRock(seed, ore) {
  return artGet('orerock' + seed + ore, () => makeSprite(20, 15, (c) => {
    poly(c, [1, 14, 0, 8, 4, 3, 10, 0, 16, 3, 19, 8, 18, 14], '#7d7d86'); poly(c, [4, 3, 10, 0, 9, 7, 5, 9], '#a3a3ae'); poly(c, [10, 0, 16, 3, 19, 8, 12, 8], '#6a6a74'); poly(c, [5, 9, 12, 8, 18, 14, 1, 14], '#5a5a64');
    for (let i = 0; i < 4; i++) { const ox = 4 + Math.floor(hash2(seed, i, 2) * 12), oy = 3 + Math.floor(hash2(seed, i, 3) * 9); PX(c, ore, ox, oy); PX(c, ore, ox + 1, oy); PX(c, mixc(ore, '#ffffff', 0.5), ox, oy - 1); }
    for (let i = 0; i < 6; i++) PX(c, '#4a4a54', 2 + Math.floor(hash2(seed, i, 4) * 15), 3 + Math.floor(hash2(seed, i, 5) * 10));
  }, { seed }));
}
const ST = {
  furnace(c, w, h, reg) {
    texStone(c, 19, 1, 8, 13, '#7a7570', 1); FR(c, '#2a2624', 18, 0, 10, 2); FR(c, '#a39e96', 18, 2, 10, 1);
    texStone(c, 3, 10, 26, 20, '#8a857e', 2); FR(c, '#a8a39b', 2, 9, 28, 2); FR(c, '#5a554e', 2, 29, 28, 2);
    ell(c, 16, 21, 7, 8, '#a8a39b'); FR(c, '#a8a39b', 9, 21, 14, 9);
    ell(c, 16, 21, 6, 7, '#0e0a08'); FR(c, '#0e0a08', 10, 21, 12, 9);
    for (let y = 18; y < 30; y++) for (let x = 10; x < 22; x++) { const k = (y - 18) / 11; if (hash2(x, y, 3) < k * 0.9) PX(c, mixc('#4a0f05', '#c5460c', Math.min(1, k * 1.1 + hash2(x, y, 4) * 0.2)), x, y); }
    FR(c, '#1b1715', 9, 28, 14, 2); for (let i = 0; i < 6; i++) disc(c, 10 + i * 2.4, 29, 1.2, '#2a2420');
    FR(c, '#6a665f', 4, 12, 3, 2); FR(c, '#6a665f', 25, 12, 3, 2); PX(c, '#ffd23f', 5, 12);
    reg('flames', 16, 29, 0); reg('flames', 12, 29, 1); reg('flames', 20, 29, 2); reg('bubbles', 23, 0, 0.2, '#9a9690'); reg('bubbles', 24, 0, 0.7, '#8a8680');
  },
  anvil(c, w, h) {
    ell(c, 16, 29, 11, 2, '#5a4a38'); texPlanks(c, 11, 17, 11, 13, '#8a5a30', 3, true); ell(c, 16.5, 17, 6, 2.2, '#b98a58'); ell(c, 16.5, 17, 4.2, 1.2, '#d3a572');
    for (let r = 0; r < 3; r++) ell(c, 16.5, 17, 1.2 + r * 1.5, 0.5 + r * 0.4, 'rgba(90,58,30,0.5)');
    poly(c, [3, 12, 11, 12, 28, 12, 27, 15, 21, 16, 20, 17, 12, 17, 11, 16, 9, 15], '#4a5568'); poly(c, [3, 12, 11, 12, 28, 12, 27, 13, 4, 13], '#8a97ab');
    FR(c, '#3a4252', 11, 16, 10, 2); FR(c, '#2e3542', 10, 17, 12, 1);
    FR(c, '#8b5a2b', 24, 20, 2, 9); FR(c, '#5a5a62', 22, 18, 6, 4); FR(c, '#9a9aa6', 22, 18, 6, 1);
    ell(c, 6, 26, 3, 3, '#4a5a78'); ell(c, 6, 24, 3, 1.5, '#4aa3e0'); FR(c, '#cc8844', 7, 18, 1, 6);
  },
  cauldron(c, w, h, reg) {
    ell(c, 16, 29, 12, 2.5, '#2a2218'); for (let i = 0; i < 3; i++) FR(c, '#4a2f1b', 6 + i * 8, 25, 3, 5);
    FR(c, '#3a2a1a', 4, 28, 24, 2); ell(c, 16, 27, 11, 3, '#2a2a30');
    ell(c, 16, 18, 12, 11, '#2c2c36'); FR(c, '#2c2c36', 4, 14, 24, 8); ell(c, 12, 16, 8, 7, '#3d3d4a'); ell(c, 16, 9, 12, 4, '#4a4a58'); ell(c, 16, 9, 10.2, 3, '#1a1a22');
    ell(c, 16, 9.5, 9.6, 2.6, '#58c43a'); ell(c, 14, 9, 6, 1.6, '#7be04a'); for (let i = 0; i < 7; i++) PX(c, hash2(i, 1, 6) > 0.5 ? '#c4ff8a' : '#3d9a28', 8 + Math.floor(hash2(i, 2, 6) * 16), 8 + Math.floor(hash2(i, 3, 6) * 3));
    for (const [rx, ry] of [[5, 15], [27, 15], [8, 22], [24, 22]]) { PX(c, '#8a8a98', rx, ry); }
    for (let i = 0; i < 3; i++) reg('bubbles', 10 + i * 6, 8, i * 2.1, '#b9f58f');
  },
  kitchen(c, w, h, reg) {
    FR(c, '#4a2f1b', 24, 3, 5, 11); texStone(c, 24, 2, 5, 11, '#8a857e', 5); FR(c, '#3a3631', 23, 1, 7, 2);
    texPlanks(c, 3, 15, 26, 15, '#b37a43', 4, true); FR(c, '#5a3a1a', 2, 29, 28, 2); FR(c, '#d9b36c', 2, 14, 28, 1);
    poly(c, [0, 16, 16, 1, 32, 16], '#8a2a22'); poly(c, [0, 16, 16, 1, 16, 16], '#a8362c');
    for (let r = 0; r < 4; r++) { const y = 4 + r * 3, half = 3 + r * 4; for (let x = 16 - half; x < 16 + half; x += 4) { PX(c, '#6e1d17', x, y + 1); PX(c, '#c04a3c', x + 1, y); } }
    FR(c, '#6e1d17', 0, 15, 32, 2); FR(c, '#c04a3c', 0, 16, 32, 1);
    FR(c, '#3a2412', 12, 20, 8, 10); ell(c, 16, 20, 4, 3, '#3a2412'); FR(c, '#5a3a1a', 13, 21, 6, 9); PX(c, '#ffd23f', 18, 26);
    FR(c, '#7a5a30', 5, 20, 5, 5); FR(c, '#bfe3ff', 6, 21, 3, 3); FR(c, '#7a5a30', 7, 21, 1, 3); FR(c, '#7a5a30', 6, 22, 3, 1);
    FR(c, '#7a5a30', 22, 20, 5, 5); FR(c, '#ffd986', 23, 21, 3, 3); FR(c, '#7a5a30', 24, 21, 1, 3);
    ell(c, 5, 29, 2, 1.5, '#7a4a28'); PX(c, '#4fa646', 4, 27); PX(c, '#4fa646', 5, 26); PX(c, '#e5484d', 5, 27);
    reg('bubbles', 26, 1, 0, '#dddddd'); reg('bubbles', 27, 1, 0.5, '#cccccc');
  },
  shop(c, w, h) {
    FR(c, '#5a3a1a', 3, 14, 2, 17); FR(c, '#5a3a1a', 27, 14, 2, 17); texPlanks(c, 4, 20, 24, 11, '#c08848', 7, true); FR(c, '#e0b070', 3, 20, 26, 2); FR(c, '#4a2f1b', 3, 30, 26, 1);
    for (let i = 0; i < 6; i++) { const x = 1 + i * 5, col = i % 2 ? '#f2eee2' : '#d63a3a'; FR(c, col, x, 4, 5, 12); FR(c, shade(col, 0.82), x, 14, 5, 2); ell(c, x + 2.5, 16, 2.5, 1.6, col); if (i % 2 === 0) FR(c, '#e86060', x, 5, 1, 9); }
    FR(c, '#8b2020', 0, 3, 32, 2); FR(c, '#e86060', 0, 3, 32, 1);
    ell(c, 9, 19, 3, 1.5, '#e5484d'); ell(c, 13, 19, 3, 1.5, '#ffd23f'); ell(c, 17, 19, 3, 1.5, '#7fd858'); for (const x of [8, 12, 16]) PX(c, '#ffffff', x, 18);
    disc(c, 23, 18, 2.2, '#ffd23f'); disc(c, 26, 19, 1.8, '#ffd23f'); PX(c, '#fff3b0', 22, 17);
    FR(c, '#8a5a2b', 2, 25, 6, 6); FR(c, '#c08848', 2, 25, 6, 1); FR(c, '#6a431f', 4, 25, 1, 6); FR(c, '#a87838', 24, 26, 5, 5);
    disc(c, 16, 26, 3, '#ffd23f'); disc(c, 16, 26, 2, '#e0b020'); PX(c, '#8b6a00', 16, 26);
  },
  quests(c, w, h, reg) {
    FR(c, '#5a3a1a', 4, 13, 3, 18); FR(c, '#5a3a1a', 25, 13, 3, 18); FR(c, '#74492a', 4, 13, 1, 18); FR(c, '#74492a', 25, 13, 1, 18);
    poly(c, [1, 6, 16, 0, 31, 6, 31, 9, 1, 9], '#7a4a22'); poly(c, [1, 6, 16, 0, 16, 9, 1, 9], '#94602f'); texShingles(c, 3, 5, 26, 4, '#8a5a30', 9);
    texPlanks(c, 3, 9, 26, 16, '#a2702f', 10, false); FR(c, '#4a2f1b', 2, 9, 28, 1); FR(c, '#4a2f1b', 2, 24, 28, 1); FR(c, '#4a2f1b', 2, 9, 1, 16); FR(c, '#4a2f1b', 29, 9, 1, 16);
    for (const [px, py, col, tilt] of [[5, 11, '#f5f0dc', 0], [14, 12, '#fff3b0', 1], [22, 11, '#f5f0dc', 0], [8, 18, '#fff3b0', 1], [17, 18, '#f5f0dc', 0], [24, 18, '#d9e8c0', 1]]) {
      FR(c, '#00000033', px + 1, py + 1, 7, 6); FR(c, col, px, py, 7, 6); for (let l = 0; l < 3; l++) FR(c, '#9a8a6a', px + 1, py + 1 + l * 2, 4 + (l % 2), 1); PX(c, '#d63a3a', px + 3, py - (tilt ? 0 : 0));
    }
    FR(c, '#d63a3a', 26, 21, 2, 2);
    ell(c, 16, 30, 11, 1.5, '#2a3a20');
  },
  factory(c, w, h, reg) {
    FR(c, '#4a5058', 5, 0, 7, 10); FR(c, '#6a727c', 5, 0, 2, 10); FR(c, '#2a2e34', 4, 0, 9, 2); FR(c, '#4a5058', 34, 3, 7, 8); FR(c, '#6a727c', 34, 3, 2, 8); FR(c, '#2a2e34', 33, 3, 9, 2);
    texBrick(c, 2, 12, 44, 19, '#8a4a3a', '#4a2a22', 11); poly(c, [0, 14, 4, 8, 44, 8, 48, 14], '#5d6772'); for (let x = 5; x < 44; x += 3) FR(c, x % 6 === 2 ? '#7d8895' : '#4d5762', x, 9, 1, 5); FR(c, '#3a424c', 0, 13, 48, 2); FR(c, '#8a96a4', 0, 13, 48, 1);
    for (let i = 0; i < 3; i++) { const x = 6 + i * 12; FR(c, '#2e2e34', x - 1, 16, 10, 9); FR(c, '#ffd986', x, 17, 8, 7); FR(c, '#fff0b0', x, 17, 8, 2); FR(c, '#2e2e34', x + 3, 17, 1, 7); FR(c, '#2e2e34', x, 20, 8, 1); }
    FR(c, '#33333a', 38, 17, 7, 13); FR(c, '#4a4a54', 39, 18, 5, 12); FR(c, '#33333a', 41, 18, 1, 12);
    disc(c, 30, 26, 5, '#aab4c0'); disc(c, 30, 26, 3.5, '#6c7886'); disc(c, 30, 26, 1.6, '#3f4955');
    for (let a = 0; a < 8; a++) { const an = a * Math.PI / 4; FR(c, '#aab4c0', 30 + Math.cos(an) * 5.5 - 0.5, 26 + Math.sin(an) * 5.5 - 0.5, 2, 2); }
    FR(c, '#555f6b', 2, 26, 10, 2); FR(c, '#8a96a4', 2, 26, 10, 1); FR(c, '#555f6b', 12, 24, 2, 5);
    reg('bubbles', 8, 0, 0, '#9a9ea6'); reg('bubbles', 37, 3, 0.4, '#8a8e96'); reg('bubbles', 9, 0, 0.9, '#aaaeb6');
  },
  altar(c, w, h) {
    ell(c, 16, 25, 15, 6, '#6e6e7c'); ell(c, 16, 24, 14, 5, '#9a9aa8'); ell(c, 16, 23, 12, 4, '#7c7c8c'); ell(c, 16, 22.5, 9, 3, '#5c5c6c');
    for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2; PX(c, i % 2 ? '#b99bff' : '#8a64e0', 16 + Math.cos(a) * 10.5, 23 + Math.sin(a) * 3.4); }
    for (const px of [3, 25]) { texStone(c, px, 8, 5, 20, '#a3a3b0', px); FR(c, '#c8c8d4', px - 1, 7, 7, 2); FR(c, '#7a7a88', px - 1, 27, 7, 2); PX(c, '#5e8f46', px + 1, 12); PX(c, '#5e8f46', px + 1, 13); PX(c, '#5e8f46', px + 3, 17); }
    for (let i = 0; i < 3; i++) FR(c, '#b99bff', 12 + i * 4, 20, 1, 1);
  },
  dungeon(c, w, h, reg) {
    poly(c, [0, 47, 2, 24, 9, 10, 24, 3, 39, 10, 46, 24, 48, 47], '#74706a'); texStone(c, 0, 18, 48, 29, '#6a665f', 15);
    poly(c, [0, 47, 2, 24, 9, 10, 24, 3, 39, 10, 46, 24, 48, 47, 40, 47, 40, 28, 24, 20, 8, 28, 8, 47], '#6e6a64');
    for (let i = 0; i < 8; i++) { const a = i / 7 * Math.PI; const x = 24 - Math.cos(a) * 16, y = 36 - Math.sin(a) * 15; disc(c, x, y, 3.2, i % 2 ? '#8a867f' : '#7a766f'); }
    for (let y = 22; y < 47; y++) for (let x = 9; x < 39; x++) { const nx = (x - 24) / 15, ny = (y - 36) / 15; if (nx * nx + (ny < 0 ? ny * ny : 0) < 1 && (ny > 0 || nx * nx + ny * ny < 1)) { const k = Math.min(1, ((y - 22) / 25) * 0.4 + Math.abs(nx) * 0.3); PX(c, mixc('#000000', '#1c1824', k), x, y); } }
    for (let i = 0; i < 6; i++) { const x = 14 + i * 4, len = 2 + Math.floor(hash2(i, 1, 8) * 4); poly(c, [x - 1, 21 + (i % 2), x + 1, 21 + (i % 2), x, 21 + (i % 2) + len], '#8a867f'); }
    disc(c, 19, 36, 1.5, '#ff3b3b'); disc(c, 29, 36, 1.5, '#ff3b3b'); PX(c, '#ffd0d0', 19, 35); PX(c, '#ffd0d0', 29, 35);
    FR(c, '#4a2f1b', 4, 28, 2, 11); FR(c, '#4a2f1b', 42, 28, 2, 11); reg('flames', 5, 28, 0); reg('flames', 43, 28, 1);
  },
  boss(c, w, h, reg) {
    for (const px of [2, 38]) { texStone(c, px, 12, 8, 52, '#4a4258', px); FR(c, '#6a6080', px - 1, 10, 10, 3); FR(c, '#2a2438', px - 1, 62, 10, 2); poly(c, [px, 12, px + 4, 4, px + 8, 12], '#2a2438'); poly(c, [px, 12, px + 4, 4, px + 4, 12], '#3a3250'); }
    FR(c, '#100c16', 10, 20, 28, 44); ell(c, 24, 21, 14, 8, '#100c16'); FR(c, '#100c16', 10, 21, 28, 43);
    for (let y = 22; y < 64; y++) for (let x = 10; x < 38; x++) { const k = (y - 22) / 42; if (hash2(x, y, 9) < k * 0.5) PX(c, mixc('#100c16', '#4a1f78', k * 0.8), x, y); }
    for (let i = 0; i < 5; i++) FR(c, '#3a3446', 13 + i * 5, 26, 1, 38);
    ell(c, 24, 14, 13, 11, '#d9d1c0'); ell(c, 24, 12, 12, 9, '#efe8d8'); FR(c, '#d9d1c0', 18, 20, 12, 6); for (let i = 0; i < 4; i++) FR(c, '#8a8272', 19 + i * 3, 21, 1, 4);
    ell(c, 19, 13, 3.5, 4, '#15101a'); ell(c, 29, 13, 3.5, 4, '#15101a'); disc(c, 19, 13, 1.6, '#b44dff'); disc(c, 29, 13, 1.6, '#b44dff'); PX(c, '#f0d0ff', 18, 12); PX(c, '#f0d0ff', 28, 12);
    poly(c, [24, 16, 22, 20, 26, 20], '#15101a');
    FR(c, '#8a7a6a', 16, 2, 2, 4); FR(c, '#8a7a6a', 30, 2, 2, 4);
    reg('flames', 12, 40, 0); reg('flames', 36, 40, 2);
    disc(c, 14, 56, 1.4, '#b44dff'); disc(c, 34, 56, 1.4, '#b44dff');
  },
};
const STATION_FOOT = { furnace: [32, 32], anvil: [32, 32], cauldron: [32, 32], kitchen: [32, 32], shop: [32, 32], quests: [32, 32], factory: [48, 32], altar: [32, 32], dungeon: [48, 48], boss: [48, 64] };

/* ---------- compose the whole scene ---------- */
function buildWorldArt(T) {
  const dyn = { flames: [], waves: [], bubbles: [], farm: null, qmark: null, bmark: null, crystal: null, sparks: [] };
  const cv = paintGround(T, dyn), c = ctx2(cv), items = [], labels = [];
  const R = k => T.rects[k].map(v => v / PXS);
  const tree = (x, y, v, seed) => { const s = artGet('tree' + v + '_' + seed, () => treeSprite(v, seed)); return s; };
  const isBorder = (x, y) => x === 0 || x === COLS - 1 || y < 2 || y >= ROWS - 2;
  const addTree = (cx, cy, h, dark) => {                           // cx, cy: base-center in art px
    const v = h < 0.14 ? 3 : h < 0.2 ? 2 : h < 0.55 ? 0 : 1, seed = Math.floor(h * 1000) % 9, s = tree(0, 0, v, seed);
    items.push({ y: cy, draw: () => { shadowAt(c, cx + 1, cy - 1, 9, 3.2, 0.34); blit(c, s, cx - 13, cy - 31, 1); if (dark) { c.fillStyle = 'rgba(8,24,12,0.22)'; c.fillRect(cx - 13, cy - 31, 26, 32); } } });
  };
  // border forest + decor
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) if (isBorder(x, y)) {
    const j = hash2(x, y, 90); addTree(x * LC + 8 + Math.round((j - 0.5) * 4), y * LC + 15 + Math.round((hash2(x, y, 91) - 0.5) * 3), hash2(x, y, 92), true);
  }
  for (const [kind, x, y] of T.decor) {
    if (kind === 'tree') addTree(x * LC + 8, y * LC + 15, hash2(x, y, 93), false);
    else if (kind === 'rock') { const s = artGet('rock' + (x + y) % 4, () => rockSprite((x * 7 + y) % 4)); items.push({ y: y * LC + 14, draw: () => { shadowAt(c, x * LC + 9, y * LC + 14, 7, 2.4, 0.3); blit(c, s, x * LC + 1, y * LC + 4, 1); } }); }
    else if (kind === 'flower') { const col = ['#ff7eb6', '#ffd23f', '#f5f5f5', '#9b8cff'][Math.floor(hash2(x, y, 94) * 4)], s = artGet('fl' + col, () => flowerSprite(col, 1)); const fx = x * LC + 2 + Math.floor(hash2(x, y, 95) * 9), fy = y * LC + 3 + Math.floor(hash2(x, y, 96) * 8); items.push({ y: fy + 6, draw: () => blit(c, s, fx, fy, 1) }); }
  }
  // forest patch (dense)
  { const [x0, y0, x1, y1] = R('forest'); let n = 0; for (let ty = 0; ty < 3; ty++) for (let tx = 0; tx < 4; tx++) for (let k = 0; k < 2; k++) { const j = hash2(tx, ty, 100 + k); addTree(x0 + tx * LC + 8 + Math.round((hash2(tx, ty, 101 + k) - 0.5) * 8) + k * 3, y0 + ty * LC + 15 + k * 5, hash2(tx * 3 + k, ty, 102), false); n++; }
    const stump = makeSprite(10, 9, (cc) => { texPlanks(cc, 0, 3, 10, 6, '#7a4a22', 3, true); ell(cc, 5, 3, 5, 2.4, '#b98a58'); ell(cc, 5, 3, 3, 1.4, '#d3a572'); FR(cc, '#9aa4b2', 6, 0, 2, 4); FR(cc, '#cdd6e0', 6, 0, 3, 1); FR(cc, '#7a4a22', 4, 1, 1, 3); });
    items.push({ y: y1 + 3, draw: () => { shadowAt(c, x0 + 12, y1 - 1, 6, 2, 0.3); blit(c, stump, x0 + 6, y1 - 11, 1); } });
    const logs = makeSprite(14, 8, (cc) => { for (let i = 0; i < 3; i++) { const lx = i === 2 ? 3 : i * 6, ly = i === 2 ? 0 : 3; FR(cc, '#7a4a22', lx, ly, 12 - (i === 2 ? 2 : 0), 4); FR(cc, '#94602f', lx, ly, 12, 1); ell(cc, lx + 11 - (i === 2 ? 2 : 0), ly + 2, 1.6, 2, '#d3a572'); } });
    items.push({ y: y1 + 4, draw: () => { shadowAt(c, x1 - 12, y1, 8, 2, 0.3); blit(c, logs, x1 - 20, y1 - 8, 1); } }); }
  // quarry rocks
  { const [x0, y0, x1, y1] = R('quarry'); let k = 0; for (let ty = 0; ty < 3; ty++) for (let tx = 0; tx < 3; tx++) { k++; const ore = (tx + ty) % 2 ? '#c46b2f' : '#e0b030', s = oreRock(k, ore); const bx = x0 + 2 + tx * 19 - (ty % 2) * 3, by = y0 + ty * 14 + 4; items.push({ y: by + 15, draw: () => { shadowAt(c, bx + 11, by + 14, 9, 2.6, 0.34); blit(c, s, bx, by, 1); } }); dyn.sparks.push([(bx + 10) * PXS, (by + 6) * PXS, k * 1.7]); }
    const cart = makeSprite(16, 11, (cc) => { poly(cc, [1, 2, 15, 2, 13, 8, 3, 8], '#6a4a2a'); texPlanks(cc, 2, 3, 12, 5, '#7a5a30', 4, false); FR(cc, '#3a3a42', 1, 2, 14, 1); disc(cc, 5, 9, 2, '#2a2a30'); disc(cc, 11, 9, 2, '#2a2a30'); disc(cc, 5, 9, 0.8, '#8a8a96'); disc(cc, 11, 9, 0.8, '#8a8a96'); ell(cc, 8, 2, 5, 2, '#7d7d86'); ell(cc, 6, 1, 2, 1.2, '#e0b030'); });
    items.push({ y: y1 + 2, draw: () => { shadowAt(c, x1 - 12, y1 - 2, 9, 2, 0.3); blit(c, cart, x1 - 19, y1 - 13, 1); } }); }
  // farm fence + scarecrow
  { const [x0, y0, x1, y1] = R('farm'); const post = makeSprite(3, 9, (cc) => { FR(cc, '#7a4a22', 0, 1, 3, 8); FR(cc, '#a8703a', 0, 0, 3, 2); }, { grain: 0.04 });
    const rail = (xa, ya, wd, ht) => items.push({ y: ya + ht, draw: () => { FR(c, '#8a5a30', xa, ya, wd, ht); FR(c, '#a8703a', xa, ya, wd, 1); FR(c, 'rgba(0,0,0,0.25)', xa, ya + ht, wd, 1); } });
    rail(x0 - 2, y0 - 3, x1 - x0 + 5, 1.5); rail(x0 - 2, y1 + 1, x1 - x0 + 5, 1.5); rail(x0 - 2, y0 - 6, 2, y1 - y0 + 9); rail(x1 + 1, y0 - 6, 2, y1 - y0 + 9);
    for (let x = x0 - 3; x <= x1 + 1; x += 10) for (const yy of [y0 - 8, y1 - 3]) items.push({ y: yy + 9, draw: () => blit(c, post, x, yy, 1) });
    for (const yy of [y0 + 8, y0 + 22]) for (const xx of [x0 - 3, x1 + 1]) items.push({ y: yy + 9, draw: () => blit(c, post, xx, yy, 1) }); dyn.farm = [x0 * PXS, y0 * PXS, (x1 - x0) * PXS, (y1 - y0) * PXS]; }
  // pond decor
  { const [x0, y0, x1, y1] = R('pond');
    const pad = (lx, ly, s) => { const sp = artGet('pad' + s, () => makeSprite(8, 5, (cc) => { ell(cc, 4, 2.5, 3.5, 2, '#3f9a3f'); poly(cc, [4, 2.5, 8, 0, 8, 3], '#2f7a8a'); PX(cc, '#6fd36f', 2, 1); }, { grain: 0.04 })); items.push({ y: ly + 5, draw: () => blit(c, sp, lx, ly, 1) }); };
    pad(x0 + 14, y0 + 12, 1); pad(x0 + 36, y0 + 20, 2); pad(x0 + 22, y0 + 28, 3);
    const reed = makeSprite(7, 14, (cc) => { for (let i = 0; i < 3; i++) { FR(cc, '#4a8a3a', 1 + i * 2, 3 + i % 2, 1, 11 - i % 2); } FR(cc, '#7a4a22', 2, 1, 2, 4); FR(cc, '#a8703a', 2, 1, 1, 4); FR(cc, '#7a4a22', 5, 3, 2, 4); }, { grain: 0.05 });
    for (const [rx, ry] of [[x0 + 1, y1 - 8], [x0 + 5, y1 - 6], [x1 - 9, y1 - 7], [x1 - 4, y0 + 24]]) items.push({ y: ry + 14, draw: () => blit(c, reed, rx, ry, 1) });
    const dock = makeSprite(20, 9, (cc) => { texPlanks(cc, 0, 0, 20, 7, '#9a6a38', 11, false); for (const px of [1, 17]) { FR(cc, '#5a3a1a', px, 5, 2, 4); } }, { grain: 0.05 });
    items.push({ y: y0 + 40, draw: () => { shadowAt(c, x1 - 8, y0 + 38, 10, 3, 0.25); blit(c, dock, x1 - 18, y0 + 28, 1); } });
    for (let i = 0; i < 8; i++) dyn.waves.push([(x0 + 10 + (i % 4) * 14 + hash2(i, 1, 120) * 6) * PXS, (y0 + 8 + Math.floor(i / 4) * 24 + hash2(i, 2, 120) * 10) * PXS]); }
  // stations
  const reg = (ox, oy) => (type, ax, ay, a, b) => { const X = (ox + ax) * PXS, Y = (oy + ay) * PXS; if (type === 'flames') dyn.flames.push([X, Y, a || 0]); else if (type === 'bubbles') dyn.bubbles.push([X, Y, a || 0, b || '#dddddd']); };
  for (const [sid, label, [tx, ty, tw, th]] of D.STATIONS) {
    const ox = tx * LC, oy = ty * LC, fw = tw * LC, fh = th * LC;
    labels.push([label, (tx + tw / 2) * CELL, ty * CELL - 7]);
    if (!ST[sid]) continue;
    const spr = makeSprite(fw, fh, (cc) => ST[sid](cc, fw, fh, reg(ox, oy)), { seed: 20 + tx });
    items.push({ y: oy + fh, draw: () => { shadowAt(c, ox + fw / 2 + 1, oy + fh - 1, fw * 0.42, 3.4, 0.3); blit(c, spr, ox - 1, oy - 1, 1); } });
    if (sid === 'quests') dyn.qmark = [(tx + tw / 2) * CELL, ty * CELL - 8];
    if (sid === 'boss') dyn.bmark = [(tx + tw / 2) * CELL, ty * CELL - 8];
    if (sid === 'altar') dyn.crystal = [ox * PXS, oy * PXS];
  }
  items.sort((a, b) => a.y - b.y); for (const it of items) it.draw();
  return { cv, dyn, labels };
}

/* ---------- labels and markers (drawn at final resolution) ---------- */
function artLabel(c, cx, y, text) {
  c.font = `bold 11px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
  const w = Math.ceil(c.measureText(text).width) + 12, x = Math.round(cx - w / 2), h = 16, top = Math.round(y - h / 2);
  c.fillStyle = 'rgba(14,18,28,0.72)'; c.beginPath(); c.roundRect(x, top, w, h, 6); c.fill();
  c.strokeStyle = 'rgba(255,225,150,0.55)'; c.lineWidth = 1; c.beginPath(); c.roundRect(x + 0.5, top + 0.5, w - 1, h - 1, 6); c.stroke();
  c.fillStyle = '#000'; c.fillText(text, cx + 1, y + 1.5); c.fillStyle = '#fff4d6'; c.fillText(text, cx, y + 0.5);
}
function artBang(c, x, y, col) {
  c.save(); c.shadowColor = col; c.shadowBlur = 10; c.font = `900 26px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.lineWidth = 4; c.strokeStyle = '#3a2410'; c.strokeText('!', x, y); c.fillStyle = col; c.fillText('!', x, y); c.restore();
}
