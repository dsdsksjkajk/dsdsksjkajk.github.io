# FlatMMO live map: setup

A public live map of where players are in FlatMMO. It doesn't use accounts. Anyone who installs the userscript appears on the map, and anyone with the link can watch.

```
FlatMMO tab ──(userscript, up to 5/s)──▶ Firebase Realtime Database ──(push)──▶ this page
```

Expected delay is about 0.2–0.5 s.

## 1. Firebase (once, about 5 minutes)

1. Go to <https://console.firebase.google.com> and choose **Add project**. Analytics is not needed.
2. **Build → Realtime Database → Create database**. Pick **europe-west1 (Belgium)** and start in **locked mode**.
3. **Realtime Database → Rules**: paste all of `database.rules.json`, then **Publish**.
4. **Build → Authentication → Get started → Sign-in method → Anonymous**, then **Enable**.
   Players never see this. Each browser gets an invisible random ID, so nobody can move someone else's dot.
5. **Project settings (gear) → Your apps → Web (`</>`)**: register an app, then copy `apiKey`, `authDomain`, `databaseURL` and `projectId`.

## 2. Fill in the config (twice)

- `config.js`: all four values.
- `flatmmo-live-map.user.js`: `API_KEY` and `DB_URL` at the top. These are the same `apiKey` and `databaseURL`.

All of these are meant to be public. The rules decide who can write what.

## 3. Upload

Upload the `flatmmo-live-map/` folder to the repo. The hub's `index.html` links to it.

## 4. Play

Open <https://dsdsksjkajk.github.io/flatmmo-live-map/flatmmo-live-map.user.js> and Tampermonkey will offer to install it. Then open FlatMMO.

The **Live map** pill sits in the bottom-left corner, next to the Art button:
- 🟢 **Live**: your dot is on the map.
- Click the pill to **Hide me / Show me** or open the map.

## Features

- **World view**: the outdoor maps (`mXXXX_YYYY`) are stitched together. A higher map y number is further north. Use **map** to zoom to the selected player's map, **world** to see their whole region, and drag or pinch to move around.
- **Surface and layers**: the surface is one connected world, from the volcano in the north, through the jungle and the mainland, then the docks, the island and the desert in the south, with Frostvale joined on where the desert railway turns north by the Jafa outpost (the train ride in the game). The view menu (the button in the bottom bar) switches between **Surface**, the underground layers (small numbered buttons) and named places. Places are folded into groups by the surface area they're entered from (Everbrook, Frostvale, Desert…); the group you're looking at opens by itself, open groups are remembered, the filter box searches every place (Enter jumps to the first match), and "Players now" at the top lists wherever people are. Underground maps are drawn right under the surface map they belong to: the Mine (2nd floor, Kiln Room and Prospecting Area on Layer 1, Gem Mine on Layer 2), hell (layers 1–5), the thieves hideout, the Frostvale caves, and the sewers (their own "Layer 1 · Sewers" entry, because they sit under the same maps as the mine), with the surface shown faintly for orientation. Any unlisted underground map shows up on Layer 1 automatically the first time a player goes there. Maps that aren't listed in `config.js` are learned for good: the first time anyone with the script enters a map, it's saved with its area name in `world/maps/`, and the website loads every learned map on start, even with nobody online. In `config.js`, `shifts` joins blocks that are numbered far away, `underground` lists layers (hell levels and names like hideout, sewers, cave and mine are picked up on their own), and `regionNames` names areas.
- **Sprites**: zoom in and the map looks like the game. Trees, rocks, ladders and other map objects are drawn, plus NPCs and monsters where they stand, and players as their actual character with their gear (from `looks/`). Everything comes from the game's own images. Objects are saved per map (`world/props/`) the first time someone with the script visits, so the map fills in as people play. The script waits for a map change to settle first (door transitions swap the map name and the objects at slightly different moments). The older `world/objects/` had indoor objects mixed into outdoor maps; the scripts now delete it automatically. NPCs and nearby players are sent about once a second for each map where someone with the script is (`world/live/`).
- **Nearby players**: people without the script are shown while they're on the same map as someone who has it, just like in-game. They get no trail, heatmap or list entry, and disappear about 15 s after nobody with the script is there.
- **Search**: the box above the player list filters as you type, matching names, places, maps and activities (try "frostvale" or "fishing"). Enter follows the top match, Esc clears it, and / jumps to the box from anywhere.
- **Crowded spots**: when name tags would overlap, they fold into one tag like **name +5**. The selected player always keeps their own tag. Click the tag to see everyone standing there, and click a name to follow them. Clicking any single name tag also follows that player. Tags that don't overlap look and work exactly as before.
- **Named areas**: maps called `mX_Y_word` are sorted into three kinds. Underground places (hell, sewers, caves, the mine, hideouts, "under…") go on the layers. Single rooms (houses, banks, the mayor, shops) get their own small view. Named areas (Ghost Mansion with its cemetery, Mount Frostvale Path, Phantos Mansion…) each get their own entry in the view menu, laid out by their map numbers. A learned map only appears once its picture loads, so glitched names are ignored. In `config.js`, a `shifts` rule with `suffix` moves just one named area, `zoneJoin` shows two named areas as one, and `namedMaps` lists the ones already known.

