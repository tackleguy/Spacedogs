// Map view: predicted trajectory + maneuver planning + system overview.
import { SYSTEM, PARTS } from './data.js';

import { predictTrajectory, currentOrbit } from './trajectory.js';
import { bodyPosAt, orbitalElements } from './physics.js';
import { vadd, vsub, vscale, vmag, vnorm, vdot, v2, fmt, TAU, clamp } from './math.js';
import { drawBackdrop } from './builder.js';
import { drawBody } from './flight.js';

export class MapScene {
  constructor(game) {
    this.game = game;
    this.predict = null;
    this.predictPostBurn = null;
    this.lastPredictAt = -1;
    this.maneuver = null; // { dt: seconds-from-now, prograde: m/s }
    this._dragging = false;
    this._bind();
  }

  enter() {
    show(['map-ui']);
    hide(['flight-hud', 'flight-touch', 'builder-ui', 'stages-ui']);
    this.game.setSceneLabel('Map');
    if (!this.game.shipState) {
      this.game.toast('Launch first to view map.', 'bad');
      this.game.switchScene('flight');
      return;
    }
    this.game.camera.follow = () => this.game.shipState.pos;
    this.game.camera.targetZoom = 5e-4;
    this.game.camera.update(0, true);
    this._syncTargetButtons();
    this.recompute();
    this._refreshInfo();
  }

