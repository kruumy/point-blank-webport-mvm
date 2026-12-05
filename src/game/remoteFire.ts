/** [RECRIADO] one shot per trigger edge (a theater Shot block writes the trigger alone) or recorded "fire" edge with the trigger up */
export function firesOn(p: { wasFiring: boolean; firing: boolean; torsoWas: string; torso: string; alive: boolean }): boolean {
  if (!p.alive || p.torso === "plant" || p.wasFiring) return false;
  return p.firing || (p.torso === "fire" && p.torsoWas !== "fire");
}