- **Depth from ladders**: when players climb a ladder between two maps at the same spot, one is right under the other, so depths are counted down from the surface: walking through a tunnel or door keeps the same depth, each ladder goes one layer deeper. So the Pirate Isle tunnel (`under1`) is Layer 1, the thieves hideout under it Layer 2 and the room under the hideout Layer 3, instead of all piling onto Layer 1. Depths set in `config.js` `underground` (and hell levels) always win; anything not reached from the surface yet keeps its guess by name ("name_2" goes under "name").
- **Named places use their own numbers**: a place (its own view, like the Desert Temple) only needs its maps right relative to each other, so it's laid out from the maps' own grid numbers plus shifts written for that name (like Phantos) and hand moves. Surface shifts (desert, island, docks…) no longer apply to places, since they pulled neighbours apart where a place crossed a block boundary. And when players walk straight across a map edge from one place into another (m1009_976_desert_temple → m1009_977_desert_temple_2), they're joined into one place whatever the names are.
- **Floors and blocks**: numbered names (`desert_temple_2`, `_3`…) are other floors of a place, so they're their own places ("Desert Temple 2"); two differently named places are only joined when players actually walked between them. Every underground area moves as one block (its maps share the shift most of them have), so an area crossing a surface block boundary isn't torn apart. When two places would get the same name, the name from the maps' own names is used instead ("Desert Temple Prison"). Where the game's own layout is just odd, fix it by hand in edit mode: move maps (tick "whole block" to move a whole area), or "make it its own place".
- **No two areas on one spot**: after the layers are worked out, every layer is checked for two different areas covering the same spot (more than a quarter of the smaller map). That can't be real, so the weaker one is taken off the layer and becomes its own place in the view menu. Strongest claim first: set in `config.js`, then reached from the surface by ladders and tunnels, then bigger areas; a room only reached by a ladder inside a building (like the badge shop's basement in Mystic Vale) is weakest. In edit mode any underground map has **make it its own place** (and **automatic** to undo), saved in `layout/surface/<map>` = false.
- **Quest versions of surface maps**: some outdoor maps have a word in their name even though they're the next bit of the surface, like `m1013_970_bundle_reward` and `m1010_970_c` either side of Jafa outpost (opened by a quest; the plain `m1013_970`/`m1010_970` are the locked versions). When a player walks into one across a map edge, it's drawn on the surface in that spot, over the plain map, and players in it show there. `surfaceMaps` in `config.js` lists known ones, and in edit mode a named map has **put it on the surface / make it its own place** (saved in `layout/surface/`, needs the latest rules) plus **automatic** to undo your choice.
- **Inside buildings**: players indoors get their own view, and show as a hollow marker on the overworld.
- **Area names** come from the game's town label. **Activity** (walking, fishing, fighting…), HP and total level appear in the list.
- **Planned route**: a dashed line to where someone is walking, ending in ✕.
- **Trails**: the last ~400 steps of everyone you've watched since opening the page. The followed player's trail is bright orange and everyone else's is faint blue. The **trails** button cycles between **all**, **one** (only the followed player) and **off**, and the page remembers your choice.
- **heat** shows the tiles people have walked on today (UTC). The userscript saves this at most every 30 s.
- **Follow links**: `…/flatmmo-live-map/?follow=NAME`. Clicking a player updates the address bar, and **copy link** copies it.
- **Hub**: the live map's tag shows how many people are online.
- **Transfer code**: in the game panel, **Copy transfer code** in the old browser, then **Use a code** in the new one. Your name moves over straight away.