  _syncTargetButtons() {
    const sel = this.game.target || 'none';
    document.querySelectorAll('.tgt-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.target === sel);
    });
  }
  exit() { hide(['map-ui']); }

  _bind() {
    document.getElementById('btn-focus-ship').onclick = () => {
      this.game.camera.follow = () => this.game.shipState.pos;
      this.game.camera.panOffset = { x: 0, y: 0 };
      this.game.camera.targetZoom = 5e-4;
    };
    document.getElementById('btn-focus-home').onclick = () => {
      this.game.camera.follow = () => SYSTEM.kerbin;
      this.game.camera.targetZoom = 1e-4;
    };
    document.getElementById('btn-focus-moon').onclick = () => {
      this.game.camera.follow = () => bodyPosAt(SYSTEM.mun, this.game.shipState.time, SYSTEM);
      this.game.camera.targetZoom = 6e-4;
    };

    const add = document.getElementById('man-add');
    add.onclick = () => {
      this.maneuver = { dt: 30, prograde: 0, radial: 0 };
      this.recompute(); this._refreshInfo();
    };
    document.getElementById('man-clear').onclick = () => {
      this.maneuver = null;
      this.predictPostBurn = null;
      this._refreshInfo();
    };
    const bump = (field, step) => {
      if (!this.maneuver) return;
      this.maneuver[field] += step;
      this.recompute(); this._refreshInfo();
    };
    document.getElementById('man-prog-plus').onclick  = () => bump('prograde', +25);
    document.getElementById('man-prog-minus').onclick = () => bump('prograde', -25);
    document.getElementById('man-rad-plus').onclick   = () => bump('radial',   +25);
    document.getElementById('man-rad-minus').onclick  = () => bump('radial',   -25);
    document.getElementById('man-t-plus').onclick  = () => {
      if (!this.maneuver) return;
      this.maneuver.dt = Math.max(1, this.maneuver.dt * 1.5);
      this.recompute(); this._refreshInfo();
    };
    document.getElementById('man-t-minus').onclick = () => {
      if (!this.maneuver) return;
      this.maneuver.dt = Math.max(1, this.maneuver.dt / 1.5);
      this.recompute(); this._refreshInfo();
    };
    // Target buttons
    document.querySelectorAll('.tgt-btn').forEach(b => {
      b.onclick = () => {
        const t = b.dataset.target;
        this.game.target = t === 'none' ? null : t;
        this._syncTargetButtons();
        this.recompute();
        this._refreshInfo();
      };
    });

    this.game.input.on('wheel', e => {
      if (this.game.scene !== this) return;
      this.game.camera.zoomBy(e.deltaY < 0 ? 1.25 : 1 / 1.25);
    });
    this.game.input.on('pointerDown', () => {
      if (this.game.scene !== this) return;
      this._dragging = true;
    });
    this.game.input.on('pointerUp', () => { this._dragging = false; });
    this.game.input.on('key', e => {
      if (this.game.scene !== this || e.type !== 'down') return;
      if (e.key === 'm' || e.key === 'escape') this.game.switchScene('flight');
      if (e.key === 'b') this.game.switchScene('builder');
    });
  }

  recompute() {
    const s = this.game.shipState;
    if (!s) return;
    this.predict = predictTrajectory(s.pos, s.vel, s.time, SYSTEM, {
      maxSteps: 1600, maxTime: 3600 * 24
    });
    // Closest-approach to target body
    this.closest = null;
    if (this.game.target) {
      const tBody = SYSTEM[this.game.target];
      if (tBody) {
        let best = { r: Infinity };
        for (const pt of this.predict.points) {
          const bp = bodyPosAt(tBody, s.time + pt.t, SYSTEM);
          const d = vmag(vsub({ x: pt.x, y: pt.y }, bp));
          if (d < best.r) best = { r: d, pt, bp };
        }
        this.closest = best;
      }
    }
    if (this.maneuver) {
      const target = this.maneuver.dt;
      let lastIdx = 0;
      for (let i = 0; i < this.predict.points.length - 1; i++) {
        if (this.predict.points[i].t <= target && this.predict.points[i + 1].t >= target) {
          lastIdx = i; break;
        }
      }
      const pt = this.predict.points[lastIdx];
      const next = this.predict.points[lastIdx + 1] || pt;
      const prev = this.predict.points[Math.max(0, lastIdx - 1)];
      const dt = (next.t - prev.t) || 1;
      const vAt = { x: (next.x - prev.x) / dt, y: (next.y - prev.y) / dt };
      const vDir = vnorm(vAt);
      // Radial direction = away from primary (at that point)
      // Determine primary body at that time
      const dom = SYSTEM[pt.body] || s.primary;
      const bp = bodyPosAt(dom, s.time + pt.t, SYSTEM);
      const radOut = vnorm(vsub({ x: pt.x, y: pt.y }, bp));
      const dvVec = vadd(vscale(vDir, this.maneuver.prograde), vscale(radOut, this.maneuver.radial));
      const vNew = vadd(vAt, dvVec);
      this.predictPostBurn = predictTrajectory(
        { x: pt.x, y: pt.y }, vNew, s.time + pt.t, SYSTEM,
        { maxSteps: 1600, maxTime: 3600 * 24 }
      );
      this.maneuver._burnPos = { x: pt.x, y: pt.y };
      this.maneuver._burnVel = vAt;
      this.maneuver._dvVec = dvVec;
      this.maneuver._dvMag = vmag(dvVec);
      this.maneuver._burnBody = dom;
      this.maneuver._burnBodyPos = bp;
      // Post-burn closest approach too
      this.closestPB = null;
      if (this.game.target) {
        const tBody = SYSTEM[this.game.target];
        if (tBody) {
          let best = { r: Infinity };
          for (const p of this.predictPostBurn.points) {
            const cp = bodyPosAt(tBody, s.time + pt.t + p.t, SYSTEM);
            const d = vmag(vsub({ x: p.x, y: p.y }, cp));
            if (d < best.r) best = { r: d, pt: p, bp: cp };
          }
          this.closestPB = best;
        }
      }
    } else {
      this.predictPostBurn = null;
      this.closestPB = null;
    }
    this.lastPredictAt = s.time;
  }

  update(dt) {
    if (this._dragging) {
      const camera = this.game.camera;
      const wd = this.game.input.pointer.dx / camera.zoom;
      const hd = this.game.input.pointer.dy / camera.zoom;
      camera.panOffset.x -= wd;
      camera.panOffset.y -= hd;
    }
    // Recompute occasionally as ship position evolves
    const s = this.game.shipState;
    if (s && Math.abs(s.time - this.lastPredictAt) > 5) this.recompute();
  }

  _refreshInfo() {
    const s = this.game.shipState;
    const el = document.getElementById('map-info');
    if (!s) { el.innerHTML = ''; return; }
    const orb = currentOrbit(s, SYSTEM);
    let post = null;
    if (this.predictPostBurn && this.maneuver) {
      const body = this.maneuver._burnBody;
      const bp = this.maneuver._burnBodyPos;
      const vNew = vadd(this.maneuver._burnVel, this.maneuver._dvVec);
      const elPB = orbitalElements(this.maneuver._burnPos, vNew, body.mu, bp);
      post = { apo: elPB.apo - body.radius, peri: elPB.peri - body.radius, period: elPB.period };
    }
    el.innerHTML = `
      <span class="k">SOI</span><span class="v">${orb.primary.name}</span>
      <span class="k">Apo</span><span class="v">${isFinite(orb.apo) && orb.apo > 0 ? fmt.dist(orb.apo - orb.primary.radius) : '—'}</span>
      <span class="k">Peri</span><span class="v">${isFinite(orb.peri) && orb.peri > 0 ? fmt.dist(orb.peri - orb.primary.radius) : '—'}</span>
      <span class="k">Period</span><span class="v">${isFinite(orb.period) ? fmt.time(orb.period) : '—'}</span>
      <span class="k">e</span><span class="v">${orb.e.toFixed(3)}</span>
      ${post ? `
      <span class="k">Post Apo</span><span class="v">${isFinite(post.apo) && post.apo > 0 ? fmt.dist(post.apo) : '—'}</span>
      <span class="k">Post Peri</span><span class="v">${isFinite(post.peri) && post.peri > 0 ? fmt.dist(post.peri) : '—'}</span>
      ` : ''}
    `;

    // Closest-approach info
    const closestEl = document.getElementById('closest-info');
    if (this.game.target && this.closest) {
      const target = SYSTEM[this.game.target];
      const current = this.closest.r - target.radius;
      let html = `Closest ${target.name}: <b>${fmt.dist(current)}</b> at T+${fmt.time(this.closest.pt.t)}`;
      if (this.closestPB) {
        const post = this.closestPB.r - target.radius;
        const good = post < this.closest.r;
        html += `<br>After burn: <b class="${good ? 'ok' : 'warn'}">${fmt.dist(post)}</b>`;
      }
      closestEl.innerHTML = html;
    } else {
      closestEl.innerHTML = '';
    }

    // Maneuver + burn-time info
    if (this.maneuver) {
      document.getElementById('man-prog').textContent = `${this.maneuver.prograde >= 0 ? '+' : ''}${this.maneuver.prograde} m/s`;
      document.getElementById('man-rad').textContent  = `${this.maneuver.radial   >= 0 ? '+' : ''}${this.maneuver.radial} m/s`;
      document.getElementById('man-t').textContent    = `T+${fmt.time(this.maneuver.dt)}`;
      // Burn time estimate using current active-engine performance
      const burnInfo = document.getElementById('man-burn-info');
      const dvMag = this.maneuver._dvMag || 0;
      const thrustNow = this._estCurrentThrust();
      const ispNow = this._estCurrentIsp();
      if (dvMag > 0 && thrustNow > 0 && ispNow > 0 && s.mass > 0) {
        // burnTime = mass * (1 - exp(-dv/(isp*g))) * isp*g / thrust
        const expFrac = Math.exp(-dvMag / (ispNow * 9.81));
        const mFinal = s.mass * expFrac;
        const burnTime = (s.mass - mFinal) * ispNow * 9.81 / thrustNow;
        burnInfo.innerHTML = `<b>Δv ${fmt.dv(dvMag)}</b> · burn ${burnTime.toFixed(1)} s`;
      } else {
        burnInfo.innerHTML = `Δv ${fmt.dv(dvMag)}`;
      }
    } else {
      document.getElementById('man-prog').textContent = '0 m/s';
      document.getElementById('man-rad').textContent  = '0 m/s';
      document.getElementById('man-t').textContent    = 'T+0s';
      document.getElementById('man-burn-info').innerHTML = '';
    }
  }

  _estCurrentThrust() {
    const s = this.game.shipState;
    if (!s) return 0;
    let t = 0;
    for (const e of s.inst) {
      if (e.attached === false) continue;
      const p = PARTS[e.partId];
      if ((p.kind === 'engine' || p.kind === 'srb') && (e.active || true)) {
        t += p.thrustVac;
      }
    }
    return t;
  }
  _estCurrentIsp() {
    const s = this.game.shipState;
    if (!s) return 0;
    let n = 0, d = 0;
    for (const e of s.inst) {
      if (e.attached === false) continue;
      const p = PARTS[e.partId];
      if (p.kind === 'engine' || p.kind === 'srb') {
        n += p.ispVac * p.thrustVac; d += p.thrustVac;
      }
    }
    return d > 0 ? n / d : 0;
  }

  draw(ctx) {
    const w = this.game.vw, h = this.game.vh;
    drawBackdrop(ctx, w, h);
    ctx.save();
    this.game.camera.apply(ctx, w, h);

    // Draw orbits of each non-root body around its parent
    for (const id in SYSTEM) {
      const b = SYSTEM[id];
      if (!b.parent) continue;
      const parent = SYSTEM[b.parent];
      const pp = bodyPosAt(parent, this.game.shipState?.time || 0, SYSTEM);
      ctx.strokeStyle = 'rgba(120,180,255,0.25)';
      ctx.lineWidth = 1 / this.game.camera.zoom;
      ctx.beginPath();
      ctx.arc(pp.x, pp.y, b.orbit.r, 0, TAU);
      ctx.stroke();
    }

    // Draw bodies
    for (const id in SYSTEM) {
      const b = SYSTEM[id];
      const bp = bodyPosAt(b, this.game.shipState?.time || 0, SYSTEM);
      drawBody(ctx, b, bp, this.game.camera.zoom);
      // SOI ring (faint)
      if (b.parent && b.soi && isFinite(b.soi)) {
        ctx.strokeStyle = 'rgba(255,209,102,0.18)';
        ctx.lineWidth = 1 / this.game.camera.zoom;
        ctx.beginPath(); ctx.arc(bp.x, bp.y, b.soi, 0, TAU); ctx.stroke();
      }
      // Body label
      ctx.save();
      ctx.translate(bp.x, bp.y);
      ctx.scale(1 / this.game.camera.zoom, 1 / this.game.camera.zoom);
      ctx.fillStyle = '#cdd5e3';
      ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
      ctx.fillText(b.name, b.radius * this.game.camera.zoom + 6, -8);
      ctx.restore();
    }

    // Trajectory: current
    if (this.predict) drawPath(ctx, this.predict.points, '#5ad1ff', 1.5 / this.game.camera.zoom);
    // Post-burn trajectory
    if (this.predictPostBurn) drawPath(ctx, this.predictPostBurn.points, '#ffd166', 1.5 / this.game.camera.zoom);

    // Apo/peri markers
    if (this.predict?.maxR?.p) {
      drawMarker(ctx, this.predict.maxR.p, '#5ad1ff', 'Ap', this.game.camera.zoom);
    }
    if (this.predict?.minR?.p) {
      drawMarker(ctx, this.predict.minR.p, '#5ad1ff', 'Pe', this.game.camera.zoom);
    }
    if (this.predictPostBurn?.maxR?.p) {
      drawMarker(ctx, this.predictPostBurn.maxR.p, '#ffd166', 'Ap′', this.game.camera.zoom);
    }
    if (this.predictPostBurn?.minR?.p) {
      drawMarker(ctx, this.predictPostBurn.minR.p, '#ffd166', 'Pe′', this.game.camera.zoom);
    }

    // SOI events
    if (this.predict?.events) {
      for (const ev of this.predict.events) {
        if (ev.type === 'soi') drawMarker(ctx, ev, '#ff9aff', `→${SYSTEM[ev.body]?.name || ev.body}`, this.game.camera.zoom);
        if (ev.type === 'impact') drawMarker(ctx, ev, '#ff6d6d', '×', this.game.camera.zoom);
      }
    }

    // Target ring highlight
    if (this.game.target && SYSTEM[this.game.target]) {
      const tb = SYSTEM[this.game.target];
      const tp = bodyPosAt(tb, this.game.shipState.time, SYSTEM);
      ctx.strokeStyle = '#ffa24a';
      ctx.lineWidth = 2 / this.game.camera.zoom;
      ctx.setLineDash([10 / this.game.camera.zoom, 8 / this.game.camera.zoom]);
      ctx.beginPath();
      ctx.arc(tp.x, tp.y, tb.radius * 1.4, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Closest-approach markers
    if (this.closest?.pt && this.closest.bp) {
      drawMarker(ctx, this.closest.pt, '#ffa24a', 'CA', this.game.camera.zoom);
      // Line from CA point to body at that moment
      ctx.strokeStyle = 'rgba(255,162,74,0.5)';
      ctx.lineWidth = 1 / this.game.camera.zoom;
      ctx.setLineDash([6 / this.game.camera.zoom, 6 / this.game.camera.zoom]);
      ctx.beginPath();
      ctx.moveTo(this.closest.pt.x, this.closest.pt.y);
      ctx.lineTo(this.closest.bp.x, this.closest.bp.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (this.closestPB?.pt && this.closestPB.bp) {
      drawMarker(ctx, this.closestPB.pt, '#ffd166', "CA'", this.game.camera.zoom);
    }

    // Maneuver node with prograde + radial axes
    if (this.maneuver?._burnPos) {
      drawManeuverNode(
        ctx,
        this.maneuver._burnPos,
        this.maneuver._burnVel,
        this.maneuver._burnBodyPos,
        this.maneuver.prograde,
        this.maneuver.radial,
        this.game.camera.zoom
      );
    }

    // Ship position
    const s = this.game.shipState;
    if (s) {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(s.pos.x, s.pos.y, 4 / this.game.camera.zoom, 0, TAU);
      ctx.fill();
      // Velocity vector
      ctx.strokeStyle = '#77e4a1'; ctx.lineWidth = 1.5 / this.game.camera.zoom;
      const vDir = vnorm(s.vel);
      ctx.beginPath();
      ctx.moveTo(s.pos.x, s.pos.y);
      ctx.lineTo(s.pos.x + vDir.x * 30 / this.game.camera.zoom, s.pos.y + vDir.y * 30 / this.game.camera.zoom);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawPath(ctx, pts, color, width) {
  if (pts.length < 2) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.stroke();
}

function drawMarker(ctx, p, color, label, zoom) {
  ctx.save();
  ctx.fillStyle = color;
  const r = 4 / zoom;
  ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, TAU); ctx.fill();
  ctx.translate(p.x, p.y);
  ctx.scale(1 / zoom, 1 / zoom);
  ctx.fillStyle = color;
  ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
  ctx.fillText(label, 8, -6);
  ctx.restore();
}

function drawManeuverNode(ctx, p, vel, bodyPos, progDv, radDv, zoom) {
  const progDir = vnorm(vel);
  const radOut = vnorm(vsub(p, bodyPos));
  ctx.save();
  // Node hub
  ctx.fillStyle = '#ffd166';
  ctx.beginPath(); ctx.arc(p.x, p.y, 6 / zoom, 0, TAU); ctx.fill();
  // Prograde line (yellow)
  if (progDv !== 0) {
    ctx.strokeStyle = '#ffd166';
    ctx.lineWidth = 2 / zoom;
    const len = Math.min(180, Math.abs(progDv) * 0.4) / zoom;
    const tip = vadd(p, vscale(progDir, progDv >= 0 ? len : -len));
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(tip.x, tip.y); ctx.stroke();
  }
  // Radial line (teal)
  if (radDv !== 0) {
    ctx.strokeStyle = '#7ad0ff';
    ctx.lineWidth = 2 / zoom;
    const len = Math.min(180, Math.abs(radDv) * 0.4) / zoom;
    const tip = vadd(p, vscale(radOut, radDv >= 0 ? len : -len));
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(tip.x, tip.y); ctx.stroke();
  }
  // Label
  ctx.translate(p.x, p.y);
  ctx.scale(1 / zoom, 1 / zoom);
  ctx.fillStyle = '#ffd166';
  ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
  const dvMag = Math.hypot(progDv, radDv);
  ctx.fillText(`Δv ${Math.round(dvMag)} m/s`, 10, -8);
  ctx.restore();
}

function show(ids){ ids.forEach(id => document.getElementById(id).classList.remove('hidden')); }
function hide(ids){ ids.forEach(id => document.getElementById(id).classList.add('hidden')); }
