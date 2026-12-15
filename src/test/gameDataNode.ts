// gameData.ts in node tests and smoke scripts: the tables from <assets>/data (npm run extract) instead of fetch. <assets> is
// PB_ASSETS (as in src/game/dev/navLevel.node.ts), else public/assets of the working folder (the repo root), so a smoke script
// bundled elsewhere by esbuild finds them too.
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { loadGameData, loadMatchData, type ReadData } from "../gameData.ts";

const read: ReadData = async (name) => JSON.parse(await readFile(resolve(process.env.PB_ASSETS ?? "public/assets", "data", `${name}.json`), "utf8")) as unknown;
export const nodeGameData = (): Promise<void> => loadGameData(read);
export const nodeMatchData = (): ReturnType<typeof loadMatchData> => loadMatchData(read);
