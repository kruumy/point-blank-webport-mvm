// esp-aim: the 2D overlay, on a canvas of its own over the game's (under the HUD). What each player shows comes in `marks`
// (mod.js); here it is projected and drawn.

/** world point -> canvas pixels by the column-major view-projection `m`; null = behind the camera */
export function project(m, p, w, h) {
  const cw = m[3] * p.x + m[7] * p.y + m[11] * p.z + m[15];
  if (cw <= 1e-3) return null;
  const x = (m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12]) / cw, y = (m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13]) / cw;
  return { x: (x * 0.5 + 0.5) * w, y: (0.5 - y * 0.5) * h };
}

/** the 8 corners of an oriented box */
export function corners(box) {
  const { x, y, z, w } = box.quat, { x: hx, y: hy, z: hz } = box.half, c = box.center;
  const ax = [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)].map((v) => v * hx);
  const ay = [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)].map((v) => v * hy);
  const az = [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)].map((v) => v * hz);
  const out = [];
  for (const i of [-1, 1]) for (const j of [-1, 1]) for (const k of [-1, 1]) {
    out.push({ x: c.x + i * ax[0] + j * ay[0] + k * az[0], y: c.y + i * ax[1] + j * ay[1] + k * az[1], z: c.z + i * ax[2] + j * ay[2] + k * az[2] });
  }
  return out;
}

/** the screen rectangle around the hitboxes, or null when a part is behind the camera or all of it is off screen */
export function screenRect(m, boxes, w, h) {
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
  for (const box of boxes) for (const p of corners(box)) {
    const s = project(m, p, w, h);
    if (!s) return null;
    l = Math.min(l, s.x); r = Math.max(r, s.x); t = Math.min(t, s.y); b = Math.max(b, s.y);
  }
  return r < 0 || l > w || b < 0 || t > h || !boxes.length ? null : { l, t, r, b };
}

/** the skeleton as pairs of hitbox indices: each bone to the nearest bone over it that has a hitbox */
export function links(boxes) {
  const at = new Map();
  boxes.forEach((b, i) => { if (b.bone && !at.has(b.bone)) at.set(b.bone, i); });
  const out = [];
  for (const [bone, i] of at) for (let p = bone.parent; p; p = p.parent) if (at.has(p)) { out.push([at.get(p), i]); break; }
  return out;
}

const FONT = '600 11px Arial, "Segoe UI", sans-serif';
const lifeColor = (k) => `hsl(${Math.round(120 * k)} 85% 52%)`;

export class Esp {
  constructor(parent) {
    this.el = document.createElement("canvas");
    // over the game's canvas (a layer of its own once the brightness setting filters it), under the pause panel (3) and the name tags (4)
    this.el.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:1";
    parent.prepend(this.el);
    this.g = this.el.getContext("2d");
    this.w = this.h = 0;
    this.dirty = false;
    this.fit = new ResizeObserver(([e]) => { this.w = e.contentRect.width; this.h = e.contentRect.height; });
    this.fit.observe(this.el);
  }

  dispose() {
    this.fit.disconnect();
    this.el.remove();
  }

  clear() {
    if (!this.dirty) return;
    this.g.clearRect(0, 0, this.w, this.h);
    this.dirty = false;
  }

  /**
   * s: the options; m: the view-projection matrix; bearing(p): how far right of the view `p` is (rad);
   * marks: { boxes, feet, color, name, info, hp (0..1), aimed, warn }; circle: the reach's radius in rad, or 0; fov: the camera's (rad)
   */
  draw(s, m, bearing, marks, circle, fov) {
    const { g, w, h } = this;
    if (!w || !h) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1), pw = Math.round(w * dpr), ph = Math.round(h * dpr);
    if (this.el.width !== pw || this.el.height !== ph) { this.el.width = pw; this.el.height = ph; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    this.dirty = true;
    g.font = FONT;
    g.textAlign = "center";
    g.textBaseline = "top";
    g.lineJoin = "round";
    let warned = false;
    for (const k of marks) {
      warned ||= k.warn;
      const r = screenRect(m, k.boxes, w, h);
      if (r) this.body(s, m, k, r);
      else if (s.arrows) this.arrow(bearing(k.feet), k);
    }
    if (circle > 0) {
      g.beginPath();
      g.arc(w / 2, h / 2, (Math.tan(Math.min(circle, 1.5)) / Math.tan(fov / 2)) * (h / 2), 0, Math.PI * 2);
      this.line("rgba(255,255,255,.55)", 1);
    }
    if (warned && s.warn) this.text("An enemy is aiming at you", w / 2, h * 0.62, "#ff6a5a");
  }

