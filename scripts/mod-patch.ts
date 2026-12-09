// [RECRIADO] npm run mod:patch -- <mod id> [--write]: turns a theater mod's whole GLB copies of base files into patches
// (scripts/glbPatch.ts diffGlb) holding only the animations, materials, meshes and node transforms that differ from the
// base, so the mod stops hiding everything else in those files from the mods below it. Edit a copy of the base GLB in
// mvm/mods/<id>/assets/, then run this. Without --write it only lists what it would do. A copy a patch cannot describe
// (its node tree differs) stays whole.
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { diffGlb, readGlb, writeGlb } from "./glbPatch.ts";

const [id, ...flags] = process.argv.slice(2);
const write = flags.includes("--write");
if (!id || !/^[\w][\w.-]{0,63}$/.test(id) || flags.some((f) => f !== "--write")) {
  console.error("usage: npm run mod:patch -- <mod id> [--write]");
  process.exit(2);
}
const assets = resolve("mvm/mods", id, "assets"), base = resolve("public/assets");
if (!existsSync(assets)) { console.error(`no mod assets at ${assets}`); process.exit(1); }

const glbs = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? glbs(join(dir, e.name)) : e.isFile() && /\.glb$/i.test(e.name) && !/\.patch\.glb$/i.test(e.name) ? [join(dir, e.name)] : []);

let patched = 0;
for (const file of glbs(assets)) {
  const rel = relative(assets, file), baseFile = join(base, rel);
  if (!existsSync(baseFile)) continue; // a new file: nothing below it to patch
  const full = readFileSync(file), patch = diffGlb(readGlb(readFileSync(baseFile)), readGlb(full));
  if (!patch) { console.log(`whole  ${rel}  (equal to the base, or not describable as a patch)`); continue; }
  const bytes = writeGlb(patch), to = file.replace(/\.glb$/i, ".patch.glb");
  console.log(`patch  ${rel}  ${full.length} -> ${bytes.length} bytes: ${(patch.json.animations ?? []).length} animations, ${(patch.json.materials ?? []).length} materials, ${(patch.json.meshes ?? []).length} meshes`);
  if (write) { writeFileSync(to, bytes); rmSync(file); }
  patched++;
}
console.log(write ? `${patched} written` : `${patched} to write: run again with --write (it removes each whole copy it patches)`);
