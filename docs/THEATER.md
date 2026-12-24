# Theater

The menu lists the demos in `mvm/demos/`. Click one to play it back, edit it and render it. From the menu you also start a **bot match** on any map, recorded as you play, or a **new scene**: an empty map with no recording.

**Settings** holds the mouse, field of view, sound and graphics options, saved as you change them. **Mods** picks what is laid over the base game.

The **Controls** tab lists every shortcut. This page covers how things work.

## Cameras and look

- **Cameras:** first person (F2), third person (F3), free (F) and dolly. K adds a dolly node, J plays the path. `[` and `]` switch player.
- **Visuals tab:** camera clipping, sun, shadows, fog, sky, materials, occlusion and depth of field.
- **Camera clipping:** lower Near when things are cut off close to the camera; Far is how far the view reaches. Both are saved with the look.
- **Depth of field** focuses at a set distance, under the mouse, on a chosen player, or on the nearest one in the frame. Direction and Stretch turn and widen the blur, for an anamorphic look.

## Editing a scene

Every player, recorded or added, is a set of keyframes you can change. Add or select players on the **Scene** tab or in the viewport; Shift + click or a box drag selects several, and they move, turn and key together.

Changing a value or dragging a handle keys it at the playhead. With the playhead on a picked key, the change goes to every picked key on that row. Name, model and hat are set for the whole demo.

### Recorded players

- A move bends the recorded path around the playhead, over the **Falloff** seconds.
- A held value (weapon, stance, health) lasts until the recording changes it.
- **Decimate** thins the picked keys, or with none picked the keys in the in / out range (a recording has one per game tick), to the few that keep the same path and aim.

### Tools

| Tool | What it does |
|---|---|
| **Place stops** | click the floor to make an added player walk, run or crouch there |
| **Aim** / **Track** | point a player at another, once or over the in / out range |
| **Hit** / **Kill** / **Burst** | shots at the playhead |
| **To floor** | puts the picked position keys (none picked: those in range) back on the ground, and the path between them |

### Dope sheet

Select a player to open its rows.

- **Key rows** (Position, Rotation, Health) hold keys. Each row blends on its own: T cycles the blend, F9 eases. The key's shape shows it: diamond Linear, square Constant, hourglass Ease, circle Bezier.
- **Action rows** hold blocks: attacks, actions (reload, grenade ready, plant, defuse), zoom, extension (a weapon's right-click mode), weapon, crouch, jump, helmet off, hidden, death. Drag a block to move it, its ends to retime it, Alt + drag to copy it.
- Right-click empty space to add a key or block, and right-click a block to change it: pick another weapon, or another death animation.
- Blocks are independent. A shot never changes a reload or zoom it overlaps.
- A grenade is thrown by its Attack block: move the block to move the throw.
- Ctrl + C / V copies the picked keys and blocks to the playhead, on every selected player.
- With the magnet on, drags snap to keys, kills, nodes, markers and the in / out points. Alt drags a key freely.

### Graph editor

**Graph** (G) shows the selected player's position, yaw, pitch and health as curves. Drag keys to change and retime them; Shift keeps the drag to one direction.

### Props, lights and effects

**+ Prop**, **+ Light** and **+ FX** on the Scene tab add objects. They key, select, copy and undo like players. Their dope sheet has Position, Rotation (yaw, pitch, roll) and Hidden rows, plus a row for each kind:

| Object | Keys | Also |
|---|---|---|
| **Prop**: any map object, broken states included, or one from a mod | Scale (R cycles the move, turn and size handles) | **Clip** blocks play the model's own animations (the model picker marks models that have some with ▶ and their count; search "anim" to list them). **Drop** throws it from the playhead at **Throw** m/s, lets Rapier settle it on the map, and keys the fall. That is baked once, so you can edit the keys afterwards |
| **Light**: point or spot | Colour, Power, Range, Cone and edge (spot) | **Shadows**: a spot uses one 512 px shadow map, a point uses six, 12 in all. A light past that (a third point light with shadows) lights without them. Up to 8 lights light the world and the players. A spot shines down its local −Z: aim it with the turn handles |
| **FX**: any weaponfx.json effect, visuals only | Scale | Each **Emit** block fires the effect along the spawner's up axis. With **Repeat** set, it fires again that often until the block ends. **Fire here** adds a block at the playhead |

Objects stay out of the recorded match. Players don't collide with them, and their effects do no damage.

### Saving

**Save changes** writes the players, objects, keys, dolly tracking and markers into the demo. The campath and the in / out range are not saved. Ctrl + Z undoes everything else.

## Rendering

The **Render** tab writes ProRes files to `mvm/movies/`, and needs ffmpeg on `PATH`.

- Set the range with B and N, then pick the resolution, frame rate and format.
- **Passes** (the number keys preview them) can each go to their own file or be joined. They come from the same frames, so the files line up exactly.
- The ProRes 4444 formats keep transparency.
- **Camera** adds a script that recreates the shot's 3D camera in After Effects (File > Scripts > Run Script File).

## Mods

The theater can load extra maps, characters, weapons, props, effects and animations. Pick them with the **Mods** button in the menu. See [Making a theater mod](MODS.md).

### ESP and aim assist

The **ESP and aim assist** mod (`mvm/mods/esp-aim`) helps you get the shots you want in a bot match. Nothing it draws goes into the demo, so the recording plays back clean. Your aim is recorded as the assist left it.

- **ESP**: boxes, skeletons, health, names, arrows to enemies off screen, every enemy on the radar.
- **Walls**: enemy bodies show through the map.
- **Aim assist**: a gentle pull or a full lock, with recoil control.

Press Esc in a match to switch them on or off, beside the pause panel; every option is saved as you change it. For the smoothest recorded aim, keep **Mode** on Assist, or use Lock with some **Lock smoothing**: with none, the view snaps to the target and the demo shows it.