  /** strokes the path with a dark edge: it reads on snow as on night maps */
  line(color, width) {
    const { g } = this;
    g.strokeStyle = "rgba(0,0,0,.6)";
    g.lineWidth = width + 2;
    g.stroke();
    g.strokeStyle = color;
    g.lineWidth = width;
    g.stroke();
  }

  text(t, x, y, color) {
    const { g } = this;
    g.lineWidth = 3;
    g.strokeStyle = "rgba(0,0,0,.75)";
    g.strokeText(t, x, y);
    g.fillStyle = color;
    g.fillText(t, x, y);
  }

  body(s, m, k, r) {
    const { g, w, h } = this, bw = r.r - r.l, bh = r.b - r.t, cx = (r.l + r.r) / 2;
    if (s.lines) {
      g.beginPath();
      g.moveTo(w / 2, h);
      g.lineTo(cx, r.b);
      this.line(k.color, 1);
    }
    if (s.skeleton) {
      const at = k.boxes.map((b) => project(m, b.center, w, h));
      g.beginPath();
      for (const [a, b] of links(k.boxes)) {
        if (!at[a] || !at[b]) continue;
        g.moveTo(at[a].x, at[a].y);
        g.lineTo(at[b].x, at[b].y);
      }
      this.line("rgba(255,255,255,.85)", 1);
    }
    if (s.box !== "off") {
      g.beginPath();
      if (s.box === "full") g.rect(r.l, r.t, bw, bh);
      else {
        const c = Math.min(bw, bh) * 0.3;
        for (const [x, y, sx, sy] of [[r.l, r.t, 1, 1], [r.r, r.t, -1, 1], [r.r, r.b, -1, -1], [r.l, r.b, 1, -1]]) {
          g.moveTo(x + sx * c, y);
          g.lineTo(x, y);
          g.lineTo(x, y + sy * c);
        }
      }
      this.line(k.aimed ? "#ffffff" : k.color, k.aimed ? 2 : 1.25);
    }
    if (s.headDot) {
      const head = k.boxes.find((b) => b.zone === "head"), p = head && project(m, head.center, w, h);
      if (p) {
        g.beginPath();
        g.arc(p.x, p.y, Math.max(1.5, bh * 0.035), 0, Math.PI * 2);
        this.line(k.color, 1.25);
      }
    }
    if (s.health) {
      const x = r.l - 7, hp = Math.max(0, Math.min(1, k.hp));
      g.fillStyle = "rgba(0,0,0,.65)";
      g.fillRect(x - 1, r.t - 1, 5, bh + 2);
      g.fillStyle = lifeColor(hp);
      g.fillRect(x, r.b - bh * hp, 3, bh * hp);
    }
    let y = r.b + 4;
    if (s.names) { this.text(k.name, cx, y, "#ffffff"); y += 13; }
    if (s.info) this.text(k.info, cx, y, k.color);
  }

  /** a body off screen: an arrow on a ring around the crosshair, straight up = ahead */
  arrow(a, k) {
    const { g, w, h } = this, R = Math.min(w, h) * 0.4;
    g.save();
    g.translate(w / 2 + Math.sin(a) * R, h / 2 - Math.cos(a) * R);
    g.rotate(a);
    g.beginPath();
    g.moveTo(0, -9);
    g.lineTo(7, 6);
    g.lineTo(0, 2);
    g.lineTo(-7, 6);
    g.closePath();
    this.line(k.color, 1);
    g.fillStyle = k.color;
    g.fill();
    g.restore();
  }
}
