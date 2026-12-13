// [RECRIADO] theater: the death animation picker's previews. A clay copy of the player poses each death clip in a small
// renderer of its own: a live view of the clip under the pointer, and onion-skin tiles (the fall's poses ghosted, the
// body where it lands solid). The game's materials are left out: they read the match's shadow map and light volume,
// which belong to the theater's renderer.
import * as THREE from "three";
import * as SkeletonUtils from "three/examples/jsm/utils/SkeletonUtils.js";

export const DEATH_ASPECT = 4 / 3;
/** the tiles' ghosts: the clip's fraction and its opacity, the landed pose last and solid */
const GHOSTS: readonly (readonly [number, number])[] = [[0, 0.14], [0.3, 0.22], [0.6, 0.38], [1, 1]];
/** s the live view rests on the landed pose before it plays again */
const HOLD = 0.8;
/** the camera's turn off the body's front and its height (rad): three quarters, a little above */
const AZ = 0.75, EL = 0.32;
const VIEW = new THREE.Vector3(Math.sin(AZ) * Math.cos(EL), Math.sin(EL), Math.cos(AZ) * Math.cos(EL));
/** m: the least a framing reaches around its centre, a standing body's */
const MIN_R = 0.95;

/** a Point Blank death clip's parts: `<Stand|Sit>_Death<dir><kind><take>` (CharAnimator.die); null for any other name */
export function deathParts(clip: string): { sit: boolean; dir: string; kind: string; take: string } | null {
  const m = /^(Stand|Sit)_Death(Front|Back|Left|Right)([ABH])(\d?)$/.exec(clip);
  return m ? { sit: m[1] === "Sit", dir: m[2], kind: ({ A: "Shot", B: "Blast", H: "Headshot" } as Record<string, string>)[m[3]], take: m[4] } : null;
}

/** one renderer for every opening of the picker: a context and its shaders made once, not on each right-click */
let shared: THREE.WebGLRenderer | null = null;
/** the last player's stage: opened again on the same body, its tiles and framings are there already */
let last: DeathPreview | null = null;

/** the picker's preview of `model` (CharVisual.model) with `clips`, running; `w`: the live view's width (css px). Throws without WebGL */
export function deathPreview(model: THREE.Object3D, clips: ReadonlyMap<string, THREE.AnimationClip>, w: number): DeathPreview {
  shared ??= new THREE.WebGLRenderer({ alpha: true, antialias: true });
  shared.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  shared.setSize(w, Math.round(w / DEATH_ASPECT));
  shared.setClearColor(0x000000, 0);
  // the model changes in place (a weapon swapped on its hand, headgear attached late): its meshes are part of the key
  let key = [...clips.keys()].join("|");
  model.traverse((o) => { if ((o as THREE.Mesh).isMesh) key += `|${o.uuid}${o.visible ? "" : "-"}`; });
  if (last?.model !== model || last.key !== key) { last?.drop(); last = new DeathPreview(shared, model, clips, key); }
  last.start();
  return last;
}

/** the theater closed: the stage and the shared renderer let go */
export function disposeDeathPreview(): void {
  last?.drop();
  last = null;
  shared?.dispose();
  shared?.forceContextLoss(); // dispose() alone keeps the context (Chrome caps ~16)
  shared = null;
}

export class DeathPreview {
  private readonly scene = new THREE.Scene();
  private readonly cam = new THREE.PerspectiveCamera(30, DEATH_ASPECT, 0.05, 100);
  private readonly body: THREE.Object3D;
  private readonly mixer: THREE.AnimationMixer;
  private readonly clay = new THREE.MeshLambertMaterial({ color: 0xc3c7cd });
  private readonly floor: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;
  private readonly bones: THREE.Object3D[] = [];
  private readonly views = new Map<THREE.AnimationClip, { at: THREE.Vector3; r: number; floor: number }>();
  /** each clip's finished tile, copied into the next opening's */
  private readonly tiles = new Map<string, HTMLCanvasElement>();
  private queue: { name: string; clip: THREE.AnimationClip; to: HTMLCanvasElement }[] = [];
  private live: { clip: THREE.AnimationClip; t: number } | null = null;
  private raf = 0;
  private last = 0;

  readonly canvas: HTMLCanvasElement;

