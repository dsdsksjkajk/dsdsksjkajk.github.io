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
- **Surface and layers**: the surface is one connected world, from the volcano in the north, through the jungle and the mainland, then the docks, the island and the desert in the south, with Frostvale joined on where the desert railway turns north by the Jafa outpost (the train ride in the game). The dropdown switches between **Surface** and **Layer 1, 2, 3…** (underground). Underground maps are drawn right under the surface map they belong to: the Mine (2nd floor, Kiln Room and Prospecting Area on Layer 1, Gem Mine on Layer 2), hell (layers 1–5), the thieves hideout, the Frostvale caves, and the sewers (their own "Layer 1 · Sewers" entry, because they sit under the same maps as the mine), with the surface shown faintly for orientation. Any unlisted underground map shows up on Layer 1 automatically the first time a player goes there. Maps that aren't listed in `config.js` are learned for good: the first time anyone with the script enters a map, it's saved with its area name in `world/maps/`, and the website loads every learned map on start, even with nobody online. In `config.js`, `shifts` joins blocks that are numbered far away, `underground` lists layers (hell levels and names like hideout, sewers, cave and mine are picked up on their own), and `regionNames` names areas.
- **Sprites**: zoom in and the map looks like the game. Trees, rocks, ladders and other map objects are drawn, plus NPCs and monsters where they stand, and players as their actual character with their gear (from `looks/`). Everything comes from the game's own images. Objects are saved per map (`world/objects/`) the first time someone with the script visits, so the map fills in as people play. NPCs and nearby players are sent about once a second for each map where someone with the script is (`world/live/`).
- **Nearby players**: people without the script are shown while they're on the same map as someone who has it, just like in-game. They get no trail, heatmap or list entry, and disappear about 15 s after nobody with the script is there.
- **Crowded spots**: when name tags would overlap, they fold into one tag like **name +5**. The selected player always keeps their own tag. Click the tag to see everyone standing there, and click a name to follow them. Clicking any single name tag also follows that player. Tags that don't overlap look and work exactly as before.
- **Inside buildings**: players indoors get their own view, and show as a hollow marker on the overworld.
- **Area names** come from the game's town label. **Activity** (walking, fishing, fighting…), HP and total level appear in the list.
- **Planned route**: a dashed line to where someone is walking, ending in ✕.
- **Trails**: the last ~400 steps of everyone you've watched since opening the page.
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

## Free plan limits (Spark)

- **100 connections at once.** Every open map tab and every game tab sharing a dot counts as one. Beyond that, new connections are refused until someone leaves.
- **About 10 GB downloaded a month.** Each update is a few hundred bytes per viewer, which is roughly 20–40 million updates a month.
- You can't be charged on the free plan. If you hit a limit, it stops working until the next month.

## Troubleshooting

- The pill says "That name is being used by another browser": use a transfer code from the old browser, or wait an hour.
- If the dot stops updating after a game update, type `dsLiveMap.state()` in the game's console to see what the script reads.
- Add `?demo` to the map URL to see it with made-up players.
