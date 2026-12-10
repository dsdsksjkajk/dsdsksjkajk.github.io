'use strict';
/* Pixel-art icons for the HUD and hotbar (generated once, cached as data URLs). */
const UI_ICON_PAINT = {
  heart(c) { disc(c, 3.5, 3.5, 3.2, '#e5484d'); disc(c, 8.5, 3.5, 3.2, '#e5484d'); poly(c, [0.2, 4.5, 11.8, 4.5, 6, 11.5], '#e5484d'); PX(c, '#ffb3b8', 2, 2); PX(c, '#ffb3b8', 3, 1); },
  food(c) { ell(c, 4.5, 4.5, 4, 3.4, '#c9772b'); ell(c, 3.6, 3.6, 2, 1.6, '#e8a050'); FR(c, '#f4efe0', 7, 6, 3, 2); disc(c, 10.5, 9.5, 1.3, '#f4efe0'); disc(c, 9.2, 10.6, 1.3, '#f4efe0'); },
  coin(c) { disc(c, 6, 6, 5.4, '#c9951a'); disc(c, 6, 6, 4.4, '#ffd23f'); disc(c, 6, 6, 2.6, '#e0b020'); FR(c, '#fff3b0', 5, 3, 1, 5); PX(c, '#fff3b0', 3, 3); },
  bag(c) { ell(c, 6, 7.5, 5, 4.2, '#a8703a'); ell(c, 5, 6.5, 2.4, 2, '#c9904f'); poly(c, [3.5, 3.4, 8.5, 3.4, 7.6, 1.2, 4.4, 1.2], '#8a5a2b'); FR(c, '#d9b34a', 3, 3, 6, 1); FR(c, '#5a3a1a', 5, 8, 2, 2); },
  scroll(c) { FR(c, '#f1e6c4', 2, 2, 8, 8); FR(c, '#c9b88a', 2, 9, 8, 1); ell(c, 6, 2, 4.4, 1.3, '#d8c898'); ell(c, 6, 10, 4.4, 1.3, '#d8c898'); for (let i = 0; i < 3; i++) FR(c, '#7a6a4a', 3, 4 + i * 2, 5 + (i % 2), 1); },
  gear(c) { for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; FR(c, '#aab4c0', 5.2 + Math.cos(a) * 4.6, 5.2 + Math.sin(a) * 4.6, 2, 2); } disc(c, 6, 6, 4, '#aab4c0'); disc(c, 6, 6, 1.8, '#303846'); PX(c, '#e8eef5', 4, 3); },
  expand(c) { for (const [x, y, dx, dy] of [[1, 1, 1, 1], [10, 1, -1, 1], [1, 10, 1, -1], [10, 10, -1, -1]]) { FR(c, '#e8eef5', x, y, 1, 1); FR(c, '#e8eef5', x + dx, y, 2 * dx > 0 ? 2 : 1, 1); FR(c, '#e8eef5', x, y + dy, 1, 2 * dy > 0 ? 2 : 1); FR(c, '#e8eef5', x + dx, y + dy, 1, 1); } },
  quest(c) { FR(c, '#f1e6c4', 2, 1, 8, 10); FR(c, '#c9b88a', 2, 10, 8, 1); FR(c, '#d63a3a', 5, 3, 2, 4); FR(c, '#d63a3a', 5, 8, 2, 2); },
  skull(c) { ell(c, 6, 5, 4.6, 4.2, '#efe8d8'); FR(c, '#efe8d8', 3, 7, 6, 4); FR(c, '#15101a', 3, 4, 2, 2); FR(c, '#15101a', 7, 4, 2, 2); FR(c, '#8a8272', 4, 9, 1, 2); FR(c, '#8a8272', 6, 9, 1, 2); FR(c, '#8a8272', 8, 9, 1, 2); PX(c, '#b44dff', 3, 4); PX(c, '#b44dff', 8, 4); },
  star(c) { poly(c, [6, 0.5, 7.6, 4.4, 11.8, 4.6, 8.4, 7.2, 9.6, 11.4, 6, 9, 2.4, 11.4, 3.6, 7.2, 0.2, 4.6, 4.4, 4.4], '#ffd23f'); PX(c, '#fff6c0', 5, 3); },
  slot(c) { },
};
const uiIconCache = {};
function uiIcon(name) {
  if (uiIconCache[name]) return uiIconCache[name];
  const cv = makeSprite(12, 12, UI_ICON_PAINT[name] || UI_ICON_PAINT.slot, { seed: name.length * 5, grain: 0.07, rim: 0.9 });
  return (uiIconCache[name] = upscaleTo(cv, 42, 42).toDataURL());
}
function applyUiIcons(root) { (root || document).querySelectorAll('img[data-ui]').forEach(im => { if (!im.src || im.dataset.done !== im.dataset.ui) { im.src = uiIcon(im.dataset.ui); im.dataset.done = im.dataset.ui; } }); }
function paintPortrait(cv, gear) {
  const sp = heroSprite(gear, -1, 1), c = cv.getContext('2d'); c.imageSmoothingEnabled = false; c.clearRect(0, 0, cv.width, cv.height);
  const g = c.createRadialGradient(22, 18, 4, 22, 22, 32); g.addColorStop(0, '#5a6f8e'); g.addColorStop(1, '#222a3c'); c.fillStyle = g; c.fillRect(0, 0, cv.width, cv.height);
  const sx = Math.round(sp.feetX - 11), sy = Math.round(sp.feetY - 47);
  c.drawImage(sp, sx, sy, 22, 22, 0, 0, cv.width, cv.height);
}
