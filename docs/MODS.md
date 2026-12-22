# Making a theater mod

A mod adds or replaces files in the theater: maps, characters, weapons, animations, sounds, UI. It never touches the base, Point Blank Cross (`public/assets/`): the mods you select are laid over it when the page loads.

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

Press **Mods** in the menu. Your mod is listed under **Available**, with its file count and what it adds. A broken `mod.json` shows its error there. Press **Add** to move it to **Selected**. Closing the window reloads the page, and the browser console prints `[mods] My mod 1.0` once mods are loaded.

### Load order

The Mods window works like resource packs:

- **Selected** mods load, **Available** ones don't. A new mod folder starts in Available; **Add** puts it at the top of Selected.
- **The top mod wins.** Where two selected mods change the same thing, the higher one's version is used. Move a mod with ▲ and ▼. Point Blank Cross sits under every mod.
- Each selected mod lists its conflicts: what it overrides in the mods below it, and what the mods above it override in it, item by item (a JSON value, a GLB clip or material, a whole file). Two mods that add different entries to the same index don't conflict: both entries load.
- The list is saved at once to `mvm/mods/load-order.json` (`{ "selected": [ids, top first] }`), on this machine only. It is read each time the page loads.
- Before the list was first saved, every mod is selected, the last folder name on top.

Git keeps a mod's `mod.json`, `mod.js` and tools, never its `assets/` (game files; `.gitignore` lists the exceptions, such as moneyfx's own art). A fresh clone has the mods without their files until you make them: pb324 by the export in section 5, codanim and handgun-kick by their `tools/`. The load order stays on this machine.

## 2. Put files in `assets/`

Every path under `assets/` stands for the same path under `public/assets/`. How a file is used depends on its type:

| File | What happens |
|---|---|
| a new path | a new file |
| a `.json` file | merged into the copy below it (rules below). Write only what you add or change |
| `<name>.patch.glb` | merged into the `<name>.glb` below it, by name (rules below). Holds only what you add or change |
| any other file at an existing path (`.glb`, `.png`, `.dds`, `.ogg` ...) | replaces the copy below it whole |

### Patch, or replace whole

Change only what you mean to. Every value or clip your mod carries is one that another mod in the list can conflict with, and a whole file hides everything in it from the mods below:

