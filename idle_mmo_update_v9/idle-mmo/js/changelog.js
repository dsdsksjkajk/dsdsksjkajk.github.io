/* Update log. Add new versions at the TOP. `v` is shown to players and decides when the "What's new" popup appears. */
const CHANGELOG = [
  { v: '1.3', date: '10 Dec 2026', items: [
    'Art overhaul: the whole game is redrawn as textured pixel art - grass, dirt paths, water, bark, brick, stone and shingles instead of flat shapes.',
    'Every building has new detail (a brick furnace with live fire, a striped market stall, a quest board covered in notes, a skull-faced boss gate...).',
    'Battles now have a different backdrop for every area and boss, plus fully redrawn heroes and monsters that show your armour and weapon tier.',
    'Every monster and boss was redrawn from scratch: lit, textured bodies with their own anatomy (fur, scales, bark, stone, bone) instead of simple shapes.',
    'Battle backdrops are alive: drifting clouds, birds, rolling waves, falling leaves, drips and glowing crystals, swamp fog and wisps, flickering candles, snow, aurora, embers and smoke.',
    'New game interface: character frame with portrait and level, HP/hunger/gold bars, minimap, active-quest tracker, potion timers, and a hotbar with Bag, Stats, quick-Eat (F) and your six loadouts (keys 5-0). Panels and buttons were restyled, and the HUD no longer covers the map. The Anvil & Crafting menu now keeps your level and category tabs locked at the top while only the recipe list scrolls.',
    'New monster, boss and battle-background art: 35 hand-made pixel creatures and 9 painted backdrops (Kraken Spawn still uses the old art for now). The hero has new art too, and still changes with your armour and weapon.',
    'Item icons, workers, crops and the Ascension crystal were redrawn to match.',
  ] },
  { v: '1.2', date: '10 Dec 2026', items: [
    'Update log added: the Menu now has an "Update log" button, and a "What\'s new" window appears once after each update.',
  ] },
  { v: '1.1', date: '2 Dec 2026', items: [
    'Phone and tablet support: on-screen joystick and a Use button that names the building you are next to. Panels resize for small screens.',
    'New combat area: Murkwater Swamp (3 stars) with Bog Toad, Giant Leech, Marsh Hag and Will-o\'-Wisp.',
    'New boss: the Bog Queen (combat or archery level 28). Drops Boss Essence, Bog Moss and a chance at the Bog Queen\'s Heart.',
    'New ring: Mossy Signet (+3 DEF, +20 HP), crafted at the Anvil from swamp loot.',
    'Trading Post: new "Sell surplus" button keeps 100 of every crafting material plus all food, arrows and gear. "Sell ALL" now asks you to confirm.',
  ] },
  { v: '1.0', date: '', items: [
    'Launch: accounts with a username and password, and your progress saved online.',
    'Gather, smelt, craft, brew, cook and farm. Skill-based combat in seven areas, three bosses, quests, prestige and automation.',
  ] },
];
