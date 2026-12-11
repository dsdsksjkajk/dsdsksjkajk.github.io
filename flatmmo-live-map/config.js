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
  offlineAfterSeconds: 30,                            // no update for this long = shown as offline
  hideAfterMinutes: 60,                               // players last seen longer ago than this aren't listed
};
// Add ?demo to the address to see the map with a made-up walking player instead.
