/* Hand-made (AI generated) art. Anything missing here falls back to the procedural art. */
const IMG_MOBS = ['giant_rat','crow','wild_boar','scarecrow','sand_crab','seagull','pirate_skeleton','forest_wolf','bandit','giant_spider','treant','cavern_slime','cave_bat','goblin_miner','rock_golem',
  'bog_toad','giant_leech','marsh_hag','wisp','poltergeist','haunted_armor','banshee','undead_warrior','frost_wolf','ice_wraith','yeti','frost_giant','fire_imp','salamander','lava_elemental','molten_drake',
  'slime_king','bone_colossus','bog_queen','ancient_dragon'];
const IMG_BGS = ['fields','beach','forest','caves','ghost','ice','volcano','swamp','boss_lair'];
const MOBIMG = {}, BGIMG = {}, FLYERS = { bird: 1, bat: 1, ghost: 1 };
function loadArt(map, list, dir, ext) {
  for (const id of list) { const im = new Image(); im.onload = () => { map[id] = im; if (window.UI && UI.dirty !== undefined) UI.artReady = true; }; im.onerror = () => {}; im.src = `img/${dir}/${id}.${ext}`; }
}
loadArt(MOBIMG, IMG_MOBS, 'mobs', 'png'); loadArt(BGIMG, IMG_BGS, 'bg', 'jpg');
BOSS_BG.slime_king = 'boss_lair'; BOSS_BG.bone_colossus = 'boss_lair';

const _enemySprite = enemySprite;
enemySprite = function (sp, scale) {
  const im = sp && MOBIMG[sp.id];
  if (!im) return _enemySprite(sp, scale);
  const s = scale !== undefined ? scale : (sp.scale || 1.5), wide = im.width > im.height * 1.3;
  const hL = Math.min(200, 125 * s * (wide ? 0.8 : 1)), wL = Math.min(330, hL * im.width / im.height), hL2 = wL * im.height / im.width;
  const key = 'img_' + sp.id + '|' + Math.round(s * 100);
  return artGet(key, () => {
    const lift = FLYERS[sp.kind] ? 10 : 0, W = Math.round(wL / PXS), H = Math.round(hL2 / PXS) + lift;
    const cv = mkCanvas(W, H), c = cv.getContext('2d'); c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
    c.drawImage(im, 0, 0, W, H - lift); cv.ox = W / 2; cv.gy = H - 0.5; return cv;
  });
};
const _artSpriteURL = artSpriteURL;
artSpriteURL = function (sp) {
  const im = sp && MOBIMG[sp.id]; if (!im) return _artSpriteURL(sp);
  const key = 'thumb_' + sp.id; if (iconCache2[key]) return iconCache2[key];
  const out = mkCanvas(60, 60), c = out.getContext('2d'), k = Math.min(54 / im.width, 54 / im.height);
  c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
  c.drawImage(im, Math.round(30 - im.width * k / 2), Math.round(31 - im.height * k / 2), Math.round(im.width * k), Math.round(im.height * k));
  return (iconCache2[key] = out.toDataURL());
};
const _backdropFor = backdropFor;
backdropFor = function (b) {
  const key = backdropKey(b), im = BGIMG[key]; if (!im) return _backdropFor(b);
  return artGet('bgimg_' + key, () => {
    const cv = mkCanvas(BW, BH), c = cv.getContext('2d'); c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
    c.drawImage(im, 0, 0, BW, BH);
    const vg = c.createRadialGradient(BW / 2, BH / 2, BH * 0.5, BW / 2, BH / 2, BW * 0.65); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.3)'); c.fillStyle = vg; c.fillRect(0, 0, BW, BH);
    return cv;
  });
};
const _animLayer = animLayer;
animLayer = function (c, b, t, layer) { if (layer === 'back' && BGIMG[backdropKey(b)]) return; return _animLayer(c, b, t, layer); };

/* ---- hero (body + sword are separate so armour and weapon can change) ---- */
let HEROIMG = null, HERO_SWORD = null; const HERO_VAR = {};
{ const b = new Image(), w = new Image(); let n = 0;
  const done = () => { if (++n < 2) return; HEROIMG = b; HERO_SWORD = w; try { const pc = document.getElementById('portrait'); if (pc) paintPortrait(pc, heroGear()); } catch (e) {} };
  b.onload = done; w.onload = done; b.src = 'img/hero_body.png'; w.src = 'img/hero_sword.png'; }
