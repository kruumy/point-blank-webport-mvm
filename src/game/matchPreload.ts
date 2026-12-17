// Match preload: every asset a match or a demo can show or play, loaded and decoded into the shared caches before its first
// frame, so the first shot / reload / swap / impact / casing of each kind does not come late.
import * as THREE from "three";
import { CurrentMap } from "../config";
import { WeaponDb } from "../weapons/data";
import { SfxCatalog } from "../weapons/audio";
import { fxUrl, loadWeaponFx, sightInfo } from "../weapons/sights";
import { preloadFx } from "../weapons/effects";
import { createWeaponModel } from "../weapons/worldModel";
import { loadWeaponAnimSet } from "../weapons/weaponAnim";
import { preloadViewmodel, setViewmodelChara } from "../weapons/viewmodel";
import type { LoadoutIds, WeaponDef } from "../weapons/types";
import { applyPbCharaLighting, createPbMtl, disposePbMtl } from "../render/pbLighting";
import { animSkelFor, createCharVisual, preloadChara, preloadCharacters, type CharVisual } from "./charModel";
import { preloadHeadgear } from "./charEquip";
import { preloadWeaponAnim3pv } from "./charAnimLib";
import { upperClassOf } from "./charAnim";
import { preloadCharSfx } from "./charSfx";
import { preloadHudArt } from "./pbHud/PbHud";
import { preloadAmbient } from "./audio3d";
import { loadCharaHp } from "../gameplay/charaHp";
import { currentMapProps, propSoundFiles } from "./mapProps";
import { BOT_WEAPON } from "./weaponAdapter";
import type { Team } from "./types";

const W = "/assets/weapons";

export interface MatchSet {
  /** the player's first weapons (a missing slot = the weapons.json default); null = a demo, no local weapons */
  loadout: Partial<LoadoutIds> | null;
  /** the player's character itemId; omitted = the team default */
  chara?: number;
}

/** held so the scope textures stay decoded until the first zoom draws them */
const scopeArt: HTMLImageElement[] = [];
/** ScopeOverlay draws the HUD texture of the weapon (an Image on the first zoom): decode the ones of the match's scoped weapons now */
function preloadScopes(defs: WeaponDef[]): Promise<void> {
  const urls = new Set<string>();
  for (const d of defs) { const hud = sightInfo(d.id)?.hud; if (hud) urls.add(fxUrl(hud)); }
  return Promise.all([...urls].map((u) => new Promise<void>((ok) => {
    const i = new Image();
    i.onload = i.onerror = () => ok();
    i.src = u;
    scopeArt.push(i);
  }))).then(() => {});
}

/** Objects for the shader / texture warm-up (render/warmup.ts warmScene); dispose() after it. */
export interface WarmSet {
  objects: THREE.Object3D[];
  dispose(): void;
}

/** Loads `set` into the shared caches (sounds decoded, models parsed, textures decoded). Never rejects: a missing file is skipped. */
export async function preloadMatch(set: MatchSet): Promise<WarmSet> {
  const t0 = performance.now();
  const db = new WeaponDb();
  const sfx = new SfxCatalog(W);
  setViewmodelChara(set.chara, 0); // the arms preloadViewmodel loads (Game.create sets the same pair again)
  await Promise.all([
    db.load("/assets/cross/weapons/weapons.json").catch((e) => console.warn("[preload] weapons.json", e)),
    sfx.load().catch((e) => console.warn("[preload] sfx index", e)),
    loadWeaponFx(W),
    preloadCharacters(),
  ]);
  const defOf = (id: number) => (id > 0 ? db.def(id) : undefined);
  const slots: Partial<LoadoutIds> = { ...db.defaultLoadout, ...set.loadout };
  const local = set.loadout ? [slots.primary, slots.secondary, slots.melee, slots.grenade, slots.special].filter((id) => id !== undefined) : [];
  // the default knife too: a Ballistic Knife out of blades turns into it (WeaponSystem dropBallistic)
  const ids = [...new Set([...local, BOT_WEAPON.id, db.defaultLoadout.melee ?? 0])];
  const defs = ids.map(defOf).filter((d): d is WeaponDef => !!d);
  const localDefs = local.map(defOf).filter((d): d is WeaponDef => !!d);

  const mtl = createPbMtl();
  const objects: THREE.Object3D[] = [];
  const visuals: CharVisual[] = [];
  const ais: string[] = [];
  const pb = (o: THREE.Object3D) => { applyPbCharaLighting(o, mtl); objects.push(o); };
  const models = Promise.all(defs.map(async (d) => {
    const grenade = d.family === "GRENADE";
    // hand / 3PV model; a throwable also its projectile (C5: the brick that flies, worldModel projectile)
    const [inst, thrown] = await Promise.all([
      createWeaponModel(d.id, d.family, { grenade }).catch(() => null),
      grenade ? createWeaponModel(d.id, d.family, { grenade, projectile: true }).catch(() => null) : null,
    ]);
    if (inst) pb(inst.object);
    if (thrown && thrown.entry !== inst?.entry) pb(thrown.object);
    const anims = inst ? await loadWeaponAnimSet(inst.entry.id) : null; // the weapon's own clips (1PV / 3PV animator)
    if (anims) ais.push(anims.ai);
  }));
  const charas = [{ itemId: set.chara ?? null, team: 0 as Team }, { itemId: null, team: 0 as Team }, { itemId: null, team: 1 as Team }];
  // the map's breakable props (buildRealLevel ran before): their break effect + sound, played by Game.propBroken
  const breakFx = new Set<string>(), breakSnd = new Set<string>();
  for (const p of currentMapProps()?.props ?? []) {
    for (const s of propSoundFiles(p.def)) breakSnd.add(`objects/${s}`); // break + the intact state's ambient loops (Game.onAmbient)
    if (!p.def.breakable) continue;
    for (const n of p.def.breakEffects ?? []) breakFx.add(n);
  }
  const skels = new Set<string>();
  for (const c of charas) skels.add(animSkelFor(c.itemId, c.team));
  await Promise.all([
    models.then(() => sfx.preloadMatch(defs, ais)),
    ...charas.map(async (c) => {
      const name = await preloadChara(c.itemId, c.team);
      if (name) for (const g of await preloadHeadgear(name, null)) pb(g.clone(true));
    }),
    preloadCharSfx(),
    preloadAmbient("/assets", CurrentMap),
    preloadHudArt(ids, CurrentMap),
    preloadScopes(defs),
    preloadViewmodel(localDefs),
    // 3PV clips of each skeleton family present (female bundle only when a female character is in the match)
    ...[...skels].flatMap((skel) => defs.map((d) => preloadWeaponAnim3pv(d.id, upperClassOf(d.family), skel))),
    preloadFx(defs, breakFx).then((o) => { objects.push(...o); }),
    sfx.preloadFiles(breakSnd),
    loadCharaHp(),
  ]);
  // one visual per character model of the match (skinned PB shader + its textures)
  const seen = new Set<string | null>();
  for (const c of charas) {
    const v = createCharVisual(c.team, { itemId: c.itemId ?? undefined });
    if (seen.has(v.charaName)) { v.dispose(); continue; }
    seen.add(v.charaName);
    visuals.push(v);
    objects.push(v.root);
  }
  console.info(`[preload] ${defs.length} weapons, ${visuals.length} characters: ${Math.round(performance.now() - t0)} ms`);
  return {
    objects,
    dispose() {
      for (const v of visuals) v.dispose();
      disposePbMtl(mtl);
    },
  };
}
