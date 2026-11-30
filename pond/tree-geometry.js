// The shape of a Christmas tree, shared by the bot and the website (tools/build-site-data.js copies this
// file into site/). Units are sprite pixels: x = left/right of the centre line, y = down from the tip.
// A tree is a stack of tiers; it grows a tier at the bottom for every TIER_ITEMS decorations, so a
// decoration's spot (measured from the tip) never moves when the tree gets taller.
(function (root) {
  const MIN_TIERS = 3;
  const TIER_ITEMS = 30; // one more tier per this many decorations
  const MAX_TIERS = 40;

  const tierCount = (items) => Math.min(MAX_TIERS, MIN_TIERS + Math.floor(Math.max(0, items) / TIER_ITEMS));

  // tier i: where it starts and ends, and how wide it is at both ends (half-widths)
  function tier(i) {
    return { top: 4 + i * 7.5, bottom: 14 + i * 9.5, halfTop: 1 + i * 2, halfBottom: 8.5 + i * 3.5 };
  }

  // half-width of the branches at height y (0 where there are no branches)
  function halfWidth(y, tiers) {
    let best = 0;
    for (let i = 0; i < tiers; i++) {
      const t = tier(i);
      if (y < t.top || y > t.bottom) continue;
      const k = (y - t.top) / (t.bottom - t.top);
      best = Math.max(best, t.halfTop + (t.halfBottom - t.halfTop) * k);
    }
    return best;
  }

  // overall size, including the trunk and pot below the branches
  function size(tiers) {
    const last = tier(tiers - 1);
    const half = Math.ceil(last.halfBottom) + 1;
    return { width: half * 2 + 1, branchesBottom: Math.ceil(last.bottom), height: Math.ceil(last.bottom) + 10, half };
  }

  // is (x, y) on the branches, with a little margin so decorations don't hang off the edge
  function onBranches(x, y, tiers, margin = 1) {
    return Math.abs(x) <= halfWidth(y, tiers) - margin && y >= 4 && y <= size(tiers).branchesBottom - 1;
  }

  // a random spot on the branches (rnd = a function returning 0..1)
  function randomSpot(tiers, rnd = Math.random) {
    const bottom = size(tiers).branchesBottom;
    for (let tries = 0; tries < 200; tries++) {
      // favour lower, wider parts a little so the tip doesn't get crowded
      const y = 5 + Math.sqrt(rnd()) * (bottom - 6);
      const h = halfWidth(y, tiers) - 1.5;
      if (h <= 0) continue;
      const x = (rnd() * 2 - 1) * h;
      if (onBranches(x, y, tiers)) return { x: Math.round(x * 2) / 2, y: Math.round(y * 2) / 2 };
    }
    return { x: 0, y: 8 };
  }

  const G = { MIN_TIERS, TIER_ITEMS, tierCount, tier, halfWidth, size, onBranches, randomSpot };
  if (typeof module !== "undefined" && module.exports) module.exports = G;
  else root.TREE_GEO = G;
})(typeof window !== "undefined" ? window : globalThis);
