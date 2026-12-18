# Point Blank Theater

Record bot matches, build scenes and render cinematics with Point Blank's maps, characters and weapons. It runs on your own machine, in the browser: no account, server or database.

Based on [jgenoss/point-blank-webport](https://github.com/jgenoss/point-blank-webport).

- **Bot matches:** play a Deathmatch against bots on any map. Every match is recorded.
- **[Theater](docs/THEATER.md):** play a demo back with free and dolly cameras, animate players with keyframes, change the lighting, and render to ProRes.
- **[Mods](docs/MODS.md):** add maps, characters, weapons and animations, or load another Point Blank client's.

## Setup

You need [Node.js](https://nodejs.org) 22.18 or newer, your own copy of the Point Blank Cross client, and ffmpeg 6 or newer with libvorbis on `PATH` or in `FFMPEG` (the extract converts the sounds with it, and the theater renders movies with it).

```sh
git clone https://github.com/kruumy/point-blank-webport-mvm point-blank-webport
git clone https://github.com/kruumy/pb-extract-tools-public pb-extract-tools
npm --prefix pb-extract-tools install
cd point-blank-webport
npm install
```

Copy your client to `Clients/PBCross/`, with `PointBlank.exe` directly in it, then export its assets once:

```sh
npm run extract            # into public/assets, which must be empty (about 5 GB)
npm run navgraph -- --all  # the bots' navigation; without it they build it when a match loads
```

`PB_TOOLS` points `extract` at a `pb-extract-tools` folder that isn't beside this one.

## Run

```sh
npm run dev
```

Open http://localhost:8000. The server only answers this machine. After changing code, reload the page. Restart the server after extracting.

Demos, scenes, looks, mods and movies are in `mvm/`.

## Troubleshooting

| Problem | Fix |
|---|---|
| `client has no "..."` for every extract step | `PointBlank.exe` must be directly in `Clients/PBCross/` |
| Missing models, sounds or 404s | an extract step failed, or the assets are older than the code: extract again into an empty `public/assets/` and check the table at the end |
| "Rendering needs ffmpeg" | install ffmpeg so `ffmpeg -version` works in a new terminal, then restart the server |
| `ERR_UNKNOWN_FILE_EXTENSION` with `.ts` | update Node to 22.18 or newer |

## Legal

The code is under the [MIT License](LICENSE). Game assets are not included: you extract them from your own client, and you shouldn't share them.

`extract-data/` holds original server data the extractor needs. That data, and Point Blank itself, belong to Zepetto and are not covered by the MIT license. This project is not affiliated with Zepetto.
