# CLAUDE.md — point-blank-webport

A browser port of Point Blank (Point Blank Cross client). Client: TypeScript, Vite, three.js, Rapier. Server (`server/`): Node + TypeScript + Postgres; it speaks the original binary protocol. Matches run peer-to-peer (WebRTC). Read `README.md` for setup and `docs/ARCHITECTURE.md` for the overview.

Game assets and the game client are not in this repository. They belong to Zepetto. The code is MIT.

## Layout

| Path | What it is |
|---|---|
| `src/` | client: game, weapons, lobby, HUD, network, P2P host |
| `public/` | static client files. `public/assets/` is written by `npm run extract` (git-ignored) |
| `server/src/` | server: Auth and Game TCP, WebSocket web front and `/api`, Postgres |
| `server/runtime/` | server configuration and game data it reads (`Config/`, `Data/`) |
| `server/test/` | server tests and the live smoke script |
| `db/` | `docker-compose.yml` (Postgres 16 only) |
| `db/init/001_init.sql` | schema and game data, loaded on the first start of an empty volume |
| `scripts/` | `dev-all.mjs` (dev supervisor), `extract.mjs` (runs the extractor), `bake-navgraph.mjs` (bot navigation graphs), `dev/` smoke scripts |
| `Clients/PBCross/` | your client copy. Git-ignored, never committed |

## Run

```sh
npm install && npm --prefix server install
npm run dev:all          # Postgres (Docker) + server (8090, 39290-39293) + Vite (8000)
npm run dev:all:nowatch  # same, without reload on src/ edits
npm run status           # which process holds each port, and whether it belongs to this repo
```

Open http://localhost:8000. `dev:all` needs Docker running. Its supervisor waits for Postgres (`pg_isready` inside the container) before it starts the server.

## Test

```sh
npm run typecheck                    # client types (tsc --noEmit)
npm --prefix server run typecheck    # server types
npm --prefix server test             # server tests; some need Postgres running
npm run test:net                     # client protocol tests
npm run test:p2p                     # P2P match with real test servers
node --test scripts/test/modMerge.test.ts  # theater mod JSON merge
node --test scripts/test/glbPatch.test.ts  # theater mod GLB patches
node --test scripts/test/mods.test.ts      # theater mod conflict claims
node --test scripts/test/frameDelta.test.ts  # theater render frame deltas
node --test scripts/test/aeCamera.test.ts    # theater render's After Effects camera
node --test scripts/test/lookFile.test.ts    # theater look files (depth of field included)
node --test scripts/test/renderFrames.test.ts  # theater render's frame queue into ffmpeg (needs ffmpeg)
```

Smoke scripts in `scripts/dev/` and `src/**/dev/` import client code. Some need the generated assets. `npm run build` runs the typecheck first.

## Assets come from pb-extract-tools

`public/assets/` comes from `pb-extract-tools` (sibling folder, or `PB_TOOLS`), game data tables included (`public/assets/data/*.json`, loaded by `src/gameData.ts` before any screen; node tests read them through `src/test/gameDataNode.ts`, `PB_ASSETS` overriding the folder):

```sh
npm run extract              # pbx extract Clients/PBCross public/assets --server . (public/assets must be empty)
npm run navgraph -- --all    # bots' navigation graphs from the extracted maps
```

A full extract takes about 2.5 minutes for the Cross client and about 5 GB of `public/assets/`. The extractor keeps no cache or state. Do not edit extracted files by hand: change the extractor and extract again.

## Fidelity

- **Values come from the original client.** Take numbers, names, ids and layouts from the client executable, its PEF tables or its packs. Do not guess them.
- **Mark unproven code.** Code that is inferred and not yet confirmed in the client gets a comment `[INFERIDO]`.
- **Mark hand-made code.** Code or data rebuilt by hand, without a source, gets `[RECRIADO]`.
- **No placeholder art.** Do not ship stand-in sprites, models or sounds. Export the real asset, or leave the feature out until it exists.

## Theater mods

- **Cross is the base.** `public/assets/` (its `data/` tables included), `db/init/001_init.sql` and every game screen stay Point Blank Cross only. Content from other clients, or anything made up, is a mod in `mvm/mods/<id>/` (README "Theater mods").
- **Never edit `public/assets/`.** Only `npm run extract` and `npm run navgraph` write it. Make every change or addition to it (a replaced animation, a reskin, a tweaked value, a new file) as a mod in `mvm/mods/<id>/assets/`, never by hand or by a script that rewrites base files.
- **No mod-specific code.** The overlay (`scripts/mods.ts`, `scripts/modMerge.ts`, `scripts/glbPatch.ts`) and the page half (`src/mods.ts`) know no mod and no content type. A mod that needs behaviour brings its own `mod.js`.
- **Mods stay in the theater page.** Only `?theater` calls `enableMods()`; other pages must never load a mod file.
- `scripts/modMerge.ts` has a twin in pb-extract-tools (`lib/mod-json.mjs`, `pbx extract --mod` prune). Change both together, with the same test vectors.
- **Patch, don't replace.** A hand-made mod changes only what it means to: JSON holds just its values, and a GLB change ships as `<name>.patch.glb` (`npm run mod:patch -- <id>`). A whole file at a base path hides everything in it from the mods below; it is for client exports such as pb324, which ship that client's files as they are.

## Paths

- **No absolute paths in what is shared.** Committed code, config and generated files never hardcode a machine path: build each one at runtime from the script's own folder, the config's folder, the working folder or an env var (such as `WINDIR`), so a copied repo runs without edits. Machine-local, git-ignored files (logs) may store absolute paths.

## Git and secrets

- **Never commit** game files, client copies, `public/assets/`, `out/`, logs, or database files. They are git-ignored; keep it that way.
- **Never commit secrets.** `server/.env.local`, `.env*` (except `.env.example`), tokens, passwords and TURN credentials stay local. Put new settings in `server/.env.example` with a comment.
- **`server/runtime/Config/` and `server/runtime/Data/` are game data** kept as they are, under the same legal notice as the rest of the game files.

## Adapting to other clients

The port was built and tested against Point Blank Cross. Other Point Blank clients use the same i3Engine formats. To support one, run `pbx extract` on it (pb-extract-tools README) and adapt the client code that reads the exported data. AI coding assistants help with this. Point them at this file, `README.md`, the `pbx extract` command and the client folder.
