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
    maps: [
      'm1000_1000', 'm1000_1100', 'm1000_1101', 'm1000_1102', 'm1000_1103', 'm1000_1104', 'm1000_1105', 'm1000_1106',
      'm1000_1107', 'm1000_1108', 'm1000_1109', 'm1000_1110', 'm1000_1113', 'm1001_1000', 'm1001_1001', 'm1001_1002',
      'm1001_1102', 'm1001_1103', 'm1001_1110', 'm1001_1111', 'm1001_1112', 'm1001_1113', 'm1002_1000', 'm1002_1001',
      'm1002_1002', 'm1002_1110', 'm1002_1111', 'm1002_1114', 'm1003_1001', 'm1003_1002', 'm1003_1110', 'm1003_1115',
      'm1004_1001', 'm1005_1000', 'm1005_1001', 'm1006_1000', 'm1006_1001', 'm1007_1000', 'm1007_1001', 'm1007_1002',
      'm1007_1003', 'm1008_1000', 'm1008_1001', 'm1008_1002', 'm1009_1000', 'm1009_1001', 'm1009_1002', 'm1010_1002',
      'm1011_1002', 'm1012_1002', 'm1012_1143', 'm1013_1001', 'm1013_1002', 'm1013_1140', 'm1013_1141', 'm1013_1142',
      'm1013_1143', 'm1014_1002', 'm1014_1143', 'm1015_1002', 'm1015_1003', 'm1015_1143', 'm1016_1143'
    ],
  },
  // Names for regions, keyed by any map in that region. Unnamed regions use the town labels players report.
  regionNames: {
    m1000_1000: 'Mainland',
    m1000_1100: 'Jungle & volcano',
    m1013_1141: 'Frostvale',
  },
};
// Add ?demo to the address to see the map with made-up players.
// Add ?follow=NAME to open the map following that player.
