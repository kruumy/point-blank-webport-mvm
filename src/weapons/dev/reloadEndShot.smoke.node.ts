// Node smoke test: a shot on the frame a reload or draw ends keeps the gun's Fire clip (bug: the reload's end sent the
// gun back to Idle under the arms' shot and bolt cycle, so the rifle twisted out of the hands), and a reload cut short ends.
//   npx esbuild src/weapons/dev/reloadEndShot.smoke.node.ts --bundle --platform=node --format=esm --outfile=<tmp>/res.mjs && node <tmp>/res.mjs
import * as THREE from "three";
import { WeaponAnimator, type WeaponAnimSet } from "../weaponAnim";

let fails = 0;
const check = (name: string, ok: boolean, info = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${info ? "  " + info : ""}`);
};

const clip = (name: string, dur: number) => ({ clip: new THREE.AnimationClip(name, dur, []), dur });
const set: WeaponAnimSet = { id: "smoke", ai: "smoke", states: { Idle: clip("idle", 1), LoadMag: clip("loadmag", 3), Fire: clip("fire", 0.5), Change: clip("change", 1) } };
const anim = (view: "1pv" | "3pv") => new WeaponAnimator(new THREE.Object3D(), set, view);

// first person: the viewmodel drives the reload, then a shot lands on its last frame
let a = anim("1pv");
a.drive("reload");
a.setTime(2.9);
check("1pv: a driven reload runs", a.current === "loadmag" && a.driving);
a.fire();
check("1pv: the shot replaces it and plays in real time", a.current === "fire" && !a.driving);
a.endDriven(); // the reload's end, the same frame
check("1pv: the reload's end leaves the shot playing", a.current === "fire", a.current);
a.update(0.2);
check("1pv: the shot runs on", a.current === "fire");
a.update(0.4);
check("1pv: and ends by itself", a.current === "", a.current);

// a draw ending under a shot behaves the same; a draw alone goes back to Idle
a = anim("1pv");
a.drive("change");
a.fire();
a.endDriven();
check("1pv: the draw's end leaves the shot playing", a.current === "fire", a.current);
a = anim("1pv");
a.drive("reload");
a.endDriven();
check("1pv: a reload that ends alone goes back to Idle", a.current === "", a.current);

// third person: the reload plays in real time over ReloadTime; a theater block that ends sooner cuts it
a = anim("3pv");
a.play("reload", 3);
a.update(1);
a.endReload();
check("3pv: a reload cut short ends", a.current === "", a.current);
a.play("reload", 3);
a.fire();
a.endReload();
check("3pv: the reload's end leaves a shot playing", a.current === "fire", a.current);

console.log(fails ? `\n${fails} FAILED` : "\nall ok");
process.exit(fails ? 1 : 0);
