/* Firebase web config: Firebase console -> Project settings -> Your apps -> Web app.
   These values are MEANT to be public; database.rules.json decides who can move which dot.
   Put the same apiKey and databaseURL at the top of flatmmo-live-map.user.js too. */
window.LIVE_CONFIG = {
  firebase: {
    apiKey: 'AIzaSyCgRZrkeWgvkj_qXhnu8gZMIs0ItpVXgQ0',
    authDomain: 'flatmmo-live-map.firebaseapp.com',
    databaseURL: 'https://flatmmo-live-map-default-rtdb.europe-west1.firebasedatabase.app',
    projectId: 'flatmmo-live-map',
  },
  mapImageBase: 'https://flatmmo.com/images/maps/',   // the game's own map backgrounds
  imagePxPerTile: 64,
  offlineAfterSeconds: 45,                            // no update for this long = shown as offline
  hideAfterMinutes: 60,                               // players last seen longer ago than this aren't listed

  // Overworld maps are named mXXXX_YYYY and sit on a grid, each 24 x 14 tiles. x grows east, y grows NORTH (yUp).
  // They form separate regions (groups of nearby maps). Maps not listed here still appear as soon as a player walks there.
  world: {
    origin: [1000, 1000],
    yUp: true,
    mapW: 24, mapH: 14,
    joinWithin: 4,    // maps this many grid steps apart still count as one area
    maps: [
      'm1010_970', 'm1011_970', 'm1012_970', 'm1013_970', 'm1007_971', 'm1008_971', 'm1009_971', 'm1010_971',
      'm1011_971', 'm1007_972', 'm1008_972', 'm1009_972', 'm1010_972', 'm1011_972', 'm1012_972', 'm1013_972',
      'm1007_973', 'm1008_973', 'm1009_973', 'm1010_973', 'm1008_974', 'm1008_975', 'm1008_979', 'm1008_980',
      'm1008_990', 'm1006_991', 'm1007_991', 'm1008_991', 'm1009_991', 'm1000_999', 'm1001_999', 'm1002_999',
      'm1003_999', 'm1004_999', 'm1006_999', 'm1007_999', 'm1008_999', 'm1000_1000', 'm1001_1000', 'm1002_1000',
      'm1005_1000', 'm1006_1000', 'm1007_1000', 'm1008_1000', 'm1009_1000', 'm1001_1001', 'm1002_1001', 'm1003_1001',
      'm1004_1001', 'm1005_1001', 'm1006_1001', 'm1007_1001', 'm1008_1001', 'm1009_1001', 'm1013_1001', 'm1001_1002',
      'm1002_1002', 'm1003_1002', 'm1007_1002', 'm1008_1002', 'm1009_1002', 'm1010_1002', 'm1011_1002', 'm1012_1002',
      'm1013_1002', 'm1014_1002', 'm1015_1002', 'm1007_1003', 'm1015_1003', 'm1000_1100', 'm1000_1101', 'm1000_1102',
      'm1001_1102', 'm1000_1103', 'm1001_1103', 'm1000_1104', 'm1000_1105', 'm1000_1106', 'm1000_1107', 'm1000_1108',
      'm999_1109', 'm1000_1109', 'm999_1110', 'm1000_1110', 'm1001_1110', 'm1002_1110', 'm1003_1110', 'm999_1111',
      'm1001_1111', 'm1002_1111', 'm1001_1112', 'm1000_1113', 'm1001_1113', 'm1002_1114', 'm1003_1115', 'm1013_1140',
      'm1013_1141', 'm1013_1142', 'm1012_1143', 'm1013_1143', 'm1014_1143', 'm1015_1143', 'm1016_1143'
    ],
  },
  // Some areas are numbered far away but actually join on. Each rule moves a block of map numbers next to where it connects.
  shifts: [
    { x: [990, 1012],  y: [1090, 1135], dx: 1,  dy: -97 },   // jungle & volcano: m1000_1100 joins north of the coast at m1001_1002
    { x: [1000, 1015], y: [986, 992],   dx: 1,  dy: 7 },     // docks & piers: join under the south coast (m1007_999)
    { x: [1000, 1015], y: [976, 985],   dx: -1, dy: 17 },    // small island: under the piers
    { x: [1000, 1020], y: [960, 975],   dx: -1, dy: 20 },    // desert: under the island
    { suffix: 'phantos', x: [995, 1015], y: [1005, 1015], dx: 0, dy: -4 },  // Phantos (cemetery): north of the Ghost Mansion gate (m1004_1004_ghost_mansion)
    { x: [1005, 1025], y: [1136, 1160], dx: -1, dy: -147 },  // Frostvale: its train station (m1013_1140) sits where the desert railway turns north (m1013_972, by the Jafa outpost)
  ],
  // Underground layers. Each map is drawn on its layer right under the map it belongs to (m1000_1000_hell2 sits under m1000_1000).
  // Maps named mX_Y_word: underground words (sewer, under, cave, mine, hideout, hell…) go on a layer automatically
  // (sewers on "1 sewers", hell levels on their level). Rooms (insideN, bank, mayor, shop…) get their own small view.
  // Anything else (ghost_mansion, phantos, mount_frostvale…) becomes its own named area in the dropdown.
  // List a map here to choose its layer; a value like '1 sewers' makes a separate entry for places that would overlap.
  underground: {
    // The Mine (Everbrook). 1st floor is the surface map m1002_1000 (Dwarf Salesman, furnace).
    m1002_1000_inside1: 1,          // 2nd floor (iron, silver, giant ore)
    m1001_1000_charcoal: 1,         // Kiln Room, west of the 2nd floor
    m1002_1001_prospecting: 1,      // Prospecting Area, through the hole north of the 2nd floor
    m1001_1000_charcoal_under: 2,   // Gem Mine, ladder under the Mossy Rock in the Kiln Room
    // Hell
    m1000_1000_hell: 1, m1000_1000_hell2: 2, m1000_1000_hell3: 3, m1000_1000_hell4: 4, m1000_1000_hell5: 5,
    // Frostvale caves (the thieves hideout's depth is worked out from its ladders: tunnel 1, hideout 2, below it 3)
    m1013_1142_cave: 1, m1015_1143_cave: 1, m1016_1143_cave: 1,
    // Sewers (manhole in Everbrook Center): same depth as the mine but under the same maps, so they get their own entry
    m1002_1000_sewers: '1 sewers', m1002_1001_sewers: '1 sewers', m1002_999_sewers: '1 sewers',
    m1003_999_sewers: '1 sewers', m1004_999_sewers: '1 sewers', m1001_999_under: '1 sewers',
  },
  // Named maps already known (rooms, underground places, named areas). More are learned automatically as people play.
  namedMaps: [
    'm1001_1000_charcoal', 'm1001_1001_inside1', 'm1001_1001_inside2', 'm1001_1002_inside1', 'm1001_999_inside1',
    'm1002_1000_inside1', 'm1002_1000_sewers', 'm1002_1001_inside1', 'm1002_1001_inside2', 'm1002_1001_prospecting',
    'm1002_1001_sewers', 'm1002_1002_ghost_mansion', 'm1002_1002_inside1', 'm1002_1003_ghost_mansion',
    'm1002_1004_ghost_mansion', 'm1002_999_sewers', 'm1003_1003_ghost_mansion', 'm1003_1009_phantos_mansion',
    'm1003_999_sewers', 'm1004_1003_ghost_mansion', 'm1004_1004_ghost_mansion', 'm1004_1009_phantos',
    'm1004_1009_phantos_mansion', 'm1004_1010_phantos_mansion', 'm1004_1011_phantos_mansion', 'm1004_999_sewers',
    'm1005_1000_bundle_reward', 'm1005_1000_inside', 'm1005_1009_phantos', 'm1009_1002_bank', 'm1009_1002_mayor',
    'm1011_1002_under_light', 'm1011_970_bank', 'm1013_1142_cave', 'm1013_1143_bank', 'm1013_1143_nf',
    'm1013_1144_mount_frostvale', 'm1013_1145_mount_frostvale', 'm1013_1145_mount_frostvale_inside',
    'm1013_1146_mount_frostvale', 'm1013_1147_mount_frostvale', 'm1013_1148_mount_frostvale',
    'm1013_1149_mount_frostvale', 'm1013_1150_mount_frostvale', 'm1013_1151_mount_frostvale_agility',
    'm1013_1152_mount_frostvale_agility', 'm1015_1143_cave', 'm1016_1143_cave'
  ],
  // Named areas to show together as one (their maps line up once moved by "shifts").
  zoneJoin: { phantos: 'ghost_mansion' },
  // Which wiki area each place (its own view in the menu) belongs to, for grouping the view menu. Groups follow
  // flatmmo.wiki's Areas list, in its order. Each rule: [pattern on the map's word(s), area]. First match wins; places
  // no rule matches go by the area name the game gives them (e.g. "Jafa Outpost Tavern" -> Desert), then "Elsewhere".
  // a mob spot shows on the map once players have confirmed it on this many separate visits (glitches happen only once)
  mobMinSeen: 2,
  placeRegionOrder: ['Everbrook', 'Ghost Mansion', 'Mystic Vale', 'Beach', 'Thieves Hideout', 'Hell', 'Omboko', 'Sewer',
    'Pirate Isle', 'Frostvale', 'Desert', 'Volcano', 'Dock Haven', 'Atlas', 'Evil Vale'],
  placeRegions: [
    [/^(ghost_mansion|phantos.*|haunted_woods|haunted_bridge|under_cemetery)$/, 'Ghost Mansion'],   // reached from Everbrook Cemetery
    [/^(f\d+|trapdoor|ledge|great_plains)$/, 'Evil Vale'],   // the Wizard Tower (floors 1-9), its trapdoor and the ledge, east of Mystic Vale
    [/ocean_floor|vortex|atlas/, 'Atlas'],                   // the underwater reef and Atlas town
    [/^(below_\d+.*|volcky|volcano.*)$/, 'Volcano'],
    [/^(well|darkcave|dungeon|jungle.*)$/, 'Omboko'],          // the well leads down to the Omboko dungeon
    [/^(desert.*|agility|c|bundle_reward)$/, 'Desert'],
    [/^(nf|mount_frostvale.*)$/, 'Frostvale'],
    [/^(badges.*|dresser|magic_shop|general_store|under_light|witch.*)$/, 'Mystic Vale'],
    [/^(everbrook_jail|inside_basement|sky|bull|secret_forest|chef.*)$/, 'Everbrook'],   // taverns go by their area name (Everbrook / Jafa Outpost)
    [/thieves|theives/, 'Thieves Hideout'],
  ],
  // outdoor maps that have a word in their name but are just the next bit of the surface (found on their own when
  // players walk into them across a map edge; list them here to be sure, or use "put it on the surface" in edit mode)
  surfaceMaps: ['m1013_970_bundle_reward', 'm1010_970_c'],   // either side of Jafa outpost, open after a quest
  // Labels shown on the underground layers (and in the player list) for these maps.
  placeNames: {
    m1000_1000_hell: 'Hell 1', m1000_1000_hell2: 'Hell 2', m1000_1000_hell3: 'Hell 3', m1000_1000_hell4: 'Hell 4', m1000_1000_hell5: 'Hell 5',
    m1002_1000_inside1: 'Mine · 2nd floor', m1001_1000_charcoal: 'Mine · Kiln Room', m1002_1001_prospecting: 'Mine · Prospecting',
    m1001_1000_charcoal_under: 'Gem Mine',
    m1008_1003_thieves_hideout: 'Thieves Hideout',
    m1013_1142_cave: 'Frostvale cave', m1015_1143_cave: 'Frostvale cave', m1016_1143_cave: 'Frostvale cave',
    m1002_1000_sewers: 'Sewer entrance', m1001_999_under: 'Sewers',
  },
  // Names for regions, keyed by any map in that region. Unnamed regions use the town labels players report.
  regionNames: {
    m1000_1000: 'Mainland',
  },
};
// Add ?demo to the address to see the map with made-up players.
// Add ?follow=NAME to open the map following that player.