## What the rules allow

- Anyone can read the map.
- A browser "claims" a player name the first time it sends it. Other browsers can't overwrite that name until it has had no updates for an hour, unless they use your transfer code.
- Heatmap entries (`heat/DAY/MAP/NAME`) and character looks (`looks/NAME`) can only be written by whoever owns that player name.
- `world/` (map objects, NPCs, nearby players) can be written by any browser running the script, with size limits and server timestamps.
- Timestamps come from the server, only known fields are accepted, and coordinates must be sensible numbers.

## Script versions and forcing updates

The hosted `flatmmo-live-map.user.js` is the single source of truth. Its `@version` is the latest version, and `MIN_VERSION` (near the top) is the oldest version allowed to share.
- When you publish a new version, bump `@version` and `VERSION` together. Players' scripts check GitHub every 30 minutes and show **Update available** in their panel.
- If an old version causes problems, raise `MIN_VERSION`. Older scripts stop sharing, their pill turns red ("Update needed: click here"), and the website keeps their data off the map, listing them as "update script".
- Players on scripts from before version checks (4.3.0 and older) get an "old script" tag in the list.

## Install as an app

The map can be added to a phone's home screen or a computer as an app. It opens full-screen with its own icon.
- **Android / Chrome / Edge:** an **install app** button appears in the panel when the browser allows it. You can also use the browser menu → Install app / Add to Home screen.
- **iPhone / iPad (Safari):** Share → **Add to Home Screen**.

Files: `manifest.webmanifest` (name, colours, icons), `icons/` and `sw.js`, the offline helper. When you're online, the site is always fetched fresh (uploads show up straight away). A copy is kept for when you're offline, and up to 250 map pictures are kept so they load instantly. Firebase data never goes through it.

Alerts still only work while the app is open. Notifications when it's fully closed would need a server (Firebase's paid plan).

## Admin tools

The admin page is at **`/flatmmo-live-map/admin.html`** (not linked from the map). It signs your browser in and shows its **admin ID**. To make that browser an admin, do this once in the Firebase console → Realtime Database → Data: add `admins` → `<that ID>` = `true`. The rules don't let anyone write to `admins`, so nobody can make themselves admin from a browser.

As an admin you can:
- **hide a name:** it disappears from the map (also as a nearby player), and nobody can share under it. Their script says "This name has been hidden from the live map by its owner."
- **block a browser:** that browser can't write anything any more (no position, objects, doors, sightings…). Its script says it's blocked.
- **delete** a player entry, a door, a learned map or a map's saved objects, and clear all sightings, respawn timers or live scenes.

Unhide and unblock are in the same lists. The ID belongs to one browser: if you clear its site data you get a new ID, and you need to add that one too.

## Editing the map by hand (admins)

Once the admin page has confirmed a browser as admin, the live map shows an **edit** button in that browser (the map page signs in with the same login). In edit mode, click a map to select it (orange outline). Then:
- **rename:** the name shows everywhere on the map (`layout/names`).
- **move ← ↑ ↓ →** (or arrow keys): moves it one map step (`layout/moves`). Tick **whole block** (or hold Shift) to move every map connected to it, for example a whole island. Hand-moved maps are never "corrected" by players' walks.
- **hide map:** for glitch or junk maps (`layout/hidden`). Hidden maps are listed at the bottom of the panel, with × to show them again.
- **reset:** removes your move and name for that map.
- in edit mode every door is **outlined** with where it leads. Click one for:
  - **set where it leads:** the door keeps its area, and you click where it comes out.
  - **redraw door area:** click two opposite corners (or the same tile twice), so a door can cover a whole doorway, e.g. 2×1.
  - **delete door:** removes both player-learned and hand-made doors.
  Unmapped ladders, holes and cave entrances get **link this entrance**, which uses the whole object as the door.
- **add door from here** also takes two corner clicks, then the other side.

Hand-made doors are stored as `fx|fy|tx|ty|w|h` and override a player-learned door between the same two maps.

Everything saves straight away and everyone sees it. Only admins can write to `layout` (the rules), and Esc cancels adding a door.

## Wiki links

