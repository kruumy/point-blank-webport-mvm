/** [RECRIADO] a state fires one shot: on the trigger's edge whatever torsoAction holds (a theater Shot block writes the trigger
 *  alone), or on a recorded "fire" edge with the trigger up; a trigger already down has fired. Never dead or planting (as the
 *  held repeat, RemoteActor.update) */
export function firesOn(p: { wasFiring: boolean; firing: boolean; torsoWas: string; torso: string; alive: boolean }): boolean {
  if (!p.alive || p.torso === "plant" || p.wasFiring) return false;
  return p.firing || (p.torso === "fire" && p.torsoWas !== "fire");
}
