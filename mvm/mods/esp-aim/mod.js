// esp-aim: helpers for the player of a bot match, to get the shots a recording needs. ESP (esp.js), bodies through walls (walls.js),
// aim assist (aim.js), options (settings.js, panel.js). Everything drawn is on this screen only: the demo records
// the match, so the theater plays it back clean, with the aim as the assist left it. It does nothing while a demo plays.
import { Aim, DEG } from "./aim.js";
import { Esp } from "./esp.js";
import { Panel } from "./panel.js";
import { load, save } from "./settings.js";
import { Walls } from "./walls.js";

/** an enemy whose view passes this near to you (rad), in sight, is aiming at you */
const WARN_ANGLE = 5 * DEG;

export default ({ onGame, THREE }) => {
  const s = load();

  onGame((game) => {
    if (game.net) return; // a demo in the theater
    const app = document.getElementById("app") ?? document.body;
    const esp = new Esp(app), walls = new Walls(THREE), aim = new Aim();
    const set = (id, v) => { s[id] = v; save(s); };
    const panel = new Panel(app, () => s, set);
    const isEnemy = (a) => a !== game.me && a.team !== game.me.team;
    const others = () => [...game.actors()].filter((a) => a !== game.me);

    // ---- aim: once the mouse turned the view, before the shot ----
    const eye = new THREE.Vector3(), at = new THREE.Vector3();
    const sees = (p) => game.sees(eye, at.set(p.x, p.y, p.z));
    let engaged = null;
    const offLook = game.onLook((f) => {
      const p = game.player, now = game.now();
      engaged = null;
      if (!s.aim || !f.weapon.gun) { aim.reset(); return; }
      p.updateCamera(); // the eye of this frame's shot
      game.camera.getWorldPosition(eye);
      // a spawn-protected enemy takes no damage
      const bodies = others().filter((a) => isEnemy(a) && a.alive && a.invulnUntil <= now).map((a) => ({ id: a.id, hp: a.hp, boxes: game.hitboxes(a) }));
      const wanted = { fire: f.firing, zoom: f.aiming, either: f.firing || f.aiming, always: true }[s.aimWhen];
      const turn = aim.step(s, f, bodies, eye, { yaw: p.yaw, pitch: p.pitch }, wanted && !f.weapon.reloading, sees);
      p.yaw += turn.yaw;
      p.pitch += turn.pitch;
      engaged = aim.target;
    });

    // ---- drawing: once everything is posed ----
    const view = new THREE.Matrix4(), v = new THREE.Vector3(), from = new THREE.Vector3();
    const markOf = (a, enemy) => {
      const boxes = game.hitboxes(a);
      if (!boxes.length) return null;
      const feet = a.feet(new THREE.Vector3()), dist = feet.distanceTo(from);
      if (s.espRange > 0 && dist > s.espRange) return null;
      const seen = enemy && boxes.some((b) => b.zone !== "limb" && game.sees(from, b.center));
      const warn = enemy && s.warn && seen && !!a.aimDir && a.aimDir(v).angleTo(a.eye(at).sub(from).negate()) < WARN_ANGLE;
      const shield = a.invulnUntil > game.now() ? "protected, " : "";
      return { boxes, feet, warn, name: a.name, info: `${shield}${a.weaponName}, ${Math.round(dist)} m`, hp: a.hp / a.maxHp, aimed: a.id === engaged,
        color: !enemy ? s.colorAlly : seen ? s.colorVisible : s.colorHidden };
    };
    const offFrame = game.onFrame((dt) => {
      const locked = game.input.locked, playing = game.me.alive && game.match.phase !== "ended";
      if (!locked || !playing) engaged = null;
      panel.show(!locked);
      game.recoilView = s.aim ? 1 - s.recoil / 100 : 1;
      game.radarReveal = s.esp && s.radar;
      walls.update(s, dt, others(), (a) => !isEnemy(a), (a) => s.walls && playing && a.alive && (isEnemy(a) || s.allies));

      const cam = game.camera;
      if (!playing || (!s.esp && !(s.aim && s.aimCircle))) { esp.clear(); return; }
      cam.updateMatrixWorld();
      view.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      cam.getWorldPosition(from);
      const marks = s.esp ? others().filter((a) => a.alive && (isEnemy(a) || s.allies)).map((a) => markOf(a, isEnemy(a))).filter(Boolean) : [];
      const bearing = (p) => { v.copy(p).applyMatrix4(cam.matrixWorldInverse); return Math.atan2(v.x, -v.z); };
      esp.draw(s, view.elements, bearing, marks, s.aim && s.aimCircle ? s.aimFov * DEG : 0, cam.fov * DEG);
    });

    return () => {
      offLook();
      offFrame();
      game.recoilView = 1;
      game.radarReveal = false;
      walls.dispose();
      esp.dispose();
      panel.dispose();
    };
  });
};