- **Adding** (new characters, maps, death sets, clips under new names): new files, plus your entries in the index JSON. Adds never conflict.
- **Changing part of a file** (one clip, one material, one index field): a JSON file with only those values, or a `<name>.patch.glb`. A mod that changes one pistol clip conflicts only with another mod that changes that clip.
- **Replacing a whole file**: a plain file at the base path; for a JSON file, `{ "$replace": { ... } }` as its whole content. Use it when the file really is yours whole, such as a client export (pb324 ships V3.24's files as they are) or a retexture.

Textures, sounds and other single assets can only be replaced whole. For example `assets/chars/swat_male/tex/swat_male_body_diff.dds` retextures the SWAT male. No JSON is needed.

### Change part of a GLB (a patch)

To change some animations, materials or meshes of a GLB and keep the rest, ship a patch beside where the base has the file, named `<name>.patch.glb`. For example, `assets/chars/swat_male/anim3pv/handgun_Common.patch.glb` holding one clip named `handgun/Common/Up_Attack` replaces that clip and keeps the other eight. A patch is an ordinary GLB:

- **Animations, materials and meshes** match by name: one the base has is replaced, a new one is added.
- **Nodes** match by name and must exist in the base. A node is how a patch names an animation's target bones, and it sets the fields it has on the base node: `translation`, `rotation`, `scale`, `matrix`, `weights`, `mesh` (a mesh of the patch). Its children, skin and camera are ignored: a patch cannot add or remove nodes or change the hierarchy.
- **A patch never deletes.** What it leaves out stays the base's. To remove something, replace the whole file instead.
- **Textures** come with the materials that use them. An image `uri` is relative to the GLB's folder, so a patch can use the base's textures or the mod's own.
- **No glTF extensions**, and the data stays in the GLB's own binary chunk. A patch that breaks a rule is left out with a warning in the server's console; the file below it still loads.

Patches stack: the highest whole copy of the GLB (the base's, or a mod's `<name>.glb`), then the patch of each mod above it, bottom to top. Where two mods patch the same clip, the higher mod wins. A whole `<name>.glb` hides every patch below it.

**Making a patch.** Edit a copy of the base GLB in your mod's `assets/` (in Blender, say), then run:

```sh
npm run mod:patch -- my-mod           # lists what it would do
npm run mod:patch -- my-mod --write   # replaces each whole copy with its .patch.glb
```

It compares each whole GLB of the mod with the base and keeps only the animations, materials, meshes and node transforms that differ. A copy whose node tree differs (bones added or removed, a new parent) cannot be a patch and stays whole. What your copy dropped stays the base's.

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

3. Optional: a bot navigation graph, `maps/<id>/navgraph.bin`. Without one, bots build it when the match loads, which takes a few seconds to a few minutes on a big map. To bake it ahead, run this from the repository:

```powershell
$env:PB_ASSETS = "mvm/mods/my-mod/assets"; $env:PB_BASE_ASSETS = "public/assets"; npm run navgraph -- --all; Remove-Item Env:PB_ASSETS, Env:PB_BASE_ASSETS
```

In a POSIX shell (Git Bash, macOS, Linux):

```sh
PB_ASSETS=mvm/mods/my-mod/assets PB_BASE_ASSETS=public/assets npm run navgraph -- --all
```

It bakes only the maps the base has no graph for, and writes them into the mod.

### Add a prop or an effect

A prop for the theater's **+ Prop** is a map object entry. Put the GLB in `assets/objects/` and add the entry to `assets/objects/index.json`:

```json
{ "objects": { "my-mod.crate": { "id": "my-mod.crate", "glb": "/assets/objects/my-mod.crate.glb", "name": "Crate", "group": "My mod" } } }
```

`name` is the label in the picker, and `group` is its heading; without them, the picker shows the id under the object's map pack. Use your mod's id as a prefix so two mods never claim the same key. The model is stood on its lowest point and lit like a map object. Its own animations show up as **Clip** blocks.

An effect for **+ FX** is an entry in `assets/weapons/fx/weaponfx.json`, under `effects`, copied from a base effect.

### Add a character or a weapon

Copy a similar base entry and change it:
- Characters: copy from `public/assets/chars/index.json` into your `assets/chars/index.json` (`{ "chars": [ ... ] }`). Change `id`, `name`, `itemId` and the `model` path, and put the GLBs in `assets/chars/<id>/`. Set `clipsFrom` to a base character (`swat_male` or `swat_female`) and its animations are used.
- Weapons: copy from `public/assets/weapons/models/index.json` and `public/assets/cross/weapons/weapons.json`.

Paths inside an entry resolve through the same overlay. Your entry can therefore point at your own files or at base files.

### Add death animations

Death clips are animations of the two skeletons every character borrows its clips from, so a death mod is a patch of their models: `assets/chars/swat_male/model.patch.glb` and `assets/chars/swat_female/model.patch.glb`, each holding the new clips, keyed on the base bone names. The name decides where a clip shows up:

| Clip name | What happens |
|---|---|
| `<group>:death:<name>` (`showtime:death:Corkscrew`) | listed in the theater's death menu (right-click a death on the dope sheet) under the heading `<group>`. A hit never picks it. Without `death:` the clip is not listed |
| `Stand_Death_<anything>`, `Sit_Death_<anything>` | listed in the menu with Point Blank's clips. A hit never picks it either |
| `Stand_Death<Front/Back/Left/Right><anything>`, `Sit_Death<...>` | also joins the clips a hit from that side picks from, as Point Blank's own `Stand_DeathFrontA` |
| the name of a base clip (`Stand_DeathFrontA`) | replaces Point Blank's clip |

Use your mod's id as the group (`showtime:death:Corkscrew`), so two death mods never claim the same clip. A clip starts from its own first frame, so one made from a crouch suits a crouched death. With Settings > Graphics > Ragdoll deaths on, the ragdoll takes over from any death clip.

## 3. How JSON files merge

Each JSON file is the base copy, then each mod's copy in order (`scripts/modMerge.ts`):

- **Objects** merge key by key.
- **Arrays of entries** match by `id`, else `itemId`, else `name`, else `key`: the first of these that every element has and that is unique within the array. Matched entries merge; new ones are appended.
- **Any other array** is a list: by default the mod adds members it doesn't already have, so a mod that adds one id to a list can't wipe the base's. To change or shorten a list (a position vector, a spawn list), wrap the mod's value: `"pos": { "$replace": [4, 0, 3] }`. The mod's list then replaces the base's whole.
- **A mod never deletes.** A key or entry the mod leaves out stays the base's.
- **Scalars** (strings, numbers, booleans, null): the mod's value wins.
- **A JSON file that doesn't parse** is left out with a warning in the server's console and an `unreadable` line in the Mods window. The rest of the mod still loads.

## 4. Code: `mod.js` (optional)

```js
export default ({ mod, url, onGame }) => {
  console.log(`${mod.name} loaded`, url("maps/index.json"));
  onGame((game) => {
    // called with each Game the theater starts (a demo, a bot match)
  });
};
```

What `mod.js` gets:

| Field | What it is |
|---|---|
| `mod` | its own entry of the Mods list (`id`, `name`, `version` ...) |
| `url(path)` | the URL of a file of the overlay, such as `url("maps/index.json")`; a mod's own files sit in its `assets/` like any other |
| `onGame(cb)` | `cb(game)` runs with each Game the theater starts. A function `cb` returns runs when that Game ends: take out what you added to `game.scene` there |
| `THREE` | the page's three.js. A mod's module cannot import `"three"`, and a copy of its own would not mix with the scene |
| `pbLit(root)` | lights the meshes under `root` as the game lights a weapon on the floor (Point Blank's character shader, `InstancedMesh` included). Call `update(position, dt)` each frame for the map's light where it is, and `dispose()` when done |
| `headgear(rule)` | how characters take head accessories (`equip/index.json`). `rule(chara, index)` returns that character's head: `attach` (node names, the first the model has), `piece(key)` (the GLB of an index entry on it, `{ file, at: [x, y, z, scale] }`, or `null` for none), its default `helmet` and `mask` entries (`null` for none), and optionally `under(key)`: the head worn under the entry in the helmet slot (`null` = bare), `{ hides(material), file }`, where the model's meshes `hides` accepts give way to the skinned head GLB `file` (`null` = no head; `bone` limits the change to what that bone moves, for a head mesh that goes on into the neck). `under(null)` is also the head shown once an equipped hat is shot off. Optionally `hidesMask(key)`: `true` when that entry in the helmet slot hides the mask. Return `undefined` to leave the character to the mods below, and in the end to Cross's rule: an entry's `files[family]` on `HelmetPointDummy`. pb324's `mod.js` is an example |

Selected mods' code runs bottom to top, so a higher mod's `onGame` runs after a lower one's. `mod.js` and the modules it imports run in your browser with the page's rights. Install code mods only from people you trust. The Game object is the theater's own, with no stable API: a mod that uses it may break on any update.

### Hooks of the Game

The `game` that `onGame` gives has a few helpers made for mods. `mvm/mods/esp-aim` uses all of them:

| Helper | What it does |
|---|---|
| `game.onLook(cb)` | bot matches only. `cb(frame)` runs each frame the player can shoot, after the mouse turned the view and before the camera and the weapon use it. Change `game.player.yaw` and `pitch` there, or set `frame.fire = true` to pull the trigger. `frame` also has `dt`, `firing`, `aiming`, `turn` (the mouse's turn), `hiddenRecoil` (how far over the crosshair the next bullet goes) and `weapon` (`gun`, `fireMode`, `range`, `reloading`, `ready` = a new pull acts now, `empty` = nothing left to fire or load) |
| `game.onFrame(cb)` | `cb(dt)` runs once a frame when everything is posed, before it is drawn |
| `game.sees(from, to)` | `true` when neither the map nor smoke is between two points |
| `game.hitboxes(actor)` | the hitboxes of a bot (or a demo's player) in its pose now: `{ zone, bone, center, quat, half }` |
| `game.recoilView` | the share of the recoil that turns the player's view (1 = all, 0 = none). It may change at any time: the view always comes back by what the recoil turned it |
| `game.radarReveal` | `true` shows every living enemy on the radar |

`onLook` and `onFrame` return a function that removes the callback. One that throws is removed, with an error in the console.

## 5. A mod from another Point Blank client

`pb-extract-tools` exports a whole client as a mod: `pbx extract` with `--mod <base assets>` exports the client, then keeps only what it adds or changes over the base: its JSON files cut to their new and changed values, and every other file that differs from Cross's, whole, as that client ships it (such as its version of an animation set). Put a client mod below hand-made mods, so their patches apply on top of it:

```sh
npm run extract                                                                   # the base into public/assets, first
node ../pb-extract-tools/pbx.mjs extract "Clients/PB V3.24" mvm/mods/pb324/assets --mod public/assets --fallback Clients/PBCross
npm run navgraph -- --all   # with PB_ASSETS=mvm/mods/pb324/assets PB_BASE_ASSETS=public/assets: the mod's own maps
```

The export writes only into the mod's `assets/`, which must be empty: delete it first. `mod.json` and `mod.js` (V3.24's head accessories) beside it stay. `--fallback` takes the model packs V3.24 lacks from Cross. See the [pb-extract-tools guide](https://github.com/kruumy/pb-extract-tools-public/blob/main/docs/EXTRACTING.md#theater-mods) for what the export does.
