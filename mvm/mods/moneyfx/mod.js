// moneyfx: the Call of Duty 4 mod "moneyfx" (fx/impacts/flesh_hit_body_fatal_exit.efx) in the theater. Every death throws a
// fountain of banknotes up from the body's feet, thrown away from the killing shot; they tumble, spread, flutter down like paper and
// lie on the floor until the effect's 8 s are over. The game's own blood stays: only the money element (debri_high_drop) is ported.
//
// Each bill is a closed-form function of the time since its death (a seeded draw per death), so a theater seek, a scrub, a slow
// render or a loop shows the same money at the same time. Deaths come from the demo's records in the theater (recomputed when the
// scene is edited) and from the match's kills in a bot match.

/** debri_high_drop: lifeSpanMsec 8000. Its spawnOneShot 50 is cut to 20, and its spawnDelayMsec 100 left out: the money comes with the kill */
const LIFE = 8, BILLS = 20;
/** the bills leave over this long (s), not all in one frame */
const SPREAD = 0.04;
/** [RECRIADO] more cash for a headshot and a blast; the CoD effect has one count */
const BILLS_HEAD = 28, BILLS_BLAST = 35;
/** bills shrink away over the last of their life */
const FADE = 0.6;
/** [RECRIADO] the colour map's scale under Point Blank's lighting */
const ALBEDO = 0.42;
/** bursts on screen at once (one instanced draw each) */
const MAX_BURSTS = 24;
/** types.ts WORLD_ONLY_QUERY: rays that see the map, not the players */
const WORLD_ONLY = (0xffff << 16) | 0x0001;
/** [RECRIADO] the peaks of the bills over the feet (m): middle, and how far either way (evenly spread). A standing body's centre is
 *  about 1 m up; a headshot throws a little higher, a blast well over the head */
const PEAK = [1.3, 1.1], PEAK_HEAD = [1.5, 1.1], PEAK_BLAST = [2.4, 1.4];
/** a few bills fly higher still: this share of them, up to this much more (m) */
const HIGH_SHARE = 0.15, HIGH_EXTRA = 1.2;
/** the bills leave this far over the feet (m) */
const FEET_LIFT = 0.1;
/** eye height over the feet (m): where a shot comes from */
const EYE = 1.5;

/** mulberry32 seeded from a string: the same death draws the same bills */
function rng(key) {
  let h = 1779033703 ^ key.length;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 3432918353), h = (h << 13) | (h >>> 19);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const lerp = (a, b, k) => a + (b - a) * k;
const smooth = (a, b, x) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };

export default ({ url, onGame, THREE, pbLit }) => {
  const assets = Promise.all([
    fetch(url("moneyfx/bill.json")).then((r) => r.json()),
    new THREE.TextureLoader().loadAsync(url("moneyfx/bill.png")),
    fetch(url("cross/weapons/weapons.json")).then((r) => r.json()).catch(() => ({ weapons: [] })),
  ]);

  onGame((game) => {
    let ended = false, stop = () => {};
    assets.then(([bill, tex, wj]) => { if (!ended) stop = start(game, bill, tex, wj); }, (e) => console.error("[moneyfx] assets failed", e));
    return () => { ended = true; stop(); };
  });

  function start(game, bill, tex, wj) {
    const blastIds = new Set((wj.weapons ?? []).filter((w) => w.family === "GRENADE").map((w) => w.id));
    const isBlast = (weapon, id) => weapon === "C4" || blastIds.has(id);

    tex.flipY = false; // D3D texture space, as the xmodel's uvs
    tex.anisotropy = 4;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(bill.position, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(bill.normal, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(bill.uv, 2));
    geo.setIndex(bill.index);
    // the bill is two layers, one per printed side: single-sided, each lit by its own normal. The colour map was painted for CoD's
    // lighting; Point Blank's character shader lights up to twice as hard (light-volume diffuse 2.0), which burnt the paper white
    const mat = new THREE.MeshStandardMaterial({ map: tex, color: new THREE.Color(ALBEDO, ALBEDO, ALBEDO), alphaTest: 0.5, name: "moneyfx_bill" });

    const root = new THREE.Group();
    root.name = "moneyfx";
    game.scene.add(root);

    // ---- deaths ----
    /** @type {{ key: string, t: number, origin: THREE.Vector3, dir: THREE.Vector3, blast: boolean, head: boolean, bills?: any[] }[]} */
    let bursts = [];
    const theater = game.net && Array.isArray(game.net.recs) ? game.net : null;
    let recsSeen = null;

    /** the theater: every alive -> dead change of the demo's states, with the kill and the last hit before it */
    function demoBursts(net) {
      const recs = net.recs, tracks = new Map(), alive = new Map(), deaths = [], hits = new Map(), kills = new Map();
      const push = (m, k, v) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
      for (const r of recs) {
        if (r.k === "state") {
          const s = r.s;
          push(tracks, s.id, { t: r.t, pos: s.pos, yaw: s.yaw });
          if (alive.get(s.id) === true && !s.alive) deaths.push({ id: s.id, t: r.t, pos: s.pos, yaw: s.yaw });
          alive.set(s.id, s.alive);
        } else if (r.k === "hit") push(hits, r.e.victimId, r);
        else if (r.k === "kill") push(kills, r.e.victimId, r);
      }
      const poseAt = (id, t) => {
        const tr = tracks.get(id);
        if (!tr) return null;
        let lo = 0, hi = tr.length - 1;
        if (tr[0].t > t) return tr[0];
        while (lo < hi) { const m = (lo + hi + 1) >> 1; if (tr[m].t <= t) lo = m; else hi = m - 1; }
        return tr[lo];
      };
      return deaths.map((d) => {
        const killRec = (kills.get(d.id) ?? []).find((k) => k.t >= d.t - 1 && k.t <= d.t + 0.25), kill = killRec?.e;
        const hit = (hits.get(d.id) ?? []).filter((h) => h.t <= d.t + 0.05 && h.t >= d.t - 1.5).pop();
        const feet = new THREE.Vector3(...d.pos);
        let from = null;
        if (hit) {
          const a = poseAt(hit.e.attackerId, hit.t);
          if (a && hit.e.attackerId !== d.id) from = new THREE.Vector3(a.pos[0], a.pos[1] + EYE, a.pos[2]);
        }
        if (!from && kill?.killerId && kill.killerId !== d.id) {
          const a = poseAt(kill.killerId, d.t);
          if (a) from = new THREE.Vector3(a.pos[0], a.pos[1] + EYE, a.pos[2]);
        }
        const head = !!kill?.headshot;
        const blast = !!hit?.e.explosion || (!!kill && isBlast(kill.weapon, kill.weaponId));
        // the kill record is a tick ahead of the first dead state, and plays the death
        return burst(`${d.id}@${d.t}`, Math.min(d.t, killRec?.t ?? d.t), feet, d.yaw, from, head, blast);
      });
    }

    /** a death's burst: up from the feet, leaning away from the shot (or out of the body's back); a blast throws it all round */
    function burst(key, t, feet, yaw, from, head, blast) {
      const origin = feet.clone().setY(feet.y + FEET_LIFT);
      const dir = from ? origin.clone().sub(from) : new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)); // facing -Z: the shot came from the front
      dir.y = 0;
      if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
      return { key, t, origin, dir: dir.normalize(), head, blast };
    }

    const live = !theater ? game.match.onKill((k) => {
      const v = k.victim, feet = v.feet(new THREE.Vector3()), from = k.killer && k.killer !== v ? k.killer.eye(new THREE.Vector3()) : null;
      const yaw = typeof v.yaw === "function" ? v.yaw() : 0;
      bursts.push(burst(`${v.id}@${k.time}`, game.now(), feet, yaw, from, k.headshot, k.weapon === "Queda" ? false : isBlast(k.weapon, k.weaponId)));
      const old = game.now() - LIFE - 1;
      if (bursts.length > 64) bursts = bursts.filter((b) => b.t > old);
    }) : null;

    // ---- the bills of a burst: drawn once, at its first frame ----
    const up = new THREE.Vector3(0, 1, 0), _a = new THREE.Vector3(), _b = new THREE.Vector3();
    const ray = (o, d, len) => {
      const R = game.R;
      if (!R || !game.world) return null;
      const h = game.world.castRay(new R.Ray({ x: o.x, y: o.y, z: o.z }, { x: d.x, y: d.y, z: d.z }), len, true, undefined, WORLD_ONLY);
      return h ? h.timeOfImpact : null;
    };

    function prepare(b) {
      const r = rng(b.key), n = b.blast ? BILLS_BLAST : b.head ? BILLS_HEAD : BILLS;
      const shotAz = Math.atan2(b.dir.z, b.dir.x);
      const windAng = r() * Math.PI * 2, windSpd = lerp(0.1, 0.45, r());
      const wind = new THREE.Vector3(Math.cos(windAng) * windSpd, 0, Math.sin(windAng) * windSpd);
      b.bills = [];
      for (let i = 0; i < n; i++) {
        const tau = lerp(0.35, 0.75, r()), vt = lerp(0.5, 1.0, r());
        // [RECRIADO] a fountain: every way round, half of it leaning away from the shot (CoD's element throws along the exit wound)
        const az = b.blast || r() < 0.5 ? r() * Math.PI * 2 : shotAz + (r() + r() - 1) * 1.2;
        const sp = b.blast ? lerp(2, 6, r()) : lerp(0.8, 4.2, Math.sqrt(r()));
        const ra = r() * Math.PI * 2, rr = Math.sqrt(r()) * 0.3;
        const o = b.origin.clone().add(_a.set(Math.cos(ra) * rr, r() * 0.25, Math.sin(ra) * rr));
        // how high it goes over the feet: around the middle of the body, under any ceiling
        const [mid, half] = b.blast ? PEAK_BLAST : b.head ? PEAK_HEAD : PEAK;
        let peak = mid + (r() * 2 - 1) * half + (r() < HIGH_SHARE ? r() * HIGH_EXTRA : 0) - (o.y - b.origin.y + FEET_LIFT);
        const roof = ray(o, up, peak + 0.3);
        if (roof !== null) peak = Math.min(peak, roof - 0.15);
        const v = new THREE.Vector3(Math.cos(az) * sp, throwFor(Math.max(0.05, peak), tau, vt), Math.sin(az) * sp);
        // stopped by a wall: the horizontal throw (v tau, plus sway and wind room) is cut short where the map is
        const reach = _b.set(v.x, 0, v.z).multiplyScalar(tau);
        const len = reach.length() + 0.35;
        if (len > 0.05) {
          const hit = ray(o, reach.clone().normalize(), len);
          if (hit !== null) { const k = Math.max(0, (hit - 0.35) / (len - 0.35)); v.x *= k; v.z *= k; }
        }
        const swayAng = r() * Math.PI * 2;
        const bl = {
          delay: r() * SPREAD, o, v, tau, vt,
          amp: lerp(0.15, 0.45, r()), om: lerp(2.0, 4.0, r()), ph: r() * Math.PI * 2,
          sway: new THREE.Vector3(Math.cos(swayAng), 0, Math.sin(swayAng)), wind: wind.clone().add(_a.set(r() - 0.5, 0, r() - 0.5).multiplyScalar(0.3)),
          q0: new THREE.Quaternion().setFromEuler(new THREE.Euler(r() * 6.283, r() * 6.283, r() * 6.283)),
          axis: new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(), spin: lerp(5, 11, r()) * (r() < 0.5 ? -1 : 1), tauR: lerp(0.6, 1.1, r()),
          yaw0: r() * Math.PI * 2, yawRate: lerp(-0.8, 0.8, r()), tilt: lerp(0.35, 0.7, r()), face: r() < 0.5 ? -1 : 1,
          floor: -Infinity, land: Infinity, stack: i * 0.0004,
        };
        // the floor under where it comes down and the moment it gets there; then again where that put it (a step, a slope)
        settle(bl, 4);
        if (bl.land < Infinity) settle(bl, bl.land);
        b.bills.push(bl);
      }
    }

    const DOWN = new THREE.Vector3(0, -1, 0);
    /** bl.floor: the map under where `bl` is at `t`; bl.land: when it gets down to it (Infinity: still in the air at the end) */
    function settle(bl, t) {
      const p = pos(bl, t, _a), top = Math.max(bl.o.y, p.y) + 0.2, down = ray(_b.set(p.x, top, p.z), DOWN, 40);
      bl.floor = -Infinity; bl.land = Infinity;
      if (down === null) return;
      bl.floor = top - down + 0.004 + bl.stack;
      if (pos(bl, LIFE, _a).y > bl.floor) return;
      const apex = Math.max(0, bl.tau * Math.log((Math.max(0, bl.v.y) + bl.vt) / bl.vt));
      let lo = apex, hi = LIFE;
      if (pos(bl, lo, _a).y <= bl.floor) hi = lo, lo = 0;
      for (let k = 0; k < 30; k++) { const m = (lo + hi) / 2; if (pos(bl, m, _a).y > bl.floor) lo = m; else hi = m; }
      bl.land = hi;
    }

    /** the speed up that peaks `h` m higher, under pos()'s drag (tau) and terminal fall speed (vt): h = vy tau - vt tau ln(1 + vy / vt) */
    function throwFor(h, tau, vt) {
      let lo = 0, hi = 40;
      for (let k = 0; k < 40; k++) { const vy = (lo + hi) / 2; if (vy * tau - vt * tau * Math.log(1 + vy / vt) < h) lo = vy; else hi = vy; }
      return lo;
    }

    /** where bill `bl` is `t` s after it left: drag brings the throw to a stop and the fall to its terminal speed, then it sways */
    function pos(bl, t, out) {
      const e = 1 - Math.exp(-t / bl.tau), ramp = e * e;
      out.copy(bl.o).addScaledVector(bl.v, bl.tau * e);
      out.y = bl.o.y + (bl.v.y + bl.vt) * bl.tau * e - bl.vt * t;
      out.addScaledVector(bl.sway, bl.amp * Math.sin(bl.om * t + bl.ph) * ramp).addScaledVector(bl.wind, t - bl.tau * e);
      return out;
    }

    const _q = new THREE.Quaternion(), _f = new THREE.Quaternion(), _t = new THREE.Quaternion(), _e = new THREE.Euler();
    const FLAT_UP = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2); // the bill's thin axis (z) up
    const FLAT_DOWN = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
    /** tumbling out of the burst (debri_high_drop angleVel 400 deg/s), then rocking flat like a falling leaf, its tilt with the sway */
    function rot(bl, t, out) {
      _t.setFromAxisAngle(bl.axis, bl.spin * bl.tauR * (1 - Math.exp(-t / bl.tauR))).premultiply(bl.q0);
      const swing = Math.cos(bl.om * t + bl.ph);
      _e.set(0, bl.yaw0 + bl.yawRate * t, 0);
      _f.setFromEuler(_e).multiply(bl.face > 0 ? FLAT_UP : FLAT_DOWN);
      _q.setFromEuler(_e.set(swing * bl.tilt, 0, Math.sin(bl.om * 0.7 * t + bl.ph) * 0.25));
      _f.multiply(_q);
      return out.copy(_t).slerp(_f, smooth(0.25, 1.4, t));
    }

    // ---- drawing: a pool of instanced meshes, one per burst on screen ----
    const pool = [];
    const meshFor = (i) => {
      while (pool.length <= i) {
        const m = new THREE.InstancedMesh(geo, mat, BILLS_BLAST);
        m.name = "moneyfx_burst";
        m.frustumCulled = false; // its instances are all over; the empty ones cost nothing
        m.castShadow = true;
        m.count = 0;
        m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        root.add(m);
        pool.push({ mesh: m, lit: pbLit(m), key: null });
      }
      return pool[i];
    };

    const clock = () => (game.demoSource ? game.demoSource.time() : game.now());
    let lastNow = NaN, lastWall = performance.now();
    const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _r = new THREE.Quaternion(), _l = new THREE.Quaternion();
    function frame() {
      const now = clock();
      if (now === lastNow && (!theater || theater.recs === recsSeen)) return; // a second pass of the same frame
      if (theater && theater.recs !== recsSeen) { recsSeen = theater.recs; bursts = demoBursts(theater); }
      const wall = performance.now(), wdt = Math.min(1, (wall - lastWall) / 1000);
      lastNow = now; lastWall = wall;
      let used = 0;
      for (const b of bursts) {
        const age = now - b.t;
        if (age < 0 || age > LIFE + SPREAD + 0.2 || used >= MAX_BURSTS) continue;
        if (!b.bills) prepare(b);
        const slot = meshFor(used++), m = slot.mesh;
        if (slot.key !== b.key) { slot.key = b.key; slot.lit.update(b.origin, 10); } else slot.lit.update(b.origin, wdt);
        let n = 0;
        for (const bl of b.bills) {
          const t = age - bl.delay;
          if (t < 0 || t > LIFE) continue;
          const landed = t >= bl.land;
          pos(bl, landed ? bl.land : t, _p);
          rot(bl, landed ? bl.land : t, _r);
          if (landed) {
            _p.y = bl.floor;
            _l.setFromEuler(_e.set(0, bl.yaw0 + bl.yawRate * bl.land, 0)).multiply(bl.face > 0 ? FLAT_UP : FLAT_DOWN);
            _r.slerp(_l, smooth(0, 0.18, t - bl.land));
          }
          const k = Math.min(1, (LIFE - t) / FADE), sc = k * k * (3 - 2 * k);
          if (sc <= 0.01) continue;
          m.setMatrixAt(n++, _m.compose(_p, _r, _s.setScalar(sc)));
        }
        m.count = n;
        m.instanceMatrix.needsUpdate = true;
      }
      for (let i = used; i < pool.length; i++) { pool[i].mesh.count = 0; pool[i].key = null; }
    }

    // the money is posed just before the scene draws (the shadow pass first): right for any time the theater shows
    const driver = new THREE.Mesh(new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute([], 3)), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
    driver.name = "moneyfx_driver";
    driver.frustumCulled = false;
    driver.castShadow = true;
    driver.renderOrder = -1e9;
    driver.onBeforeRender = frame;
    root.add(driver);

    return () => {
      live?.();
      root.removeFromParent();
      for (const s of pool) { s.lit.dispose(); s.mesh.dispose(); }
      driver.geometry.dispose();
      driver.material.dispose();
      geo.dispose();
      mat.dispose();
      tex.dispose();
    };
  }
};
