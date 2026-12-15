# Setup

The [README](../README.md) has the quick start. This page covers the details.

## Requirements

| Item | Notes |
|---|---|
| Node.js 22.18 or newer | the server runs `.ts` files directly |
| Docker | runs Postgres 16. Not needed with a [local Postgres](#postgres-without-docker) |
| Point Blank Cross client | your own copy, with `PointBlank.exe` and `Pack/` |
| ffmpeg on `PATH` | only to render movies in the theater (`winget install Gyan.FFmpeg` on Windows) |

The two repositories sit side by side:

```
projects-folder/
├── point-blank-webport/
│   └── Clients/PBCross/     your client
└── pb-extract-tools/        the asset exporter (PB_TOOLS points elsewhere)
```

## Assets

`npm run extract` exports `Clients/PBCross` into `public/assets/`, which must be empty: to extract again, move or delete it first. It takes about 2.5 minutes on a 12-core machine. With the client elsewhere, run the exporter yourself:

```sh
node ../pb-extract-tools/pbx.mjs extract <client dir> public/assets --server .
```

`npm run navgraph -- --all` bakes the bots' navigation graphs. Without them, bots build theirs when a match loads, which can take minutes on a big map.

The game's own text and button art are in the language of the client you export.

## Running

| Command | What it does |
|---|---|
| `npm run dev:all` | starts Postgres, the server and Vite. The server restarts when its code or config changes |
| `npm run dev:all:nowatch` | the same, without reloading on changes |
| `npm run status` | shows which process holds each port |

`Ctrl+C` stops everything.

| Port | What it is |
|---|---|
| 8000 | game (Vite) |
| 8090 | web front: WebSockets, account API, admin panel |
| 39290 | Auth (TCP) |
| 39291-39293 | Game, one per channel (TCP) |
| 5433 | Postgres, on `127.0.0.1` only |

## Accounts

The database starts with no accounts: create one on the registration screen. Usernames are 4 to 16 letters, numbers or `_`; passwords are 6 to 64 characters.

http://localhost:8090/admin edits accounts. It only opens from the machine the server runs on.

## Configuration

The defaults work as they are. To change one, copy the template, which explains every setting:

```sh
cp server/.env.example server/.env.local
```

- **Playing from another machine:** set `PB_ADVERTISE_HOST` to your LAN IP.
- **Players who can't connect to a match:** the default is public STUN only, which some NATs block. Set `TURN_URLS`, `TURN_USERNAME` and `TURN_CREDENTIAL`.
- **A server on another machine than the assets:** copy `public/assets/data/missions.json` there too, or it has no missions. `PB_ASSETS` sets the folder.
- **Another Postgres port (Docker):** set `PB_DB_PORT` in both `server/.env.local` and `db/.env`.

## Postgres without Docker

On Windows, set the `PB_PG_BIN` environment variable to a Postgres 16 `bin` folder, and `dev:all` runs it on port 5433. The data goes in `db/pgdata/`, or the folder in `PB_PG_DATA`.

## Resetting the database

This deletes every account, character and progress. The next `npm run dev:all` creates the database again from `db/init/001_init.sql`.

Stop the stack, then with Docker:

```sh
docker compose -p pbwebport -f db/docker-compose.yml down -v
```

With a local Postgres, delete its data folder instead.

## Tests

```sh
npm run typecheck                  # client types
npm run test:net                   # client protocol
npm run test:p2p                   # P2P match with real test servers
npm --prefix server run typecheck  # server types
npm --prefix server test           # server; some tests need the assets or Postgres running
```

## Troubleshooting

| Problem | Fix |
|---|---|
| A port is in use | `npm run status` shows who holds it. `dev:all` stops old processes of this repository, but not other programs |
| `docker compose failed` | start Docker Desktop, wait for it, and run `dev:all` again |
| `client has no "..."` for every step | the client must be at `Clients/PBCross/`, with `PointBlank.exe` directly in it |
| Empty screens or 404s in the game | an extract step failed, or the assets are older than the code. Extract again into an empty `public/assets/` and check the table at the end |
| A warning about `missions.json` or `cursor.cur` | your assets are from an older version, or a step failed. The game still runs: without `cursor.cur` you get the system cursor, with an older `missions.json` mission items last 1 day, and without the file there are no missions. To fix it, update `pb-extract-tools`, extract again into an empty `public/assets/` and restart `dev:all` |
| `ffmpeg` errors while extracting | run `npm --prefix ../pb-extract-tools install` again: it downloads its own ffmpeg |
| "Rendering needs ffmpeg" in the theater | install ffmpeg so `ffmpeg -version` works in a new terminal, then restart `dev:all` |
| `ERR_UNKNOWN_FILE_EXTENSION` with `.ts` | update Node to 22.18 or newer |
| `WebRTC link timeout` | a NAT blocks the connection: set up TURN (see [Configuration](#configuration)) |
