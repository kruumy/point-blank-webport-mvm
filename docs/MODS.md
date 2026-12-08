# Making a theater mod

A mod adds or replaces files in the theater: maps, characters, weapons, animations, sounds, UI. It never touches the game proper. The login screen, lobby and online matches always load Point Blank Cross alone (`public/assets/`). The theater (`?theater`, or F3 in the lobby) and its bot matches load Cross with every mod laid over it.

Mods are read by the dev server (`npm run dev:all`, or `npm run dev`). A production build has no mods.

## 1. Make the folder

```
point-blank-webport/mvm/mods/my-mod/
  mod.json
  assets/        same layout as public/assets/
  mod.js         optional
```

`mod.json`:

```json
{ "name": "My mod", "version": "1.0", "author": "you", "description": "What it adds." }
```

Add `"enabled": false` to keep a mod on disk without loading it. Mods load in folder-name order: a later mod wins over an earlier one.

Open the login screen and press **MODS**. Your mod should be listed, with its file count and what it adds. A broken `mod.json` shows its error there. In the theater, the browser console prints `[mods] My mod 1.0` once mods are loaded.

`mvm/` is git-ignored, so mods never reach the repository.

## 2. Put files in `assets/`

Every path under `assets/` stands for the same path under `public/assets/`. How a file is used depends on its type:

| File | What happens |
|---|---|
| any non-JSON file (`.glb`, `.png`, `.dds`, `.ogg`, `.bin` ...) | the mod's copy is used instead of the base one. A new path is simply a new file |
| a `.json` file | merged into the base copy (rules below). Write only what you add or change |

### Replace something (a reskin)

Put a file at the same path as the base file. For example `assets/chars/swat_male/tex/swat_male_body_diff.dds` retextures the SWAT male in the theater only. No JSON is needed.

Animations work the same way. For example, `assets/chars/swat_male/anim3pv/handgun_Common.glb` replaces the third-person handgun clips.

### Change one field of a base entry

A JSON file holds only the difference. To rename a map in the theater, `assets/maps/index.json`:

```json
[{ "id": "nstation", "name": "Night Station" }]
```

The entry with `"id": "nstation"` keeps all its other fields.

### Add a map

1. Put the map's files in `assets/maps/<id>/`, named as a base map's are: `visual.glb`, `collision.glb`, `collision.json` (respawns), plus `props.json`, `lighting.json`, `sky/` and `tex/` if you have them. Look at any folder in `public/assets/maps/` for the full set.
2. Add its entry to `assets/maps/index.json`. Copy a base entry and change it. The theater lists a map only if `check.visual` and `check.collisionGlb` are `true`, and `check.respawnsInside` reads `"n/n"` (every respawn inside the map):

```json
[{
  "id": "mymap", "pack": "MyMap", "mapId": null, "mapIdSource": null, "name": "My Map", "nameEn": "My Map", "source": "my-mod",
  "tris": 0, "collisionTris": 0, "bounds": { "min": [-50, 0, -50], "max": [50, 20, 50] },
  "respawns": 2, "teams": { "red": 1, "blue": 1 }, "respawnSource": "my-mod",
  "check": { "visual": true, "collisionGlb": true, "respawnsInside": "2/2", "collisionInsideVisual": true, "dMin": [0, 0, 0], "dMax": [0, 0, 0] }
}]
```

3. Optional: a bot navigation graph, `maps/<id>/navgraph.bin`. Without one, bots build it when the match loads, which takes a few seconds to a few minutes on a big map. To bake it ahead, run this from the web app:

```powershell
$env:PB_ASSETS = "mvm/mods/my-mod/assets"; $env:PB_BASE_ASSETS = "public/assets"; npm run pbx -- export navgraph --all; Remove-Item Env:PB_ASSETS, Env:PB_BASE_ASSETS
```

In a POSIX shell (Git Bash, macOS, Linux):

```sh
PB_ASSETS=mvm/mods/my-mod/assets PB_BASE_ASSETS=public/assets npm run pbx -- export navgraph --all
```

It bakes only the maps the base has no graph for, and writes them into the mod.

### Add a character or a weapon

Copy a similar base entry and change it:
- Characters: copy from `public/assets/chars/index.json` into your `assets/chars/index.json` (`{ "chars": [ ... ] }`). Change `id`, `name`, `itemId` and the `model` path, and put the GLBs in `assets/chars/<id>/`. Set `clipsFrom` to a base character (`swat_male` or `swat_female`) and its animations are used.
- Weapons: copy from `public/assets/weapons/models/index.json` and `public/assets/cross/weapons/weapons.json`.

Paths inside an entry resolve through the same overlay. Your entry can therefore point at your own files or at base files.

## 3. How JSON files merge

Each JSON file is the base copy, then each mod's copy in order (`scripts/modMerge.ts`):

- **Objects** merge key by key.
- **Arrays of entries** match by `id`, else `itemId`, else `name`, else `key`: the first of these that every element has and that is unique within the array. Matched entries merge; new ones are appended.
- **Any other array** is a list: by default the mod adds members it doesn't already have, so a mod that adds one id to a list can't wipe the base's. To change or shorten a list (a position vector, a spawn list), wrap the mod's value: `"pos": { "$replace": [4, 0, 3] }`. The mod's list then replaces the base's whole.
- **A mod never deletes.** A key or entry the mod leaves out stays the base's.
- **Scalars** (strings, numbers, booleans, null): the mod's value wins.
- **A JSON file that doesn't parse** is left out with a warning in the dev server's console and an `unreadable` line in the MODS panel. The rest of the mod still loads.

## 4. Code: `mod.js` (optional)

```js
export default ({ mod, url, onGame }) => {
  console.log(`${mod.name} loaded`, url("maps/index.json"));
  onGame((game) => {
    // called with each Game the theater starts (a demo, a bot match)
  });
};
```

`mod.js` and the modules it imports run in your browser with the page's rights. Install code mods only from people you trust. The Game object is the port's own, with no stable API: a mod that uses it may break on any update.

## 5. A mod from another Point Blank client

`pb-extract-tools` exports a whole client as a mod. It keeps only what that client adds or changes. A changed file, such as its version of an animation set Cross also has, replaces Cross's while the mod is on:

```sh
npm run pbx -- export all --client cross              # the base, first
npm run pbx -- export all --client v324 --mod pb324   # mvm/mods/pb324/
```

See README "Theater mods" and the pb-extract-tools README ("Theater mods") for what the export does.
