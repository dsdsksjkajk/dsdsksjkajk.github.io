// Firebase web config — Firebase console → Project settings → Your apps → Web app.
// These values are safe to publish; the database rules decide who can write.
export const FIREBASE_CONFIG = {
    apiKey: 'PASTE_API_KEY',
    authDomain: 'PASTE-PROJECT.firebaseapp.com',
    databaseURL: 'https://PASTE-PROJECT-default-rtdb.europe-west1.firebasedatabase.app',
    projectId: 'PASTE-PROJECT',
};

// Where map backgrounds come from (the game's own map images) and their scale.
export const MAP_IMAGE_BASE = 'https://flatmmo.com/images/maps/';
export const IMAGE_PX_PER_TILE = 64;

// After this many seconds without an update, a player is shown as offline.
export const OFFLINE_AFTER_SECONDS = 30;