Click a monster, NPC or resource (rock, tree, fishing spot…) on the map for a small card with **wiki ↗** and **route here**. Place search results have a **wiki** button, and the sightings list a **wiki ↗** link. Links use flatmmo.wiki's search (`index.php?title=Special:Search&go=Go&search=…`), which opens the page directly when the name matches one, and shows search results otherwise. Press Esc or click elsewhere to close the card.

## Respawn timers

Script 4.11.0 watches the resources on your map. When a rock, tree, plant or stall turns into its used-up version (`empty_rock`, `oak_tree_stump`, `sunflower_depleted`…), the spot goes to `world/respawn/<map>/<x_y>` with the time. When it comes back, the spot is cleared, and your browser learns how long that resource took. Its typical time per resource goes to `world/respawnTimes`.

On the website (zoomed in), used-up spots get a small badge:
- **"~20s" with a filling ring:** a time is known (the middle of everyone's learned times), counting down.
- **"soon":** past the usual time.
- **just a time ("12s"):** no one has watched that resource come back yet, so it shows how long it's been down.

Place search shows it too, for example "iron rock · Everbrook · 1 down, back in 20s". Only changes someone actually watched count. Saved map objects now keep the original resource name even if it was used up when saved. Old entries (2 hours or more) are cleaned up automatically.

## In-game mini-map

Script 4.10.0 adds a small map inside FlatMMO. Turn it on with the **Mini-map** button in the script's panel, or with **Alt+M**. It shows:
- your map and the maps around it, centred on you
- players near you (blue), monsters (red if aggressive), shiny NPCs (gold)
- doors players have mapped, labelled with where they go
- shiny and boss sightings from the last 10 minutes (stars), with the latest one written underneath

Drag it by its top bar, press ⤢ to change its size, ↗ (or click the map) to open the website following you, and × to hide it. It remembers whether it's on, its size and where you put it. It doesn't keep a connection open: doors are fetched once per map and sightings once a minute.

## Route finder

Search for a place and press **route** on a result for directions there. The route starts from the player you're following, or from the middle of the screen if you're not following anyone. It's drawn on the map as a dashed line, with steps like "Walk east through 2 maps to East Fields", then "Take the way at (12, 6) into Shop", then "Arrive at …".

How maps connect:
- **walking:** maps side by side in the same view. It uses a crossing spot players actually walked, when one is known.
- **doors:** ones players have taught the map (see Doors and joins).
- **rough links:** for entrances nobody has mapped yet (a room to its map, a lower layer to the one above, a named area to the nearest map). These show as "Find the way into/down to … (entrance not mapped yet)", and get replaced by real doors as players use them.

Lines are straight between crossing points, so they're directions, not an exact path around walls and water. If you're following someone, the route updates as they move and says when they've arrived.

## Sightings (shiny NPCs and bosses)

Script 4.9.0 reports any **shiny NPC** or **boss** on your screen to `world/sightings`: what it is, where, its HP, and who saw it. Each NPC is reported at most once a minute. Bosses are recognised by name, from the wiki's Boss Monsters list (Deranged Mage, Ghostly Deranged Mage, Silkfang, Giant Flufflare, Noctyrix, Mad Priest, Warroot, Not So Retired Pirate, Zebeth, Volcky, Evil Tree, Bull). If new bosses are added, update `BOSSES` in the script.

On the website, the **sightings** button lists the last 2 hours (click one to jump there), and fresh ones (last 10 minutes) get a pulsing star on the map. The alerts panel has "shiny NPC spotted anywhere" and "boss spotted anywhere". Sightings older than a day are cleaned up automatically. Reports are rate-limited (every 3 s) and format-checked like everything else.

## Connection saver

Firebase's free plan allows **100 open connections at once**, and it can't be raised. Each open map tab is one connection. The game script isn't, because it only sends short one-off requests. So a map tab only stays connected while someone is using it:
- **in the background for 30 seconds:** it disconnects and checks every 20 seconds instead (alerts keep working). It reconnects as soon as you switch back.
- **open but untouched for an hour:** it pauses with "Paused to save space for others. Tap anywhere to carry on."
- **can't connect at all** (all 100 taken): it shows "The map is very busy right now…", updates every few seconds without a live connection, and tries for a live spot again every 2 minutes.

## Alerts

Press **alerts** (bottom bar) to set them up:
- **Friends:** press ☆ next to a player in the list (or type a name). You get an alert when they come online, and optionally when they go offline.
- **Places:** type a place (Everbrook, Hell 2, Ghost Mansion… suggestions come from known places). You get an alert when anyone arrives there, including someone who comes online there.

Alerts appear at the top right (click one to follow that player), with a short sound if it's turned on. While the tab is in the background, the tab title shows a count, and desktop notifications can be turned on (the browser asks for permission). Nothing is announced for the first few seconds after the page opens, so you're not flooded with everyone already online.

Alerts run in the page, so they only work while the map is open somewhere. The list is saved in that browser (localStorage `dsLiveMap_alerts`). Nothing is stored in Firebase.

## Hover cards

Point at a character or a door on the map (on phones: tap it) to see a small card:
- **players with the script:** what they're doing, where (tile), total level, an HP bar, online or offline and when last seen. Click to follow them.
- **nearby players without the script:** name and where they are.
- **NPCs:** their shown name, an HP bar, and whether they're **aggressive**, **in combat** or **shiny**. Script 4.8.0 sends these; older scripts only give the name.
- **doors:** where they lead.

## Note for anyone editing the script

FlatMMO defines its own global `class Map` (for game maps), which hides JavaScript's built-in `Map` inside the game page. The script starts with `const Map = …` to get the browser's real one back. Without that, every `new Map()` makes a game map, and features fail silently: from 4.11.0 to 4.16.1 that stopped buildings and objects saving, along with respawn timers, background-tab positions and the mini-map's doors. Don't remove that line. Test pages should include a dummy `class Map {}` so this kind of clash gets caught.

## Positions in background tabs

FlatMMO only moves characters on screen while it's drawing (2 px a frame walking, 4 px running), and browsers stop drawing in background tabs. Since 4.14.0, when the game tab is hidden, the script works out where you and nearby players are from the server's tile and the walking path, at the game's own walking and running speeds, so the map keeps moving smoothly. Very long stays in a background tab can still slow updates down (browsers throttle timers there).

## Animated characters

Players and NPCs move on the map like in the game: walking (4 frames), attacking, skilling, and NPCs standing and walking. The script sends each character's current animation with its frame count and speed (looks: `walk.4.5:body_…`; NPCs in live scenes: `…|stand|2|50`). The website plays it at the game's own pace: the next frame once "speed" screen refreshes have passed, and never faster than the game's 100 ms tick. Characters start at different points so crowds don't move in lockstep. Offline players stand still.

Older scripts (4.6.0 and before) still show: their characters play the game's default standing animation.

## Heatmap (where players gather)

The **heat** button shows where players spend the most time today: **everyone** the scripts can see, not only script users. Once a minute, script 4.13.0 counts the players on its map in 2×2-tile patches and adds them to `crowd/<day>/<map>` using Firebase's built-in counter (`{".sv": {"increment": n}}`). The rules take only one count per map per minute (from whichever script gets there first), so a map with several script users isn't counted twice. Brighter red means busier, scaled to the busiest patch today, with square-root scaling so quieter spots still show. Days older than 3 days are cleaned up automatically. The old "where I walked" heat (`heat/`) is no longer written or shown.

## Clickable doors and ladders

Doors aren't drawn as icons: their spot on the map is clickable. Point at one (the cursor becomes a hand and the spot gets an outline), then click for a small card with a **Go inside / Go down / Go up / Go through** button and **route here**. **← back to …** at the top returns you. The door's spot is where the game puts you when you come back **out** (the same for everyone), or the spot the walk was heading for if nobody has come back out yet. Ladders, holes and stairs in the saved objects that nobody has mapped yet are clickable too, with a guess ("probably Mine?") or "not explored yet". A tip explains this the first time doors are on screen.

Before script 4.14.0, door spots were recorded wrong (where the walk started, not the door). 4.14.0 records where the walk was heading, and starts a fresh door list in each browser. After updating, press **clear all doors** in the admin page once to remove the old ones.

## Searching for places

The search box finds places as well as players: type **bank**, **anvil**, **iron**, **fishing**, **mining**, **woodcutting**, **Everbrook**, **hell**… Results come from:
- **map objects** players' scripts saved (`world/props`). Depleted or opened versions count as the same thing, and all bankers and bank chests count as "bank". Each kind also has extra words (an iron rock is also *mining*/*ore*, a shrimp spot is also *fishing*).
- **NPCs** seen while the page is open,
- **areas**: town and area names, hell levels and other layers, and named zones.

All saved objects are downloaded the first time someone types in the search box (they're small), and again at most every 5 minutes. Click a result (or press Enter) to jump there. The matching objects pulse for a few seconds. Places only appear once someone with the script has been there.

## Doors and joins (learned from players)

The script's panel shows what you've added this session ("Mapped this session: 3 new places, 2 doors"), so people helping to map can see it's working. New rooms, basements and areas appear in their own view in the view menu (and in search) rather than on the main map.


The script watches for map changes and learns **doors** (this tile on map A leads to that tile on map B) and **joins** (walking off one map's edge onto another).

Teleports must not count: teleport scrolls and books, worship teleports, /stuck and deaths. So a map change is only noted if:
- you were walking in the second before it (teleports are cast standing still),
- you weren't fighting or dead in the last 5 seconds,
- your position didn't jump on the old map just before.

Since 4.15.0 your browser shares a door after the **first** use (`world/links/<from>/<to>/<your id>`), and again after 2, 4, 8… uses.

The website shows a door as soon as it's shared. Until a second use or a second player confirms it, its card says "seen once". Joining or moving whole maps still needs two players. FlatMMO maps mostly connect through exit tiles (the arrows on the ground) rather than the map edges, so those exits show as doors too. Doors appear as small amber doorway icons when zoomed in, with "→ where it goes" when zoomed further. Click one to jump to the other side. Someone inside a building is now drawn on its door instead of in the middle of the map.

**Fixing misplaced maps.** Maps that are already on the map can be in the wrong spot too (odd map numbers, a wrong guess in `shifts`). Every chain of walked edge crossings (each confirmed by two players) shows how its maps really sit next to each other. If most maps in the chain agree with their current spots but a few don't, those few are moved to where the walks say, and their rooms, caves and named areas move with them. It needs a clear majority, and won't move a map onto one that's already there. You can see what was moved in the browser console ("maps moved to where players walked"). To undo a wrong move, delete the bad crossing in the admin page's Doors list. Crossings between maps of the same named area (two cave or mine pieces, for example) count too.

Joins move whole blocks of maps, so they always need **two players**, and are skipped if they would put maps on top of maps already placed. Blocks already joined in config.js `shifts` are left alone; joins only help with new areas nobody has placed yet.

## Abuse protection

Anyone can get an anonymous login with the public API key, so the rules guard the shared data:
- **Rate limits.** Every shared write must include that browser's "last write" time (`throttle/<uid>/…`), and the rules refuse writes that come too soon: live scenes every 0.6 s, learned maps every 0.8 s, map objects every 3 s, door reports every 5 s, and one new player name per 10 minutes.
- **Strict formats (no apostrophes: Firebase's rule checker can't handle them inside patterns).** Map objects and live scenes must look exactly like what the game produces, so no HTML or junk text. A player's name must match their entry.
- **No vandal deletes.** Map objects and learned maps can't be deleted. Live scenes only once they're 2 minutes stale, and players only by themselves or after 14 days idle.
- **Website caps.** At most 120 NPCs and 80 nearby players per scene, and 300 rows in the list (search still finds everyone).

**Recommended:** in Firebase, go to **Authentication → Settings → Sign-up quota** and lower how many new accounts one IP address can create per hour (for example 10). That stops someone creating lots of anonymous logins to get around the per-login limits.

## Automatic clean-up

The free plan can't run server jobs, so the scripts tidy up. Each browser does it at most every 6 hours, a few random minutes after the game loads:
- live scenes (NPCs / nearby players) for maps nobody has updated for 2 minutes,
- players not seen for 14 days (this also frees their name),
- the old `world/objects` (replaced by `world/props`),
- its own heatmap tiles older than 3 days.

## Keeping downloads small

Each viewer only downloads NPCs, nearby players and map objects for the maps on their screen, and only when zoomed in far enough to see sprites. Maps that scroll off are dropped after a few seconds. The player list, dots, character looks and the list of learned maps are small and always loaded.

## Free plan limits (Spark)

- **100 connections at once.** Every open map tab and every game tab sharing a dot counts as one. Beyond that, new connections are refused until someone leaves.
- **About 10 GB downloaded a month.** Each update is a few hundred bytes per viewer, which is roughly 20–40 million updates a month.
- You can't be charged on the free plan. If you hit a limit, it stops working until the next month.

## Troubleshooting

- The pill says "That name is being used by another browser": use a transfer code from the old browser, or wait an hour.
- If the dot stops updating after a game update, type `dsLiveMap.state()` in the game's console to see what the script reads.
- Add `?demo` to the map URL to see it with made-up players.

## Mobs and NPCs

Every script remembers which mobs and NPCs live on each map it visits: name, shown name, max hp, whether it's aggressive, and up to 10 spots where it stands (a tile or more apart), merged with what was already saved, at most every 30 seconds per map (`world/mobs/<map>`, rate limit `throttle/<uid>/mobs` ≥ 5 s, strict format check in the rules). On the website they're drawn faded where nobody with the script is right now (live ones take over when someone is there), with a hover card ("usually found here"); the **mobs** button turns them off. The search finds them by name, shown name, or words like **mob**, **monster**, **aggressive**, **npc**: results show the mob's picture, where it is, hp and how many spots, and picking one jumps there and makes the spots pulse. Since script 4.20.0 spots are clusters: sightings of one kind within 4 tiles count as one spot, placed at their average, so wandering doesn't leave a trail; a kind keeps at most as many spots as the most of it ever seen at once (the most-seen spots win, so a one-off glitch from lag drops out). After 30 s on a map, saved spots of a kind that's seen elsewhere on the map but never near that spot are removed, and a kind not seen at all in 45 s is removed (it's added back whenever someone sees it). Spawn points are fixed and each belongs to one mob (4.20.2): every mob a script sees gets its own spot and keeps it while it wanders, two mobs seen at once never share one however close their spawns are, and when a mob spawns while someone watches its spot is pinned to that exact tile (pinned spots win over guessed ones). Players' pets (anything named `…_pet`) follow their owner around, so they're never remembered or searched (script 4.17.1 skips them, and the site ignores any saved by older scripts); they still show live next to their owner. The admin page has **clear all mobs**. Needs script 4.17.0 and the new rules.

## Editing mobs and objects (admin edit mode)

- **Mobs**: click a faded mob to select it. Nudge it with the arrows (or the arrow keys), **move this spot…** then click where it should stand, **delete this spot** (or the Delete key), **delete it from this map**, or **reset** to go back to what players recorded. Saved in `layout/mobs/<map>/<name>` ("x" = removed there, otherwise its spots), which always wins over what scripts save, so deleted mobs don't come back.
- **Objects** (buildings, trees, and junk like a boss's fire attack that got recorded): select the map, press **pick an object…**, click it (the smallest object under the mouse is picked), then **hide this one**, **hide all N on this map**, or **hide everywhere**; **show again** undoes it. Saved in `layout/objects/<map or all>/<picture>`, also winning over what scripts save.
- Both need the latest rules.

## Sightings: world events (script 4.18.0)

Sightings are world events everyone can go to: **meteors** (and gem meteors), the **alien** that can break out of one, **evil trees** (each one separately), the **bondfire** and the **super storm** (script 4.19.0: the "Climb to Storm Event" way up in Everbrook, found by the object's text, and the Giant Cloud in the event sky maps; when someone finds the way up gone, the whole storm is marked over, the Giant Cloud too). Bosses and shinies are left out on purpose (a boss is different for everyone, and a shiny belongs to whoever found it). Scripts check both mobs and map objects, so events are matched by name whichever they are. Each one is reported at most once a minute; when one disappears while a player is on its map (the meteor moves on, the alien leaves) it's marked **gone**. Only one meteor falls at a time, so seeing a meteor marks every other saved meteor gone (script 4.18.2), and the website only ever counts the newest meteor. Script 4.18.1+ also checks when someone arrives on a map: any event saved for it that they don't see within 12 seconds is marked gone too (aliens and evil trees count as still there within 4 tiles of the saved spot, since they move). On the website each event counts as current about as long as it really lasts (meteor 65 min, alien 6, evil tree 20, bondfire 30) unless it was seen leaving, and the Alerts panel has a box per event. The rules require `kind` (meteor / alien / evil_tree / bondfire / storm), so older scripts' boss and shiny reports are refused, and the site ignores any already saved.

## View menu groups

Places in the view menu are grouped by the wiki's areas, in the wiki's order (Everbrook, Ghost Mansion, Mystic Vale, Beach, Thieves Hideout, Hell, Omboko, Sewer, Pirate Isle, Frostvale, Desert, Volcano, Dock Haven, Atlas, Evil Vale). `placeRegions` in `config.js` says which area each place belongs to by the words in its map names (Haunted Woods and Phantos → Ghost Mansion, the Wizard Tower floors and trapdoor → Evil Vale, the ocean floor → Atlas…); anything not listed goes by the area name the game gives it ("Jafa Outpost Tavern" → Desert), then the nearest surface area, then "Elsewhere". Add a rule there when a new place lands in the wrong group.

## Teleports aren't doors

Worship teleports, scrolls, books, /stuck and deaths change your map just like a door. Two checks keep them out:
- **The script (4.21.0)** only counts a door if you'd reached the spot you were walking to (a door switches the map as you step on it; a teleport cast mid-walk leaves the spot tiles away). Entering a building or cave of the same map still counts as before.
- **The website** finds teleport landing spots: a tile that "doors" from several maps land on, or from 3+ spots on one map far apart (2 if that map is 2+ maps away). A real door goes from one spot to one spot; a teleport lands on the same tile wherever you stood. Doors into a landing spot are ignored, which also cleans up ones saved before. Buildings exiting onto their own map, walks off a map edge and doors added by hand are never treated as teleports. If a real door gets ignored, add it by hand in edit mode.

## Put a map somewhere else (edit mode)

Click any named map (one with a word in its name) in edit mode: **put it in** lets you choose **automatic** (undo your choice), **the surface**, **its own place**, **Layer 1, 2, 3…**, or any existing **place** (Ghost Mansion, Desert Temple…), then **save**. Saved in `layout/surface/<map>` as true / false / "L2" / "P<a map in that place>"; your choice always wins over the automatic placement. Needs the latest rules.
- **Far-apart doors need two uses**: a door between maps 2+ apart (not a building and its own map, not a map edge) only shows once it's been used twice or by 2 players (real far doors like tunnels and boats get used again; one-off teleports don't). Script 4.22.0 also waits for 2 uses before sharing those.

## Objects on the wrong map

When you teleport or cross a map edge, the game can keep showing the old map's objects for a while after the map name changes. Script 4.22.0 never saves an objects list for a map if it's (nearly) the same as the list of the map you came from, or one it saw on another map, and no longer saves anyway after 8 seconds. The website hides objects on any two maps whose lists are the same or 90% the same (rooms from one template, like two banks, are allowed to match); they show again once someone with 4.22.0 walks through and saves the right list.
- **Mobs after a teleport (4.22.1)**: the old map's mobs stay on screen for a moment too, so mobs are only noted once the new map's objects have arrived. 4.22.1 is also the minimum version: older scripts stop sharing and show an update button. After raising the minimum, **clear all mobs** on the admin page once, so the list rebuilds from clean data only.

## Mob spots need two visits (4.23.0)

- Mobs still on screen from the map you just left are never recorded on the new one: the script remembers which mobs (by their id) were there at the moment the map changed, and skips them on the new map however long they linger.
- Each spot counts the separate visits it was confirmed on (saved as `x.y.visits`): every time someone stays on a map 30 s and sees the mob near the spot, it goes up by one (once per visit); a respawn seen happening counts one extra. The website only shows spots with **2+ visits** (`mobMinSeen` in `config.js`), so a one-off glitch never makes it onto the map. Spots saved by older scripts have no count, so they're hidden until confirmed again.
- 4.23.0 is the minimum version (older scripts would drop the counts). Needs the latest rules.

## Busy maps and lite mode (4.24.0)

- On busy maps (events like crab rave) the scene (players and mobs on your screen) is big, so it's shared less often: every 0.7 s normally, every 2 s with 40+ players and mobs around, every 4 s with 100+; mob checks slow down the same way. In a test crowd (150 players, 120 mobs) that's about 5× less upload than 4.23.
- The script's box has **Lite mode**: only your position (and map) is shared, nothing else from your screen. For slow connections or if the game feels laggy.

