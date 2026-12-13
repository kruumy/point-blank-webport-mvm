# Point Blank web port

A web port of Point Blank (the Point Blank Cross client) for the browser. The client is TypeScript + Vite + three.js + Rapier. The server (`server`) speaks the original binary protocol and uses Postgres. Matches run peer-to-peer (WebRTC). The server handles login, lobby, rooms, items and progression.

This is a fork of [jgenoss/point-blank-webport](https://github.com/jgenoss/point-blank-webport) that adds an English UI, a movie theater, a local admin panel and Postgres without Docker.

> **Legal notice.** This repository contains only our code: client, server, database schema and scripts. It has no assets, no executable and no extracted game data. The code of this project is licensed under the [MIT License](LICENSE).
>
> **Point Blank, its assets, its network protocol and its game data belong to Zepetto and are not covered by the MIT license.** This also applies to `server/runtime/Config/` and `server/runtime/Data/`, which contain game data kept as is.
>
> Use the project with a client you have the right to use. Do not publish extracted assets. This project is not affiliated with or endorsed by Zepetto.

## Requirements

| Item | Notes |
|---|---|
| Node.js 22.18 or newer | The server runs `.ts` files directly (type stripping). Tested with Node 24. |
| npm | Comes with Node. |
| Git | To clone the two repositories. |
| Docker | Docker Desktop (Windows/macOS) or Docker Engine. Runs Postgres 16 on `127.0.0.1:5433`. Must be running before `dev:all`. Not needed with a local Postgres (see [Postgres without Docker](#postgres-without-docker)). |
| Point Blank Cross client | A folder named `PBCross`, with `PointBlank.exe` and `Pack/`. You need your own copy of the client. |
| Python 3 + `capstone` | Only for the reverse-engineering tools in `pb-extract-tools`. Not needed to play. |
| ffmpeg on `PATH` | Only for rendering movies in the theater. For example `winget install Gyan.FFmpeg` on Windows. |

The asset export brings its own ffmpeg (the `ffmpeg-static` package of `pb-extract-tools`, installed in step 2).

## Getting the client

This repository does not include the Point Blank client. Its files belong to Zepetto. To get a copy, search YouTube for `PointBlank Cross` and find an installation you have the right to use. Place it at `Clients/PBCross` (step 3). No download links are given here.

## Folder layout

You need two folders side by side:

```
projects-folder/
├── point-blank-webport/     this repository
│   └── Clients/PBCross/     your client (created by you, git-ignored)
└── pb-extract-tools/        asset exporter (another repository)
```

Steps 1 and 2 run in `projects-folder/`. From step 3 on, the current directory is `point-blank-webport/`.

## Step by step, from scratch

**1. Clone both repositories**

```sh
git clone https://github.com/kruumy/point-blank-webport-mvm point-blank-webport
git clone https://github.com/kruumy/pb-extract-tools-public pb-extract-tools
```

**2. Install the dependencies**

```sh
cd point-blank-webport
npm install
npm --prefix server install
npm --prefix ../pb-extract-tools install
```

**3. Place the client**

Copy your Point Blank Cross installation to `point-blank-webport/Clients/PBCross/`. The file `Clients/PBCross/PointBlank.exe` must exist. The folder name must be exactly `PBCross`. If the client is somewhere else, point the `PB_CLIENTS` variable to it (the folder that contains `PBCross`), for example `set PB_CLIENTS=D:\Games\Clients` (Windows cmd) or `export PB_CLIENTS=/path/to/Clients` (bash), in the same terminal where you run `npm run pbx`.

**4. Check the environment**

```sh
npm run pbx -- doctor
```

Shows Node, dependencies, ffmpeg, the client found, and which command groups can run. Check that Point Blank Cross shows as found.

**5. Generate the assets**

```sh
npm run pbx -- export all --client cross --dry-run   # lists the steps and writes nothing
npm run pbx -- export all --client cross             # runs the steps in order
```

- Time and size: about 20-25 minutes for the Cross client (21 minutes measured on one machine). The assets take about 5 GB in `public/assets/`, and while it runs the exporter keeps a copy of `chars/` and `weapons/` (about 6 GB) in `.pbx/snapshots/`. It deletes that copy once the final check passes; after a failed check the copy stays so you can restore it, and you can delete `.pbx/snapshots/` at any time.
- Output: `public/assets/`, plus the exporter's cache, state and logs in `.pbx/` (a mod export also keeps its full staging copy there, `.pbx/extracted/mods/<id>/`, about 9 GB for pb324). Both are git-ignored. The client is only read, never modified.
- The `titles` and `headgear` steps read the server data bundled in this repository (`server/runtime/` and `db/init/001_init.sql`). They need no other server folder.
- Steps that need a missing client are skipped and listed in the summary.
- If a step fails, `pbx` shows its name. Fix the cause and resume with `npm run pbx -- export all --client cross --from <step>`.
- Full help: `npm run pbx -- help`. Exporter documentation: the README of `pb-extract-tools`.

**6. Configure the server (optional)**

The defaults already work with the Docker setup in the next step. To change something, copy the template and edit it:

```sh
cp server/.env.example server/.env.local
```

The [Environment variables](#environment-variables) section explains each one.

**7. Start the stack**

```sh
npm run dev:all
```

The command:

- starts Postgres with Docker (`db/docker-compose.yml`). If the volume does not exist yet (first start), the database is created from `db/init/001_init.sql`: schema and game data, no accounts;
- starts the server (ports 39290, 39291-39293 and 8090);
- starts Vite (port 8000).

The server restarts by itself when `server/src` or `server/runtime/Config` changes. `Ctrl+C` stops everything. `npm run dev:all:nowatch` turns off this watching. `npm run status` shows which ports are in use.

**8. Enter the game**

1. Open http://localhost:8000.
2. Create an account on the game's registration screen. Or through the API:

   ```sh
   curl -X POST http://localhost:8090/api/register -H "content-type: application/json" -d '{"username":"player1","password":"secret1"}'
   curl -X POST http://localhost:8090/api/login    -H "content-type: application/json" -d '{"username":"player1","password":"secret1"}'
   ```

3. Username: 4 to 16 characters (letters, numbers and `_`). Password: 6 to 64 characters.
4. Create a room in bot mode (room with AI) and play against the bots.

The database starts with no accounts. There is no ready-made test user: the first account is the one you create.

**Resetting the database.** `db/init/001_init.sql` only runs when the volume `pbwebport_pb-postgres-data` (or the volume of the project name you use) is empty. To start from scratch, stop the server and remove the volume:

```sh
cd db
docker compose -p pbwebport down -v   # deletes the volume: accounts, characters and progress
cd ..
npm run dev:all                    # recreates the database from db/init/001_init.sql
```

If you started the compose file with another project name (`-p`), use the same name in `down -v`. `docker volume ls` lists the volumes.

## Game modes and online play

Modes you can create in a room:

| Mode | Notes |
|---|---|
| Deathmatch | Team deathmatch with a kill limit. Sniper, Shotgun and Knuckle variants. |
| Bomb Mission | Rounds. The attackers plant the C4 at site A or B, the defenders defuse it. A round ends by detonation, defuse, wipe or time. Sniper, Shotgun and Knuckle variants. |
| Sabotage (Destroy) | Rounds. Each team attacks the other team's objective (generator, helicopter). Both objectives' HP bars show on the HUD. Breakdown and Helispot. Sniper, Shotgun and Knuckle variants. |
| Defence | Rounds. One side defends its objectives. |
| HeadHunter | Only headshots kill. |
| Chaos | One body shot kills. |
| Bot room | You and your team against AI bots, up to 8 vs 8. |

Rooms with the team-swap flag switch sides at half of the rounds, as in the original.

How an online match runs:

- **The room leader hosts the match.** The match server of the original game, ported to TypeScript (`src/host/matchCore.ts`), runs in a Web Worker in the leader's tab. The other players connect to it over WebRTC. The packets are the same bytes as the original protocol.
- **Two data channels per player.** Positions, actions and HP use an unordered channel that drops late packets. Hits, grenades, weapon drops, radio and mission events use a reliable channel.
- **The server keeps the authority.** Room flow, respawns, deaths, round end, match end, score, EXP and gold stay on the server (`server/src/game`). The host only runs the match datagrams. Mode rules that need the host (HeadHunter and Chaos damage, Sabotage objective hits) run in the match core.
- **Bomb timer on the server.** The 42 s fuse starts on the server when the C4 is planted. The server sends the time left every second, so all clients see the same countdown. A player who loads in late, or a spectator, still sees the planted bomb with the right time. This resend is our addition: the original protocol does not have it.
- **The leader can leave.** If the leader's tab closes or crashes, the server picks a new leader and that player's tab starts the host. The match goes on. HP returns to full until the next respawn, because the old state is lost. When the leader changes on purpose (vote or hand-over) and the old tab is still open, it sends its match state to the new host (`src/p2p/handoff.ts`), so HP and counters carry over.
- **NAT.** With public STUN only, players behind a strict NAT or CGNAT may not connect: the guest gives up after 20 s with `WebRTC link timeout (NAT without TURN?)`. Set `TURN_URLS`, `TURN_USERNAME` and `TURN_CREDENTIAL` on the server (see [Environment variables](#environment-variables)). Do not put TURN credentials in the client build.

## Game text language

The game's own text and button art come from the client you export into `public/assets`, so they are in that client's language. To change it, export a client in another language or edit those files directly.

## Movie theater

Every match is recorded to `mvm/demos/`. Press **F3** in the lobby (or open http://localhost:8000/?theater) to play one back with first-person, third-person, free or dolly cameras, edit deaths and character models, adjust lighting and depth of field, and render to ProRes in `mvm/movies/` (needs ffmpeg on `PATH`). The demo browser searches by name, map or player and sorts by date modified, recently played (the demos this browser opened last), name, map or size; it keeps the choice. Depth of field focuses at a set distance, under the mouse, on a chosen player or on the nearest living player in the frame. Its lens is a full-frame camera's: the f-stop sets the blur as on a real lens (lower blurs more), and a narrower FOV blurs more, as zooming does. Direction and Stretch turn and widen the blur (After Effects' iris rotation and aspect: stretched is the anamorphic look). The Controls tab lists the keys. Dev server only.

### Scene editing

A demo is also a scene you can animate, as in Blender. Every player is a set of keyframes on its position, aim, health, weapon, stance, shooting, movement and visibility. **New scene** in the demo browser starts an empty map with no recording; a recorded match opens the same way and can be edited just as freely. The **Controls** tab lists every shortcut.

- **Players.** On the **Scene** tab, add red or blue players, or click one in the viewport or the list; the bar over the viewport picks who to watch ([ / ] cycles). The **Camera** tab holds the POV FOV, the free camera's keys and the campath. Change a value or drag the handles (R turns: the green ring the facing, the red ring the aim up or down, keyed on its own row; a body never rolls), and it is keyed at the playhead; the walk and run animations follow the path. Number fields scrub when dragged sideways. The panel holds the player's name, model and hat (set for the whole demo, as the game sets them once a match; **Reset look** undoes them; an older theater's loadout swaps are dropped, weapons being the dope sheet's) and its keyed values in three rows, as the dope sheet's key rows: position (X, Y and Z side by side, each its own channel, as After Effects' separate dimensions: a key on one axis retimes, blends and deletes apart from the others; older demos' position keys load split), yaw and pitch, and health. Each row's key button shows the key at the playhead by its blend shape (hollow when there is none): click to key or unkey the whole row, right-click to set its blend. Everything else it does (left and right clicks, actions, weapons, stance, helmet, hidden, dead) is a row on the dope sheet. The focus button keeps the player in the depth of field. Shift + click selects several, or drag a box over the viewport to select the players and dolly nodes in it (Shift adds, Esc back to one): they move, turn and key together. The list shows who is hidden or dead at the playhead; on each row the copy button duplicates the player and ✕ deletes it (on a selected row, the whole selection); the Hidden row hides it. A player grabbed standing keeps its feet on the floor as it is dragged across; one grabbed in the air (a jump, a ladder) keeps its height, and the up handle always goes where it is put. . (period) frames the selected player.
- **Recordings.** On a recorded player, a held value (weapon, stance, health) lasts until the recording changes it, and a move bends the recorded run around the playhead over the **Falloff** seconds (proportional editing) and keys the playhead itself, between the ticks too. **Decimate** thins a stretch's keys (a recording has a key per game tick), each key row on its own: the fewest position keys that keep the path within 10 cm, the fewest rotation keys that keep the aim within 1°, and a health key only where health changes. Deaths and respawns stay jumps, and the dope sheet's blocks stay exactly as they were. The kept keys blend the way Decimate measured them: position and rotation Linear, health Constant. A panel value or a handle drag always keys the playhead, as in After Effects: to change a key, put the playhead on it. With the playhead on a picked key, the change goes to every picked key on that row, as in After Effects: a handle drag or a scrubbed number moves them all by the same amount, a typed number sets them all to it; recorded ticks changed this way become your keys.
- **Building a scene.** **Place stops** keys a made player's path as you click the floor, at walk, run or crouch-walk pace. **Aim** and **Track** point a player at another (Track over the in / out range). **Hit**, **Kill** and **Burst** (shots at the weapon's fire rate, the last one a kill if asked) act at the playhead. A Left click block is the left click: with a grenade in hand (its Weapon block) it throws it from where the player aims, going off after its fuse; moving the block moves the throw and deleting it removes it, and a recorded throw keeps its real flight. **To floor** puts position keys in range back on the ground. Ctrl + C / V copies the picked keys and blocks and pastes them at the playhead on every selected player (nothing picked: the key at the playhead). On a recorded player, one pasted key bends the recording around it, and a run of keys replaces the recording under it.
- **Keys and timing.** With no player selected, the dope sheet folds away: the timeline shows everyone's keys as notches under the Camera lane, and that lane takes the dock's height. Select a player and its rows open: the Position, Rotation and Health rows hold its keys (a recording is keyed at the game's tick rate), as diamonds that shrink where they crowd; hover one for what it holds (position and speed, yaw and pitch, or health, and its blend), or a block for what it is and how long: pick, drag a box over empty space to pick keys and blocks on any rows, drag, copy and paste them, or double-click to key the pose. A pick on any row is the same selection, so copy, T, Delete and the graph editor all work on it. Each row has its own blend, so easing a Rotation key leaves its Position alone. T cycles the picked keys' blend (Bezier, Ease in / out, Linear, Constant), F9 sets Ease in / out (After Effects' Easy Ease: the curve slows both leaving and coming into the eased key), and with nothing picked both change the key at the playhead. Health holds (Constant) unless you set another blend. A key's shape shows its blend, as in After Effects: a diamond for Linear, a square for Constant, an hourglass for Ease, a circle for Bezier. Picked keys keep their colour with a white outline. Below them, the action rows show attacks, actions, extensions, weapons, crouches, jumps, helmet off, hidden stretches and deaths as blocks, each labelled with what it is where it is wide enough. Labels and hover tips are lowercase; a weapon keeps its name's casing. The Attack row holds shots, swings and throws, and (orange) a melee heavy attack (knives, the M1887 stock blow). The Action row holds reloads, grenade ready, plants and defuses. The Zoom row (purple) holds zooms and scopes, read from the recording once (a zoom lasts until the player goes idle, reloads or swaps, and shots keep it, as in the game); after that it is its own row, so a shot, a reload or a weapon swap never moves or ends it and its ends go anywhere. The Extension row holds a weapon's right-click mode (MK23 and MP5K silencer, HK45 Dual crossed pistols, K201 launcher, DualMag magazine flip). Right-click empty space to add any of them (or double-click a row); a heavy attack, a zoom or an extension goes in only where the weapon in hand has it (a zoom on any gun without an extension; on a grenade it does nothing). Blocks (Blender's dope sheet): click a block to pick it (Shift adds; picked blocks show their end grips, Delete removes them), drag a block to move it (it keeps its length; a burst takes its hits and kill, a death its kill-feed line and animation), drag its ends to retime it (a block too small to grab inside grips just outside its ends), Alt + drag to copy. Each block is its own: a shot (moved, resized, or keyed by Hit, Kill or Burst) never changes a reload or a zoom it overlaps or leaves: over a reload it still flashes and sounds while the reload plays on, and a shot on the frame a reload ends plays in full, gun and arms together. A reload block shorter than the weapon's reload ends where the block does, in first and third person alike. With several blocks and keys picked, dragging any of them moves them all together, as one undo step; dragging an end of a picked block moves the same end of every picked block by as much. Key rows' diamonds retime on their own (the key's other channels stay put); Alt + drag the first or last picked key to stretch the pick about the other end, and Alt + ← / → nudges the picked keys and blocks a frame at the render fps (Shift: ten); double-click keys there, right-click sets the blend or deletes. Only the rows the player uses show, and the Weapon row always does (a bot that never swaps can still be given another gun): right-click empty space to add a key or a block, and right-click a block to edit it: a Weapon block picks its weapon (the player's own first; **Other weapon…** opens a picker with every weapon's icon and its right-click mode, a search field (↑ ↓ and Enter pick) and slot filters), splits it at the cursor (**Add swap**: the new block holds the player's next gun, to change from its own menu), or removes its swap, an Action block picks reload, grenade ready, plant or defuse,  a death picks its animation, and any block can be deleted. Helmet off shows only on a player wearing a head item or beret (there is nothing else to knock off). There is no climb row: the game has no climbing animation, a climber plays its walk. A move shifts the block's own keys and leaves none behind; with snapping on (the magnet), a block's ends catch a key, kill, node, marker or the in / out point within a few pixels; snapping off leaves them where you drop them, and so does Alt on a key drag; an Alt + drag copy still snaps. A double-click or a weapon's **Add swap** snaps the same way, and the dope sheet says what a drag caught. Ctrl + ← / → steps key to key (the selected player's, else anyone's). Each weapon swap plays the draw animation, so moving a Weapon block's end moves it. Kills sit on the ruler, and dragging along the ruler scrubs the playhead. On the Camera lane, dolly nodes pick like keys: click, Shift + click for more, drag over empty space to box-pick. A drag retimes every picked one together, Delete removes them, and a handle drag or a field change on the selected node moves, turns or changes every picked node by as much.
- **Blood.** A hit's blood (the spray and the marks on the wall and floor behind) is kept on the victim's body where the recording hit it, so it stays on a player you move, turn or retime.
- **Panel sizes.** Pull the top edge of the timeline up to make it, the dope sheet's rows and the graph taller, and drag the side panel's left edge to widen it; both are kept for the next visit, and a double-click on an edge puts it back.
- **Graph editor.** **Graph** (G) swaps the rows for the selected player's X, Y, Z, yaw, pitch and health curves (the button is off until a player with keys is selected). Every key is a handle (dots where they crowd: zoom in to grab one). Drag keys freely to change and retime them (only the picked curves' channels move: a key picked on a dope-sheet row is picked on every curve of that row, so a Position pick moves X, Y and Z; passing other keys overwrites none); each direction starts after 4 px, so a straight drag stays straight, and Shift holds the drag to its larger direction, as in After Effects. A pick is a key on one curve: Shift + click picks several, on any curves (X and Health together, say), and a drag moves them all, in time by the same amount and up or down by the same height on screen, each in its own units; drag over empty space to box-pick the shown curves' keys (Shift adds); a click on empty space lets them all go. With the magnet on, a retimed key snaps to the shown curves' keys, dolly nodes, markers and kills (Alt moves freely); a dope-sheet key drag snaps the same way, to the keys it is not moving.
- **Viewport.** The selected player shows its motion path with a ghost every half second (height, stance, aim). A hidden player can still be clicked where it stands.
- **Timeline.** M drops a named marker (click to jump, double-click to rename, right-click to delete). With the magnet on, the playhead snaps to dolly nodes, markers, the selected player's keys and kills.
- **Saving.** Ctrl + Z / Ctrl + Shift + Z undo and redo everything (names, models and hats too; an edit that changed nothing leaves no step) and say what they took back, and bring back what was selected with it (players, picked keys and blocks, dolly nodes), as Blender does. **Save changes** writes the keys, made and edited players, dolly tracking and markers into the demo (a scene saves as demo version 2); the campath and the in / out range are only for the open theater and are never saved (an older demo's saved campath is ignored); closing the tab with unsaved changes asks first.


## Admin panel

http://localhost:8090/admin edits accounts. Only from this machine.

## Postgres without Docker

Set `PB_PG_BIN` to a Postgres 16 `bin` folder and `dev:all` runs it itself, with its data in `db/pgdata/` (or `PB_PG_DATA`).

## Environment variables

The server reads `server/.env.local` (if it exists) and then the environment variables. An environment variable wins over the file. All of them are optional. The full list with comments is in `server/.env.example`.

| Variable | Default | Purpose |
|---|---|---|
| `PB_DB_HOST` | `127.0.0.1` | Postgres host. |
| `PB_DB_PORT` | `5433` | Postgres port. Must match the port published by Docker. |
| `PB_DB_NAME` | `pb` | Database name. |
| `PB_DB_USER` / `PB_DB_PASS` | `postgres` / `postgres` | User and password. For local use only. |
| `PB_DB_URL` | empty | Full URL (`postgres://user:password@host:port/database`). Replaces host, port, name, user and password. |
| `PB_DB_SSL` / `PB_DB_SSL_STRICT` | `0` / `0` | `1` turns on TLS to Postgres (hosted databases). `PB_DB_SSL_STRICT=1` also checks the certificate. |
| `PB_WEB_PORT` | `8090` | Port of the web front (`/tcp`, `/signal`, `/api`, `/health`). |
| `PB_ADVERTISE_HOST` | empty | Host that the server list sends to the client. Empty uses the database host (`127.0.0.1`). Set your LAN IP if another machine will play. |
| `TURN_URLS` / `TURN_USERNAME` / `TURN_CREDENTIAL` | empty | TURN server for P2P matches behind a strict NAT. Without it, the project uses only public STUN. |

To change the Postgres port, change it in both places: `PB_DB_PORT` in the Docker environment (`dev:all` runs the compose file from `db/`, so use a `db/.env` file or a shell variable) and `PB_DB_PORT` in `server/.env.local`.

Development variables used by the scripts (you do not need to set them):

- `PB_TOOLS`: path to `pb-extract-tools`. Default: the sibling folder `../pb-extract-tools`.
- `PB_CLIENTS`: folder that contains `PBCross`. Default: `Clients/` at the root of the repository.
- `PB_PG_BIN` / `PB_PG_DATA`: local Postgres instead of Docker (see [Postgres without Docker](#postgres-without-docker)).

## Common problems

- **Port in use** (8000, 8090, 39290-39293 or 5433). Run `npm run status` to see who uses it. `dev:all` stops old processes of this repository. If the port belongs to another program, it stops and warns you: close that program or change the port.
- **`docker compose failed`**. Docker is not running. Open Docker Desktop, wait for it to start, and run `npm run dev:all` again.
- **Postgres does not start on 5433** because another database uses the port. Change `PB_DB_PORT` (see above).
- **`pbx doctor` does not find Point Blank Cross**. The folder has another name or is outside `Clients/`. Rename it to `PBCross` or set `PB_CLIENTS`.
- **The game opens with empty screens or 404 files**. An export step failed or was skipped. Check the `pbx` summary and run again with `--from`.
- **`ffmpeg` missing or `ffmpeg-static` without a binary** (asset export). The package downloads the binary during `npm --prefix ../pb-extract-tools install`. If the download failed (network or proxy), run that install again.
- **"Rendering needs ffmpeg"** in the theater. Install ffmpeg so that `ffmpeg -version` works in a new terminal, then restart `dev:all`.
- **`ERR_UNKNOWN_FILE_EXTENSION` with `.ts`**. Your Node is older than 22.18. Update it.
- **`node-datachannel` fails to install**. It is a native module, used by the P2P tests. Check your Node version and the system build tools.

## Tests

```sh
npm run typecheck            # client types
npm --prefix server run typecheck  # server types
npm --prefix server test           # server tests (some need Postgres running)
npm run test:net             # client protocol tests
npm run test:p2p             # P2P match with a real server (starts test servers)
```

The smoke scripts in `scripts/dev/` and `src/**/dev/` import client code. Some of them need the generated assets.

## Repository layout

| Path | What it is |
|---|---|
| `package.json`, `index.html`, `vite.config.ts`, `tsconfig.json` | client: dependencies, scripts (`dev:all`, `pbx`, `status`, `test:net`) and build |
| `src/` | client: game, weapons, lobby, HUD, network, P2P host |
| `public/` | static files of the client. `public/assets/` is generated by `pbx` (git-ignored) |
| `scripts/` | `dev-all.mjs` (supervisor), `pbx.mjs` (starts the exporter), `mvm-server.ts` (theater files and render on the dev server), smoke scripts |
| `src/mvm/` | movie theater: demo recording and playback, campaths, looks, depth of field, render |
| `mvm/` | your demos, looks and movies (git-ignored) |
| `server/` | server (its own project): `src/` (Auth and Game TCP, WebSocket web front, `/api` and `/admin`, Postgres), `test/`, `tools/`, `package.json` |
| `server/runtime/` | configuration and data the server reads (`Config/`, `Data/`). Game data, see the legal notice |
| `server/.env.example` | template of the server environment variables |
| `db/` | `docker-compose.yml` (Postgres only) and `init/001_init.sql` (schema and game data, created on the first start of the volume) |
| `docs/ARCHITECTURE.md` | overview: client, server, database and P2P |

## Ports

| Port | What it is |
|---|---|
| 8000 | game (Vite, in development) |
| 8090 | web front: `/tcp` and `/signal` (WebSocket), `/api/register`, `/api/login`, `/health`, `/admin` (HTTP) |
| 39290 | Auth (client TCP protocol) |
| 39291-39293 | Game, one per channel (TCP) |
| 5433 | Postgres (Docker or local, `127.0.0.1` only) |

## Other clients

The tools and the game were built and tested against Point Blank Cross. Other Point Blank clients use the same i3Engine formats, so they can be supported by adapting the tools in `pb-extract-tools` and the game code. AI coding assistants can help a lot with this: point them at this README, the `pbx` exporter commands, the pack formats and your client folder.

Cross is the base: `public/assets/`, the database seed and the game hold Point Blank Cross only. Content from another client is a theater mod (next section).

## Theater mods

A mod is a folder in `mvm/mods/<id>/` (git-ignored, like the rest of `mvm/`). How to make one: [docs/MODS.md](docs/MODS.md). Mods load only in the theater page (`?theater`, F3 in the lobby) and its bot matches; the login screen, lobby and online matches never load them. The login screen's MODS button (dev server) is the load order, as resource packs: Available and Selected lists, the top selected mod winning over the ones below it, with each mod's conflicts listed. The order is saved in `mvm/mods/load-order.json`; a new mod folder starts unselected.

```
mvm/mods/<id>/
  mod.json            { "name", "version", "author", "description" }
  assets/...          same layout as public/assets/: chars/, weapons/, maps/, equip/, ui/, sfx/ ...
  mod.js              optional: export default (api) => { ... }
```

The dev server (`scripts/mods.ts`) lays the selected mods over `public/assets/`, the bottom of the list first, so the top one wins. Nothing in the game knows a mod or a content type:

- a `.json` file is merged: the base copy, then each mod's (`scripts/modMerge.ts`). Objects merge key by key; arrays whose elements all have an `id` (else `itemId`, `name`, `key`), unique in each array, merge entry by entry; any other array gains the mod's new elements, unless the mod writes `{ "$replace": [...] }` to replace it whole (a position vector, a spawn list); a mod's scalar wins, and nothing a mod leaves out is deleted. A mod JSON file that doesn't parse is left out with a warning. So a mod's `chars/index.json` lists only its own characters, and a partial entry (`{ "id": "ak47", "name": "..." }`) changes one field of a base entry;
- a `<name>.patch.glb` file is merged into the `<name>.glb` below it (`scripts/glbPatch.ts`): its animations, materials and meshes replace the base's of the same name or are added, its nodes set their transforms on the base nodes of the same name. Patches stack bottom to top over the highest whole copy of the file. `npm run mod:patch -- <id>` turns a mod's edited whole GLB copies into patches;
- any other file: the highest mod that has it, else the base. A mod file at a base path replaces it in the theater (a reskin).

Index entries point at files the usual way (`model: "x/model.glb"`), so a mod's entry can use its own files or the base's.

`mod.js` runs in your browser with the page's rights: install only mods you trust. It gets `{ mod, url(path), onGame(cb) }`; `onGame` is called with each Game the theater starts. The Game is the port's own object, with no stable API.

Bot match (demo browser): an offline match with bots on any map, mods included, with every weapon in the respawn menu (T). It is recorded as a demo like any match. Bots build their navigation graph when the map has no baked one (seconds to a few minutes on big maps).

### A mod from another client

`pbx` exports a client as a mod: the content steps read Cross and that client, then everything equal to `public/assets/` is removed, so the mod holds what that client adds or changes. Export Cross first:

```sh
npm run pbx -- export all --client cross              # public/assets/
npm run pbx -- export all --client v324 --mod pb324   # mvm/mods/pb324/ (Point Blank V3.24 in Clients/PB V3.24)
```

The second run writes the full merged content to a staging folder (`.pbx/extracted/mods/<id>/`, about as large as the base export), then writes the mod from it: what V3.24 adds, and what it changes. A file both clients have that differs, such as V3.24's version of an animation set, ships whole as V3.24 has it and replaces Cross's while the mod is on; JSON files keep only their new and changed values. A rerun replaces only the files the previous run wrote: files you add to the mod folder yourself stay. A new mod starts unselected: add it in the MODS panel.

## License

The code of this project: MIT, see [LICENSE](LICENSE). Point Blank, its assets, protocol and game data: Zepetto, outside the MIT license (see the notice at the top).