  constructor(private readonly r: THREE.WebGLRenderer, readonly model: THREE.Object3D, private readonly clips: ReadonlyMap<string, THREE.AnimationClip>, readonly key: string) {
    this.canvas = r.domElement;
    this.body = SkeletonUtils.clone(model);
    this.body.position.set(0, 0, 0);
    this.body.rotation.set(0, 0, 0);
    // every mesh drawn (the weapon in hand and the headgear too) in clay; sprites and lines (muzzle flash, laser) left out
    this.body.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) { (o as THREE.Mesh).material = this.clay; o.frustumCulled = false; }
      else if (o instanceof THREE.Sprite || o instanceof THREE.Line || o instanceof THREE.Points) o.visible = false;
    });
    this.body.traverse((o) => { if ((o as THREE.Bone).isBone) this.bones.push(o); });
    this.mixer = new THREE.AnimationMixer(this.body);
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(2, 5, 3);
    this.floor = new THREE.Mesh(new THREE.CircleGeometry(1, 48), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.22, depthWrite: false }));
    this.floor.rotation.x = -Math.PI / 2;
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x2a2f35, 1.4), sun, this.floor, this.body);
  }

  start(): void {
    cancelAnimationFrame(this.raf);
    this.last = 0;
    this.raf = requestAnimationFrame(this.tick);
  }

  /** the menu closed: the stage rests, kept for the next opening */
  stop(): void {
    cancelAnimationFrame(this.raf);
    this.queue = [];
    this.live = null;
  }

  /** the camera on `clip`'s fall, from three quarters: a blast throws the body up to 3 m, so each clip has its own framing,
   * never closer than a standing body's (MIN_R) so the short falls keep one scale */
  private aim(clip: THREE.AnimationClip): void {
    let v = this.views.get(clip);
    if (!v) {
      const box = new THREE.Box3(), p = new THREE.Vector3();
      for (const f of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
        this.pose(clip, f * clip.duration);
        for (const b of this.bones) box.expandByPoint(b.getWorldPosition(p));
      }
      if (box.isEmpty()) box.set(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1.8, 0.5));
      const floor = box.min.y; // the crouched clips sink the body below the model's origin
      box.expandByScalar(0.15); // the bones are the body's axis: its flesh and the weapon reach past them
      const s = box.getBoundingSphere(new THREE.Sphere());
      // the box's sphere overshoots a lying body's long thin box: 0.8 of it still fits the 4:3 view
      v = { at: s.center, r: Math.max(s.radius * 0.8, MIN_R), floor };
      this.views.set(clip, v);
    }
    const dist = v.r / Math.sin(THREE.MathUtils.degToRad(this.cam.fov / 2));
    this.cam.position.copy(v.at).addScaledVector(VIEW, dist);
    this.cam.near = Math.max(0.05, dist - v.r * 2);
    this.cam.far = dist + v.r * 2;
    this.cam.updateProjectionMatrix();
    this.cam.lookAt(v.at);
    this.floor.position.set(v.at.x, v.floor, v.at.z);
    this.floor.scale.setScalar(v.r * 0.75);
  }

  /** the body in `clip` at `t` s */
  private pose(clip: THREE.AnimationClip, t: number): void {
    this.mixer.stopAllAction();
    const a = this.mixer.clipAction(clip);
    a.reset();
    a.setLoop(THREE.LoopOnce, 1);
    a.clampWhenFinished = true;
    a.play();
    a.time = Math.min(t, clip.duration);
    this.mixer.update(0);
    this.body.updateMatrixWorld(true);
  }

  /** `clip`'s onion-skin tile drawn into `to` (a canvas of DEATH_ASPECT), a few a frame */
  thumb(clip: string, to: HTMLCanvasElement): void {
    const done = this.tiles.get(clip), c = this.clips.get(clip);
    if (done) to.getContext("2d")?.drawImage(done, 0, 0, to.width, to.height);
    else if (c) this.queue.push({ name: clip, clip: c, to });
  }

  /** the live view plays `clip` over and over (null = the stage empty); the same clip keeps its place */
  show(clip: string | null): void {
    const c = clip ? this.clips.get(clip) : undefined;
    if (c !== this.live?.clip) this.live = c ? { clip: c, t: 0 } : null;
  }

  private drawThumb(name: string, clip: THREE.AnimationClip, to: HTMLCanvasElement): void {
    const tile = document.createElement("canvas"), g = tile.getContext("2d");
    if (!g) return;
    tile.width = to.width;
    tile.height = to.height;
    this.body.visible = true;
    this.aim(clip);
    for (const [f, alpha] of GHOSTS) {
      this.pose(clip, f * clip.duration);
      this.r.render(this.scene, this.cam);
      g.globalAlpha = alpha;
      g.drawImage(this.canvas, 0, 0, to.width, to.height); // the drawing buffer is still this render's within the task
    }
    g.globalAlpha = 1;
    this.tiles.set(name, tile);
    to.getContext("2d")?.drawImage(tile, 0, 0);
  }

  private tick = (now: number): void => {
    const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 0;
    this.last = now;
    // the tiles first: the live frame drawn after them is the one the canvas shows
    for (let n = 0; n < 2 && this.queue.length; n++) { const q = this.queue.shift()!; if (q.to.isConnected) this.drawThumb(q.name, q.clip, q.to); }
    const L = this.live;
    this.body.visible = !!L;
    if (L) { L.t = (L.t + dt) % (L.clip.duration + HOLD); this.aim(L.clip); this.pose(L.clip, L.t); }
    this.r.render(this.scene, this.cam);
    this.raf = requestAnimationFrame(this.tick);
  };

  /** another body's stage took this one's place (the shared renderer stays) */
  drop(): void {
    this.stop();
    this.mixer.stopAllAction();
    // the clone's own skeletons: their bone textures live in the shared renderer
    this.body.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) (o as THREE.SkinnedMesh).skeleton.dispose(); });
    this.clay.dispose();
    this.floor.geometry.dispose();
    this.floor.material.dispose();
  }
}
