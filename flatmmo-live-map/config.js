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

  // The overworld: maps named mXXXX_YYYY sit on a grid, each 24 x 14 tiles. x grows east, y grows NORTH (yUp).
  // New grid maps the game adds will still be placed correctly; this list just preloads the known ones.
  world: {
    origin: [1000, 1000],
    yUp: true,
    mapW: 24, mapH: 14,
    maps: ['m1000_1000', 'm1001_1000', 'm1001_1001', 'm1001_1002', 'm1002_1000', 'm1002_1001', 'm1002_1002', 'm1003_1001',
           'm1003_1002', 'm1004_1001', 'm1005_1000', 'm1005_1001', 'm1006_1000', 'm1006_1001', 'm1007_1000', 'm1007_1001',
           'm1007_1002', 'm1007_1003', 'm1008_1000', 'm1008_1001', 'm1008_1002', 'm1009_1000', 'm1009_1001', 'm1009_1002',
           'm1010_1002', 'm1011_1002', 'm1012_1002', 'm1013_1001', 'm1013_1002', 'm1014_1002', 'm1015_1002', 'm1015_1003'],
  },
};
// Add ?demo to the address to see the map with made-up players.
// Add ?follow=NAME to open the map following that player.
