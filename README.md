# Point Blank web port

Point Blank in the browser, with a movie theater for making videos from your matches.
The client is TypeScript and three.js, the server speaks the original binary protocol, and matches run peer-to-peer.

A fork of [jgenoss/point-blank-webport](https://github.com/jgenoss/point-blank-webport) that adds the theater, mods, an admin panel and Postgres without Docker.

## Features

- **Online play:** lobby, rooms, shop, clans and missions, with Deathmatch, Bomb Mission, Sabotage, Defence, HeadHunter, Chaos and bot rooms.
- **Theater:** every match is recorded. Play it back with free and dolly cameras, animate players with keyframes, change the lighting, and render to ProRes.
- **Mods:** add maps, characters, weapons and animations to the theater, or load another Point Blank client's.

## Quick start

You need Node.js 22.18+, Docker, and your own copy of the Point Blank Cross client. Game assets are not included: you extract them from your client.

```sh
git clone https://github.com/kruumy/point-blank-webport-mvm point-blank-webport
git clone https://github.com/kruumy/pb-extract-tools-public pb-extract-tools
cd point-blank-webport
npm install
npm --prefix server install
npm --prefix ../pb-extract-tools install
```

Copy your client to `Clients/PBCross/`, then:

```sh
npm run extract            # export the game assets (about 5 GB)
npm run navgraph -- --all  # bake the bots' navigation
npm run dev:all            # start everything
```

Open http://localhost:8000 and create an account. Press **F3** in the lobby for the theater.

## More

- [Setup](docs/SETUP.md): configuration, Postgres without Docker, ports, tests, troubleshooting
- [Theater](docs/THEATER.md): cameras, scene editing, rendering
- [Making a mod](docs/MODS.md)
- [Architecture](docs/ARCHITECTURE.md)

## Legal

The code is under the [MIT License](LICENSE). Game assets are not included: you extract them from your own client into `public/assets/`, and you shouldn't share them.

The server still needs some original game data to run, in `server/runtime/`, `db/init/` and the item name list in `src/lobby/state/data/`. That data, and Point Blank itself, belong to Zepetto and are not covered by the MIT license. This project is not affiliated with Zepetto.
