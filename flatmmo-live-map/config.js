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
    { x: [1005, 1025], y: [1136, 1160], dx: -1, dy: -147 },  // Frostvale: its train station (m1013_1140) sits where the desert railway turns north (m1013_972, by the Jafa outpost)
  ],
  // Underground layers. Each map is drawn on its layer right under the map it belongs to (m1000_1000_hell2 sits under m1000_1000).
  // Any map named like mX_Y_something (except house interiors, "_insideN") that isn't listed goes on layer 1 automatically
  // (names with "sewer" go on "1 sewers"). Hell levels (_hellN) get their level. List a map here to choose its layer;
  // a value like '1 sewers' makes a separate dropdown entry for places at the same depth that would overlap.
  underground: {
    // The Mine (Everbrook). 1st floor is the surface map m1002_1000 (Dwarf Salesman, furnace).
    m1002_1000_inside1: 1,          // 2nd floor (iron, silver, giant ore)
    m1001_1000_charcoal: 1,         // Kiln Room, west of the 2nd floor
    m1002_1001_prospecting: 1,      // Prospecting Area, through the hole north of the 2nd floor
    m1001_1000_charcoal_under: 2,   // Gem Mine, ladder under the Mossy Rock in the Kiln Room
    // Hell
    m1000_1000_hell: 1, m1000_1000_hell2: 2, m1000_1000_hell3: 3, m1000_1000_hell4: 4, m1000_1000_hell5: 5,
    // Thieves hideout and Frostvale caves
    m1008_1003_thieves_hideout: 1,
    m1013_1142_cave: 1, m1015_1143_cave: 1, m1016_1143_cave: 1,
    // Sewers (manhole in Everbrook Center): same depth as the mine but under the same maps, so they get their own entry
    m1002_1000_sewers: '1 sewers', m1002_1001_sewers: '1 sewers', m1002_999_sewers: '1 sewers',
    m1003_999_sewers: '1 sewers', m1004_999_sewers: '1 sewers', m1001_999_under: '1 sewers',
  },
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