const HERO_AX = 0.36, _blitHero = blitHero;
const heroHex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
function heroVariant(g) {
  const key = (g.armor | 0) + '|' + (g.weapon | 0) + '|' + (g.ranged ? 1 : 0);
  if (HERO_VAR[key]) return HERO_VAR[key];
  const W = HEROIMG.width, H = HEROIMG.height, cv = mkCanvas(W, H), c = cv.getContext('2d');
  c.drawImage(HEROIMG, 0, 0);
  try {
    const at = Math.min(3, g.armor | 0), wt = Math.min(3, g.weapon | 0);
    if (at > 0) {               /* recolour the tunic only */
      const d = c.getImageData(0, 0, W, H), p = d.data, col = heroHex(D.ARMOR_COLORS[at]);
      for (let y = 40; y < 98; y++) for (let x = 0; x < 70; x++) {
        const i = (y * W + x) * 4, r = p[i], gg = p[i + 1], bb = p[i + 2];
        if (p[i + 3] < 200 || r < 60 || gg > 120 || r < gg * 1.25) continue;   /* skip outline, skin, shirt */
        const l = Math.min(1.7, (0.3 * r + 0.59 * gg + 0.11 * bb) / 70);
        p[i] = Math.min(255, col[0] * l); p[i + 1] = Math.min(255, col[1] * l); p[i + 2] = Math.min(255, col[2] * l);
      }
      c.putImageData(d, 0, 0);
    }
    if (g.ranged) {             /* bow in the hand */
      const bc = D.WEAPON_COLORS[wt]; c.lineCap = 'round';
      c.strokeStyle = '#1b1008'; c.lineWidth = 5.5; c.beginPath(); c.moveTo(74, 52); c.quadraticCurveTo(96, 80, 74, 108); c.stroke();
      c.strokeStyle = bc; c.lineWidth = 3.2; c.beginPath(); c.moveTo(74, 52); c.quadraticCurveTo(96, 80, 74, 108); c.stroke();
      c.strokeStyle = '#e8e8e8'; c.lineWidth = 1; c.beginPath(); c.moveTo(74, 52); c.lineTo(74, 108); c.stroke();
    } else {
      const sc = mkCanvas(W, H), sx = sc.getContext('2d'); sx.drawImage(HERO_SWORD, 0, 0);
      const d = sx.getImageData(0, 0, W, H), p = d.data, col = heroHex(D.WEAPON_COLORS[wt]);
      for (let i = 0; i < p.length; i += 4) {
        if (!p[i + 3]) continue; const r = p[i], gg = p[i + 1], bb = p[i + 2], mx = Math.max(r, gg, bb), mn = Math.min(r, gg, bb);
        if (mx - mn > 60 || mx < 70) continue;           /* keep the golden guard and the outline */
        const l = Math.min(1.25, (0.3 * r + 0.59 * gg + 0.11 * bb) / 200);
        p[i] = Math.min(255, col[0] * l); p[i + 1] = Math.min(255, col[1] * l); p[i + 2] = Math.min(255, col[2] * l);
      }
      sx.putImageData(d, 0, 0); c.drawImage(sc, 0, 0);
    }
  } catch (e) { c.drawImage(HERO_SWORD, 0, 0); }
  return (HERO_VAR[key] = cv);
}
blitHero = function (c, g, x, feetY, u, fr, flip) {
  if (!HEROIMG || !HERO_SWORD) return _blitHero(c, g, x, feetY, u, fr, flip);
  const img = heroVariant(g), H = 42 + (u - 0.5) * (125 - 42) / 0.75, W = H * img.width / img.height, walking = fr >= 0;
  const bob = walking ? -Math.abs(Math.sin(fr * Math.PI / 2 + 0.4)) * Math.max(1.5, H * 0.04) : 0, lean = walking ? (fr % 2 ? 0.03 : -0.03) : 0;
  c.save(); c.translate(Math.round(x), Math.round(feetY + bob)); if (flip) c.scale(-1, 1); c.rotate(lean); c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
  c.drawImage(img, -W * HERO_AX, -H, W, H); c.restore();
};
const _paintPortrait = paintPortrait;
paintPortrait = function (cv, gear) {
  if (!HEROIMG) return _paintPortrait(cv, gear);
  const c = cv.getContext('2d'); c.clearRect(0, 0, cv.width, cv.height);
  const g = c.createRadialGradient(22, 18, 4, 22, 22, 32); g.addColorStop(0, '#5a6f8e'); g.addColorStop(1, '#222a3c'); c.fillStyle = g; c.fillRect(0, 0, cv.width, cv.height);
  c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
  const hw = HEROIMG.width * 0.42; c.drawImage(heroVariant(gear), HEROIMG.width * 0.1, 0, hw, hw, 0, 0, cv.width, cv.height);
};
