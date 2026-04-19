// Map view: predicted trajectory + maneuver chain + system overview.
import { SYSTEM, PARTS } from './data.js';

import { predictTrajectory, currentOrbit } from './trajectory.js';
import { bodyPosAt, orbitalElements } from './physics.js';
import { vadd, vsub, vscale, vmag, vnorm, vdot, v2, fmt, TAU, clamp } from './math.js';
import { drawBackdrop } from './builder.js';
import { drawBody } from './flight.js';

export class MapScene {
  constructor(game) {
    this.game = game;
    this.predictBase = null;          // from "now" up to first node (or end)
    this.predictSegs = [];            // post-node segments
    this.lastPredictAt = -1;
    this._dragging = false;
    this._bind();
  }

  get maneuvers() {
    return this.game.shipState ? this.game.shipState.maneuvers : [];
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

    document.getElementById('man-add').onclick = () => {
      const m = this.maneuvers;
      if (m.length === 0) m.push({ dt: 30, prograde: 0, radial: 0 });
      else m[0] = { dt: 30, prograde: 0, radial: 0 };
      this.recompute(); this._refreshInfo();
    };
    document.getElementById('man-queue').onclick = () => {
      const m = this.maneuvers;
      if (m.length === 0) this.game.toast('Add an active node first.', 'bad');
      else if (m.length >= 2) this.game.toast('Queue already full (2 nodes max).', 'bad');
      else {
        m.push({ dt: Math.max(60, m[0].dt + 300), prograde: 0, radial: 0 });
        this.recompute(); this._refreshInfo();
      }
    };
    document.getElementById('man-promote').onclick = () => {
      const m = this.maneuvers;
      if (m.length < 2) return;
      m.shift();
      this.recompute(); this._refreshInfo();
    };
    document.getElementById('man-clear').onclick = () => {
      this.maneuvers.length = 0;
      this.recompute(); this._refreshInfo();
    };
    const activeNode = () => this.maneuvers[0];
    const bump = (field, step) => {
      const n = activeNode();
      if (!n) return;
      n[field] = (n[field] || 0) + step;
      this.recompute(); this._refreshInfo();
    };
    document.getElementById('man-prog-plus').onclick  = () => bump('prograde', +25);
    document.getElementById('man-prog-minus').onclick = () => bump('prograde', -25);
    document.getElementById('man-rad-plus').onclick   = () => bump('radial',   +25);
    document.getElementById('man-rad-minus').onclick  = () => bump('radial',   -25);
    document.getElementById('man-t-plus').onclick  = () => {
      const n = activeNode();
      if (!n) return;
      n.dt = Math.max(1, n.dt * 1.5);
      this.recompute(); this._refreshInfo();
    };
    document.getElementById('man-t-minus').onclick = () => {
      const n = activeNode();
      if (!n) return;
      n.dt = Math.max(1, n.dt / 1.5);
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

  // Recompute trajectory chain: base from now → first node, then per-node post-burn segment.
  recompute() {
    const s = this.game.shipState;
    if (!s) return;
    const horizon = 3600 * 24;
    this.predictBase = predictTrajectory(s.pos, s.vel, s.time, SYSTEM, {
      maxSteps: 1600, maxTime: horizon
    });
    this.predictSegs = [];
    let cursorPos = { x: s.pos.x, y: s.pos.y };
    let cursorVel = { x: s.vel.x, y: s.vel.y };
    let cursorTime = s.time;
    let cumulativeDt = 0;
    for (let idx = 0; idx < this.maneuvers.length; idx++) {
      const n = this.maneuvers[idx];
      const pts = idx === 0 ? this.predictBase.points : this.predictSegs[idx - 1].points;
      // n.dt is relative to the previous node's burn time (or "now" for first).
      const target = n.dt;
      let lastIdx = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        if (pts[i].t <= target && pts[i + 1].t >= target) { lastIdx = i; break; }
      }
      const pt = pts[lastIdx];
      const next = pts[lastIdx + 1] || pt;
      const prev = pts[Math.max(0, lastIdx - 1)];
      const segDt = (next.t - prev.t) || 1;
      const vAt = { x: (next.x - prev.x) / segDt, y: (next.y - prev.y) / segDt };
      const dom = SYSTEM[pt.body] || s.primary;
      const bp = bodyPosAt(dom, cursorTime + pt.t, SYSTEM);
      const vDir = vnorm(vAt);
      const radOut = vnorm(vsub({ x: pt.x, y: pt.y }, bp));
      const dvVec = vadd(vscale(vDir, n.prograde || 0), vscale(radOut, n.radial || 0));
      const vNew = vadd(vAt, dvVec);
      n._burnPos = { x: pt.x, y: pt.y };
      n._burnVel = vAt;
      n._dvVec = dvVec;
      n._dvMag = vmag(dvVec);
      n._burnBody = dom;
      n._burnBodyPos = bp;
      // Absolute burn time on ship's clock — used by flight HUD countdown.
      n.t0 = cursorTime + pt.t;
      // Estimated burn time using current thrust/isp.
      const thrustNow = this._estCurrentThrust();
      const ispNow = this._estCurrentIsp();
      if (n._dvMag > 0 && thrustNow > 0 && ispNow > 0 && s.mass > 0) {
        const expFrac = Math.exp(-n._dvMag / (ispNow * 9.81));
        const mFinal = s.mass * expFrac;
        n.burnTime = (s.mass - mFinal) * ispNow * 9.81 / thrustNow;
      } else n.burnTime = 0;
      // Predict the post-burn segment.
      const seg = predictTrajectory(n._burnPos, vNew, n.t0, SYSTEM, { maxSteps: 1400, maxTime: horizon });
      this.predictSegs.push(seg);
      cursorPos = n._burnPos; cursorVel = vNew; cursorTime = n.t0; cumulativeDt = 0;
    }

    // Closest approach evaluated on the final trajectory (post-last-burn or base).
    this.closest = null;
    if (this.game.target) {
      const tBody = SYSTEM[this.game.target];
      if (tBody) {
        const final = this.predictSegs.length > 0 ? this.predictSegs[this.predictSegs.length - 1] : this.predictBase;
        const startT = this.maneuvers.length > 0 ? this.maneuvers[this.maneuvers.length - 1].t0 : s.time;
        let best = { r: Infinity };
        for (const pt of final.points) {
          const bp = bodyPosAt(tBody, startT + pt.t, SYSTEM);
          const d = vmag(vsub({ x: pt.x, y: pt.y }, bp));
          if (d < best.r) best = { r: d, pt, bp };
        }
        this.closest = best;
      }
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
    const s = this.game.shipState;
    if (s && Math.abs(s.time - this.lastPredictAt) > 5) this.recompute();
  }

  _refreshInfo() {
    const s = this.game.shipState;
    const el = document.getElementById('map-info');
    if (!s) { el.innerHTML = ''; return; }
    const orb = currentOrbit(s, SYSTEM);
    let post = null;
    const last = this.maneuvers[this.maneuvers.length - 1];
    if (last && last._burnPos) {
      const body = last._burnBody;
      const bp = last._burnBodyPos;
      const vNew = vadd(last._burnVel, last._dvVec);
      const elPB = orbitalElements(last._burnPos, vNew, body.mu, bp);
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

    // Closest-approach info (last segment)
    const closestEl = document.getElementById('closest-info');
    if (this.game.target && this.closest) {
      const target = SYSTEM[this.game.target];
      const d = this.closest.r - target.radius;
      const startT = this.maneuvers.length > 0 ? this.maneuvers[this.maneuvers.length - 1].t0 - s.time : 0;
      closestEl.innerHTML = `Closest ${target.name}: <b class="${d < target.soi ? 'ok' : 'warn'}">${fmt.dist(d)}</b> at T+${fmt.time(startT + this.closest.pt.t)}`;
    } else {
      closestEl.innerHTML = '';
    }

    // Active maneuver readout
    const n = this.maneuvers[0];
    if (n) {
      document.getElementById('man-prog').textContent = `${(n.prograde||0) >= 0 ? '+' : ''}${n.prograde || 0} m/s`;
      document.getElementById('man-rad').textContent  = `${(n.radial||0)   >= 0 ? '+' : ''}${n.radial || 0} m/s`;
      document.getElementById('man-t').textContent    = `T+${fmt.time(n.dt)}`;
      const burnInfo = document.getElementById('man-burn-info');
      const dvMag = n._dvMag || 0;
      let html = `<b>Δv ${fmt.dv(dvMag)}</b>`;
      if (n.burnTime > 0) html += ` · burn ${n.burnTime.toFixed(1)} s · start burn ~${fmt.time(Math.max(0, n.dt - n.burnTime/2))}`;
      if (this.maneuvers.length > 1) {
        const q = this.maneuvers[1];
        html += `<br><span style="color:var(--ink-dim)">+ queued: Δv ${fmt.dv(q._dvMag || 0)} · T+${fmt.time(n.dt + q.dt)}</span>`;
      }
      burnInfo.innerHTML = html;
      document.getElementById('man-which').textContent =
        this.maneuvers.length === 1 ? 'Active node' : 'Editing active · 1 queued';
    } else {
      document.getElementById('man-prog').textContent = '0 m/s';
      document.getElementById('man-rad').textContent  = '0 m/s';
      document.getElementById('man-t').textContent    = 'T+0s';
      document.getElementById('man-burn-info').innerHTML = '';
      document.getElementById('man-which').textContent = 'No nodes planned.';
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
      if (b.parent && b.soi && isFinite(b.soi)) {
        ctx.strokeStyle = 'rgba(255,209,102,0.18)';
        ctx.lineWidth = 1 / this.game.camera.zoom;
        ctx.beginPath(); ctx.arc(bp.x, bp.y, b.soi, 0, TAU); ctx.stroke();
      }
      ctx.save();
      ctx.translate(bp.x, bp.y);
      ctx.scale(1 / this.game.camera.zoom, 1 / this.game.camera.zoom);
      ctx.fillStyle = '#cdd5e3';
      ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
      ctx.fillText(b.name, b.radius * this.game.camera.zoom + 6, -8);
      ctx.restore();
    }

    // Base trajectory
    if (this.predictBase) drawPath(ctx, this.predictBase.points, '#5ad1ff', 1.5 / this.game.camera.zoom);
    // Maneuver segments — first = yellow (primary), second = dim orange (queued)
    const segColors = ['#ffd166', '#ff9a3a'];
    for (let i = 0; i < this.predictSegs.length; i++) {
      const seg = this.predictSegs[i];
      drawPath(ctx, seg.points, segColors[i] || '#ff9a3a', (i === 0 ? 1.5 : 1.1) / this.game.camera.zoom);
    }

    // Apo/peri markers on base and last segment
    if (this.predictBase?.maxR?.p) drawMarker(ctx, this.predictBase.maxR.p, '#5ad1ff', 'Ap', this.game.camera.zoom);
    if (this.predictBase?.minR?.p) drawMarker(ctx, this.predictBase.minR.p, '#5ad1ff', 'Pe', this.game.camera.zoom);
    const lastSeg = this.predictSegs[this.predictSegs.length - 1];
    if (lastSeg?.maxR?.p) drawMarker(ctx, lastSeg.maxR.p, '#ffd166', "Ap'", this.game.camera.zoom);
    if (lastSeg?.minR?.p) drawMarker(ctx, lastSeg.minR.p, '#ffd166', "Pe'", this.game.camera.zoom);

    // SOI events on each segment
    const allSegs = [this.predictBase, ...this.predictSegs].filter(Boolean);
    for (const seg of allSegs) {
      if (!seg.events) continue;
      for (const ev of seg.events) {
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

    // Closest-approach marker
    if (this.closest?.pt && this.closest.bp) {
      drawMarker(ctx, this.closest.pt, '#ffa24a', 'CA', this.game.camera.zoom);
      ctx.strokeStyle = 'rgba(255,162,74,0.5)';
      ctx.lineWidth = 1 / this.game.camera.zoom;
      ctx.setLineDash([6 / this.game.camera.zoom, 6 / this.game.camera.zoom]);
      ctx.beginPath();
      ctx.moveTo(this.closest.pt.x, this.closest.pt.y);
      ctx.lineTo(this.closest.bp.x, this.closest.bp.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Maneuver nodes
    for (let i = 0; i < this.maneuvers.length; i++) {
      const n = this.maneuvers[i];
      if (!n._burnPos) continue;
      drawManeuverNode(
        ctx, n._burnPos, n._burnVel, n._burnBodyPos,
        n.prograde || 0, n.radial || 0,
        this.game.camera.zoom,
        i === 0 ? '#ffd166' : '#ff9a3a',
        i === 0 ? 'N1' : 'N2'
      );
    }

    // Ship position
    const s = this.game.shipState;
    if (s) {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(s.pos.x, s.pos.y, 4 / this.game.camera.zoom, 0, TAU);
      ctx.fill();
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

function drawManeuverNode(ctx, p, vel, bodyPos, progDv, radDv, zoom, color, label) {
  const progDir = vnorm(vel);
  const radOut = vnorm(vsub(p, bodyPos));
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(p.x, p.y, 6 / zoom, 0, TAU); ctx.fill();
  if (progDv !== 0) {
    ctx.strokeStyle = color; ctx.lineWidth = 2 / zoom;
    const len = Math.min(180, Math.abs(progDv) * 0.4) / zoom;
    const tip = vadd(p, vscale(progDir, progDv >= 0 ? len : -len));
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(tip.x, tip.y); ctx.stroke();
  }
  if (radDv !== 0) {
    ctx.strokeStyle = '#7ad0ff'; ctx.lineWidth = 2 / zoom;
    const len = Math.min(180, Math.abs(radDv) * 0.4) / zoom;
    const tip = vadd(p, vscale(radOut, radDv >= 0 ? len : -len));
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(tip.x, tip.y); ctx.stroke();
  }
  ctx.translate(p.x, p.y);
  ctx.scale(1 / zoom, 1 / zoom);
  ctx.fillStyle = color;
  ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
  const dvMag = Math.hypot(progDv, radDv);
  ctx.fillText(`${label}  Δv ${Math.round(dvMag)} m/s`, 10, -8);
  ctx.restore();
}

function show(ids){ ids.forEach(id => document.getElementById(id).classList.remove('hidden')); }
function hide(ids){ ids.forEach(id => document.getElementById(id).classList.add('hidden')); }
