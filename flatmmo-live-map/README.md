# FlatMMO Live Map

A live map of where you are in FlatMMO. A Tampermonkey script reads your position from the game. It sends the position to a Firebase Realtime Database about 5 times a second while you move. A static page on GitHub Pages listens to that database and moves your marker smoothly over the game's own map images.

Expected delay is about 0.2–0.5 s.

```
FlatMMO tab ──(userscript, ~5/s)──▶ Firebase Realtime DB ──(push)──▶ GitHub Pages map
```

## Files

| File | What it is |
|---|---|
| `userscript/flatmmo-live-tracker.user.js` | Install in Tampermonkey |
| `index.html`, `app.js`, `config.js` | The website (GitHub Pages) |
| `database.rules.json` | Paste into Firebase → Realtime Database → Rules |

## Setup (about 10 minutes)

### 1. Firebase

1. Go to <https://console.firebase.google.com>, then **Add project**. Analytics is not needed.
2. **Build → Realtime Database → Create database**. Pick location **europe-west1 (Belgium)**, which has the lowest delay from the UK. Start in **locked mode**.
3. **Build → Authentication → Get started → Email/Password**, then enable it.
4. In **Authentication → Users → Add user**, make an email and password just for this. Don't reuse a real password. It will be stored in the userscript.
5. Copy that user's **User UID**.
6. Open **Realtime Database → Rules** and paste `database.rules.json`. Replace `PASTE_YOUR_UID_HERE` with the UID, then **Publish**. Now anyone can *view* the map, but only your account can *write* positions.
7. Go to **Project settings (gear) → Your apps → Web (`</>`)** and register an app. Copy `apiKey`, `authDomain`, `databaseURL` and `projectId`. The `databaseURL` is also shown at the top of the Realtime Database page.

### 2. Website on GitHub Pages

1. Put the values from step 1.7 into `config.js`. These values are safe to make public.
2. Create a GitHub repo and upload `index.html`, `app.js`, `config.js` (and this README if you like).
3. In the repo, go to **Settings → Pages → Deploy from branch → `main` / root**.
4. Your map is at `https://<your-username>.github.io/<repo>/`.

Tip: before Firebase is set up, open the page with `?demo` on the end, or open it with `config.js` still unfilled. It shows a simulated player walking around, so you can check that the site works.

### 3. Userscript

1. In Tampermonkey, go to **Create a new script**, paste `flatmmo-live-tracker.user.js`, and save.
2. Fill in `CONFIG` at the top: `apiKey`, `databaseURL`, and the email/password from step 1.4.
3. Open FlatMMO and log in. A small badge in the bottom-left corner shows the status:
   - 🟢 **Live** means positions are being sent
   - 🟡 **Waiting** means you're not logged in yet
   - 🔴 **Error** means something is wrong. Hover or check the console; it is usually a wrong UID in the rules or a typo in the config
   - Click the badge to **pause or resume** sharing.

## How it reads your position

Values come from the game's own client code (`flatmmo.com/js/websocket.js`, `canvas.js`):

- `Globals.local_username` is your name
- `players[name].client_x / client_y` is your on-screen position in pixels. The script divides it by `TILE_SIZE` (64) to get tiles, so it follows the walking animation
- `players[name].x / y` is your server tile, shown as the coordinates
- `current_map` is the map name, for example `m0000_0000`. The map image comes from `flatmmo.com/images/maps/<map>.png`

If a game update renames any of these, type `FMLive.state()` in the game's browser console to see what the script reads.

## Tuning

- `sendEveryMs` in the userscript (default 200) controls the fastest send rate. Lower means slightly less delay and more writes. 200 is a good balance.
- `OFFLINE_AFTER_SECONDS` in `config.js` (default 30) is how long until you are shown as offline.
- The free Firebase plan allows about 100 viewers at the same time, which is plenty for this.
