// World camera with zoom, pan, follow.
import { lerp } from './math.js';

export class Camera {
  constructor() {
    this.x = 0;
    this.y = 0;
    this.zoom = 8;          // pixels per meter
    this.targetZoom = 8;
    this.minZoom = 1e-6;
    this.maxZoom = 50;
    this.follow = null;     // {x, y} ref or function returning {x,y}
    this.followLerp = 0.18;
    this.zoomLerp = 0.18;
    this.panOffset = { x: 0, y: 0 }; // user pan offset on top of follow
  }
  worldToScreen(p, vw, vh) {
    return {
      x: (p.x - this.x) * this.zoom + vw / 2,
      y: (p.y - this.y) * this.zoom + vh / 2
    };
  }
  screenToWorld(p, vw, vh) {
    return {
      x: (p.x - vw / 2) / this.zoom + this.x,
      y: (p.y - vh / 2) / this.zoom + this.y
    };
  }
  apply(ctx, vw, vh) {
    ctx.translate(vw / 2, vh / 2);
    ctx.scale(this.zoom, this.zoom);
    ctx.translate(-this.x, -this.y);
  }
  update(dt, snap = false) {
    if (this.follow) {
      const tgt = typeof this.follow === 'function' ? this.follow() : this.follow;
      const ax = tgt.x + this.panOffset.x;
      const ay = tgt.y + this.panOffset.y;
      if (snap) { this.x = ax; this.y = ay; }
      else {
        this.x = lerp(this.x, ax, this.followLerp);
        this.y = lerp(this.y, ay, this.followLerp);
      }
    }
    this.zoom = lerp(this.zoom, this.targetZoom, this.zoomLerp);
  }
  setZoom(z) {
    this.targetZoom = Math.max(this.minZoom, Math.min(this.maxZoom, z));
  }
  zoomBy(factor, focusScreen = null, vw = 0, vh = 0) {
    let newZ = this.targetZoom * factor;
    newZ = Math.max(this.minZoom, Math.min(this.maxZoom, newZ));
    this.targetZoom = newZ;
  }
}
