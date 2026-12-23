/**
 * [RECRIADO] Game.recoilView: the share of the recoil that turns the view, for one axis. The share may change while the recoil
 * is up, so the way back returns what was really added, not the new share of it: the view always ends where it was.
 */
export class RecoilShare {
  /** the weapon's whole recoil now, and the part of it that is in the view */
  private full = 0;
  private shown = 0;

  /** the recoil changes by `d`: how far the view turns */
  add(d: number, share: number): number {
    const from = this.full, to = from + d, was = this.shown;
    if (from * to <= 0) this.shown = to * share; // from rest, back to rest, or over to the other side
    else if (Math.abs(to) < Math.abs(from)) this.shown *= to / from; // recovers
    else this.shown += d * share; // kicks
    this.full = Math.abs(to) < 1e-12 ? 0 : to;
    return this.shown - was;
  }
}
