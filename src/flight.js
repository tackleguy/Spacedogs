// Flight scene: launch, control, simulate, render.
import { PARTS, SYSTEM } from './data.js';
import { buildCraft, craftStats } from './rocket.js';
import { PART_RENDER, drawChuteCanopy } from './partrender.js';
import { flightStep, atmDensity, bodyPosAt, orbitalElements } from './physics.js';
import { vadd, vsub, vscale, vmag, vnorm, vdot, v2, TAU, fmt, clamp, lerp } from './math.js';
import { drawBackdrop } from './builder.js';

const WARP_LEVELS = [1, 2, 5, 20, 100, 1000, 10000, 100000];

export class FlightScene {
  constructor(game) {
    this.game = game;
    this.state = null;
    this.warpIdx = 0;
    this.cameraDistOverride = null;
    this.flashMsg = '';
    this.flashT = 0;
    this.shake = 0;
    this._bind();
  }

  enter(opts = {}) {
    show(['flight-hud', 'flight-touch']);
    hide(['builder-ui', 'stages-ui', 'map-ui', 'career-ui']);
    this.game.setSceneLabel('Launch');
    if (this.game.shipState) {
      this.state = this.game.shipState;
    } else {
      this.state = this._initialState(this.game.save.craft);
      this.game.shipState = this.state;
    }
    this.warpIdx = 0;
    this.game.camera.follow = () => this.state.pos;
    this.game.camera.targetZoom = 8;
    this.game.camera.update(0, true);
  }
  exit() {
    hide(['flight-hud', 'flight-touch']);
  }

  _initialState(craft) {
    const inst = buildCraft(craft.parts);
    const stats = craftStats(inst);
    const primary = SYSTEM.kerbin;
    // Sit on top of planet (north pole in our convention: angle = -PI/2 from +x axis)
    const surfAng = -Math.PI / 2;
    const dist = primary.radius + (stats.bottomY - stats.comY);
    const pos = { x: Math.cos(surfAng) * dist, y: Math.sin(surfAng) * dist };
    const upVec = vnorm(pos);
    const angle = Math.atan2(upVec.x, -upVec.y); // heading == upVec
    // Surface co-rotation: linear vel = omega × r
    const omega = TAU / primary.rotPeriod;
    const tang = { x: -upVec.y, y: upVec.x };
    const vel = vscale(tang, omega * dist);
    const state = {
      inst, primary, primaryPos: { x: 0, y: 0 },
      pos, vel, angle, angVel: 0,
      throttle: 0, throttleTarget: 0,
      currentStage: 0,
      maxStage: Math.max(...inst.map(i => i.stage)) + 1,
      status: 'prelaunch', // prelaunch | flying | landed | crashed
      time: 0,
      missionTime: 0,
      poolFuel: 0, poolFuelCap: 0,
      dryMass: 0, mass: 0,
      dragArea: 0, chuteDragArea: 0,
      dynP: 0, alt: 0, r: dist,
      particles: [],
      maxAlt: 0, maxSpd: 0, lastDynP: 0,
      messages: [],
      crashed: false,
      stageDebris: [],
      surfRefAng: surfAng,    // start angle for landing detection / "home"
      surfRefDist: primary.radius,
      stats
    };
    this._recomputeAggregates(state);
    return state;
  }

  _recomputeAggregates(state) {
    let dry = 0, srbF = 0, poolCap = 0, drag = 0, chute = 0;
    for (const i of state.inst) {
      if (i.attached === false) continue;
      const p = PARTS[i.partId];
      dry += p.dryMass || 0;
      if (p.kind === 'tank') poolCap += p.fuel || 0;
      if (p.kind === 'srb') srbF += i.fuel;
      drag += (p.drag || 0.2) * (p.width || 1);
      if (p.kind === 'chute' && i.chuteState === 'deployed') {
        chute += (p.deployedDrag || 0) * (p.width || 1);
      }
    }
    if (state.poolFuelCap === 0 && state.poolFuel === 0) {
      state.poolFuelCap = poolCap;
      state.poolFuel = poolCap;
    } else {
      state.poolFuelCap = poolCap;
      state.poolFuel = Math.min(state.poolFuel, poolCap);
    }
    state.dryMass = dry;
    state.mass = dry + state.poolFuel + srbF;
    state.dragArea = drag;
    state.chuteDragArea = chute;

    // Refresh COM each call so renderer & physics stay in sync after staging.
    let comNum = 0, totM = 0;
    const poolFrac = state.poolFuelCap > 0 ? state.poolFuel / state.poolFuelCap : 0;
    for (const i of state.inst) {
      if (i.attached === false) continue;
      const p = PARTS[i.partId];
      let m = p.dryMass || 0;
      if (p.kind === 'tank') m += (p.fuel || 0) * poolFrac;
      if (p.kind === 'srb') m += i.fuel;
      comNum += m * i.localY;
      totM += m;
    }
    state.comY = totM > 0 ? comNum / totM : 0;
  }

  _activeEngines(state) {
    const out = [];
    for (const i of state.inst) {
      if (i.attached === false) continue;
      if (!i.active) continue;
      const p = PARTS[i.partId];
      if (p.kind === 'engine') {
        if (state.poolFuel > 0) out.push(i);
      } else if (p.kind === 'srb') {
        if (i.fuel > 0) out.push(i);
      }
    }
    return out;
  }

  _bind() {
    document.getElementById('hud-stage-btn').onclick = () => this.fireStage();
    document.getElementById('tp-left').onpointerdown = () => this._tpLeft = true;
    document.getElementById('tp-left').onpointerup = () => this._tpLeft = false;
    document.getElementById('tp-left').onpointerleave = () => this._tpLeft = false;
    document.getElementById('tp-right').onpointerdown = () => this._tpRight = true;
    document.getElementById('tp-right').onpointerup = () => this._tpRight = false;
    document.getElementById('tp-right').onpointerleave = () => this._tpRight = false;
    document.getElementById('tp-warp-up').onclick = () => this.changeWarp(+1);
    document.getElementById('tp-warp-down').onclick = () => this.changeWarp(-1);

    this.game.input.on('wheel', e => {
      if (this.game.scene !== this) return;
      this.game.camera.zoomBy(e.deltaY < 0 ? 1.2 : 1 / 1.2);
    });
    this.game.input.on('key', e => {
      if (this.game.scene !== this || e.type !== 'down') return;
      const k = e.key;
      if (k === ' ') this.fireStage();
      else if (k === 'z') this.state.throttleTarget = 1;
      else if (k === 'x') this.state.throttleTarget = 0;
      else if (k === ',' || k === '<') this.changeWarp(-1);
      else if (k === '.' || k === '>') this.changeWarp(+1);
      else if (k === 'm') this.game.switchScene('map');
      else if (k === 'b') this.game.switchScene('builder');
      else if (k === 't') {
        const idle = this.state.status === 'prelaunch' || this.state.status === 'flying';
        if (idle) this.fireStage(); // shortcut for first launch press
      }
    });
  }

  changeWarp(delta) {
    if (this.state.status === 'crashed') return;
    // Don't allow warp if engines firing or in low atmosphere
    const dom = this.state.primary;
    const inAtm = dom.atm && this.state.alt < dom.atm.height;
    const engOn = this._activeEngines(this.state).length > 0 && this.state.throttle > 0.001;
    let nx = this.warpIdx + delta;
    nx = clamp(nx, 0, WARP_LEVELS.length - 1);
    if (engOn && WARP_LEVELS[nx] > 1) {
      this.game.toast('Cannot warp while burning.', 'bad'); return;
    }
    if (inAtm && WARP_LEVELS[nx] > 5) {
      this.game.toast('Warp limited inside atmosphere.', 'bad');
      nx = Math.min(nx, 2); // index 2 = 5x
    }
    this.warpIdx = nx;
  }

  fireStage() {
    const s = this.state;
    if (s.status === 'crashed') return;
    if (s.status === 'prelaunch') s.status = 'flying';
    const sid = s.currentStage;
    let didSomething = false;
    // Activate engines/srbs in this stage
    for (const i of s.inst) {
      if (i.attached === false) continue;
      if (i.stage !== sid) continue;
      const p = PARTS[i.partId];
      if (p.kind === 'engine' || p.kind === 'srb') {
        i.active = true; didSomething = true;
      }
      if (p.kind === 'chute') {
        i.chuteState = 'deploying';
        i.chuteT = 0;
        didSomething = true;
      }
    }
    // Decouplers in this stage
    const decs = s.inst.filter(i => i.attached !== false && i.stage === sid && PARTS[i.partId].kind === 'decoupler');
    for (const dec of decs) {
      // Find parts BELOW this decoupler in the stack (higher localY)
      const dropped = s.inst.filter(i => i.attached !== false && i !== dec && i.localY > dec.localY + 0.001);
      for (const d of dropped) d.attached = false;
      dec.attached = false;
      // Apply tiny pop-impulse
      const upVec = vnorm(s.pos);
      s.vel = vadd(s.vel, vscale(upVec, 1.5));
      // Spawn one debris cluster as decoration
      s.stageDebris.push({
        pos: { x: s.pos.x, y: s.pos.y },
        vel: vadd(s.vel, vscale(upVec, -2)),
        angle: s.angle, angVel: 0.3,
        ttl: 8, parts: dropped.map(d => ({ ...d }))
      });
      didSomething = true;
    }
    if (didSomething) {
      this._recomputeAggregates(s);
      s.currentStage++;
      this.flash(`STAGE ${sid} ▶`, 1.0);
    }
  }

  flash(msg, t) { this.flashMsg = msg; this.flashT = t; }

  // Tick: pump physics with multiple sub-steps when warping.
  update(dt) {
    const s = this.state;
    if (!s) return;
    // Throttle target from keys
    if (this.game.input.isDown('w') || this.game.input.isDown('arrowup')) {
      s.throttleTarget = clamp(s.throttleTarget + 0.9 * dt, 0, 1);
    }
    if (this.game.input.isDown('s') || this.game.input.isDown('arrowdown')) {
      s.throttleTarget = clamp(s.throttleTarget - 0.9 * dt, 0, 1);
    }
    s.throttle = lerp(s.throttle, s.throttleTarget, clamp(dt * 6, 0, 1));

    // Rotate
    let rotDir = 0;
    if (this.game.input.isDown('a') || this.game.input.isDown('arrowleft') || this._tpLeft) rotDir -= 1;
    if (this.game.input.isDown('d') || this.game.input.isDown('arrowright') || this._tpRight) rotDir += 1;
    if (this.game.input.isDown('q')) rotDir -= 0.4;
    if (this.game.input.isDown('e')) rotDir += 0.4;
    const rotSpd = (this.game.input.isDown('shift') ? 0.5 : 1.4) * (this.state.alt < 70_000 && this.state.alt > 0 ? 0.7 : 1.0);
    s.angVel = rotDir * rotSpd;
    s.angle += s.angVel * dt;
    if (s.angle > Math.PI) s.angle -= TAU;
    if (s.angle < -Math.PI) s.angle += TAU;

    // Physics — fixed substeps
    if (s.status === 'flying' || s.status === 'prelaunch') {
      const warp = WARP_LEVELS[this.warpIdx];
      const subSteps = warp <= 5 ? 2 : warp <= 100 ? 4 : warp <= 1000 ? 8 : 16;
      const baseDt = (1 / 60) * warp;
      const stepDt = baseDt / subSteps;
      for (let i = 0; i < subSteps; i++) {
        if (s.status === 'crashed' || s.status === 'landed') break;
        this._physicsStep(stepDt);
      }
    } else if (s.status === 'landed' || s.status === 'crashed') {
      // Allow time to flow slowly so chutes settle / explosions fade
      this._postLandingTick(dt);
    }

    // Particles + camera shake decay
    this._updateParticles(dt);
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt * 2.5);

    // Camera zoom auto-adjust based on speed
    const desiredZoom = clamp(50 / (1 + s.alt / 5000) + 1, 0.3, 60);
    if (this.cameraDistOverride == null) this.game.camera.targetZoom = desiredZoom;

    // HUD
    this._updateHud();

    // Mission tracking
    s.maxAlt = Math.max(s.maxAlt, s.alt);
    s.maxSpd = Math.max(s.maxSpd, vmag(s.vel));
    this._updateMissionFromState();

    // Flash text
    if (this.flashT > 0) this.flashT -= dt;
  }

  _postLandingTick(dt){
    // Slowly drift time forward; parachutes finish; just compute aggregates so UI updates.
    this._recomputeAggregates(this.state);
  }

  _physicsStep(dt) {
    const s = this.state;
    // Auto-burn SRB fuel and mark inactive when empty
    for (const i of s.inst) {
      if (i.attached === false) continue;
      const p = PARTS[i.partId];
      if (p.kind === 'srb' && i.active && i.fuel > 0) {
        const flow = (p.thrustVac / (p.ispVac * 9.81));
        i.fuel = Math.max(0, i.fuel - flow * dt);
        if (i.fuel <= 0) i.active = false;
      }
    }
    // Liquid engine pool burn
    const liqEngs = s.inst.filter(i => i.attached !== false && i.active && PARTS[i.partId].kind === 'engine');
    if (liqEngs.length > 0 && s.poolFuel > 0 && s.throttle > 0) {
      const alt = s.alt;
      const atmP = s.primary.atm ? Math.exp(-Math.max(0, alt) / s.primary.atm.scaleH) : 0;
      let totalFlow = 0;
      for (const e of liqEngs) {
        const p = PARTS[e.partId];
        const isp = lerp(p.ispVac, p.ispSl, atmP);
        const thr = lerp(p.thrustVac, p.thrustSl, atmP) * (p.throttleable ? s.throttle : 1.0);
        totalFlow += thr / (isp * 9.81);
      }
      const burn = totalFlow * dt;
      s.poolFuel = Math.max(0, s.poolFuel - burn);
    }
    // Build active engine list for thrust integration
    const activeEngs = this._activeEngines(s);

    // Chute deploy progress
    let recompute = false;
    for (const i of s.inst) {
      if (i.attached === false) continue;
      const p = PARTS[i.partId];
      if (p.kind === 'chute' && i.chuteState === 'deploying') {
        i.chuteT += dt;
        // Safety: cut if too fast in dense atm
        const speed = vmag(s.vel);
        if (speed > p.safeDeploySpd && s.alt < 30_000) {
          // for the prototype: still deploys but slowly; can refine later
        }
        if (i.chuteT > 1.2) {
          i.chuteState = 'deployed';
          recompute = true;
        }
      }
    }
    if (recompute) this._recomputeAggregates(s);

    // Refresh aggregates (mass + COM track fuel drain & staging)
    this._recomputeAggregates(s);

    // State for flightStep
    s.activeEngines = activeEngs;
    flightStep(s, dt, s.time, SYSTEM);

    // Mission time
    s.missionTime += dt;

    // Camera shake from dynamic pressure
    if (s.dynP > 8000) this.shake = Math.max(this.shake, (s.dynP - 8000) / 30000);
    s.lastDynP = s.dynP;

    // Ground contact?
    if (s.r <= s.primary.radius) {
      this._handleGroundContact();
    }

    // SOI / tracking
    const munPos = bodyPosAt(SYSTEM.mun, s.time, SYSTEM);
    const dToMun = vmag(vsub(s.pos, munPos));
    if (dToMun < SYSTEM.mun.soi) {
      if (!s.munEntered) {
        s.munEntered = true;
        this.game.toast('Entered Mun SOI', 'good');
      }
    }
  }

  _handleGroundContact() {
    const s = this.state;
    const upVec = vnorm(vsub(s.pos, s.primaryPos));
    const vRel = s.vel; // ignore surface rotation contribution here for impact eval
    const vUp = vdot(vRel, upVec);
    const vDown = -vUp;
    const speed = vmag(vRel);
    // Snap to surface
    s.pos = vscale(upVec, s.primary.radius + 0.5);
    s.vel = { x: 0, y: 0 };
    s.angVel = 0;
    s.r = s.primary.radius + 0.5;
    s.alt = 0.5;
    // Survival check
    const hasLegs = s.inst.some(i => i.attached !== false && PARTS[i.partId].kind === 'legs');
    const hasChuteDeployed = s.inst.some(i => i.attached !== false && PARTS[i.partId].kind === 'chute' && i.chuteState === 'deployed');
    let safeSpd = 8;
    if (hasLegs) safeSpd = 12;
    if (hasChuteDeployed) safeSpd = 14;
    if (vDown > safeSpd) {
      s.status = 'crashed';
      s.crashed = true;
      this._explosion(s.pos, 1.5);
      this.game.toast(`Crashed at ${vDown.toFixed(0)} m/s`, 'bad');
    } else {
      s.status = 'landed';
      this.game.toast(`Touchdown — ${vDown.toFixed(1)} m/s`, 'good');
      // Mission flags
      const bodyId = s.primary.id;
      if (bodyId === 'mun') s.munLanded = true;
      if (bodyId === 'kerbin' && s.munEntered) s.munReturn = true;
    }
  }

  _explosion(p, scale) {
    for (let i = 0; i < 30; i++) {
      const a = Math.random() * TAU;
      const v = 30 + Math.random() * 80;
      this.state.particles.push({
        x: p.x, y: p.y,
        vx: Math.cos(a) * v, vy: Math.sin(a) * v,
        life: 0.5 + Math.random() * 1.0, t: 0,
        size: scale * (0.6 + Math.random() * 1.2),
        color: Math.random() < 0.5 ? '#ffd166' : '#ff6d3a'
      });
    }
    this.shake = Math.max(this.shake, 1.5);
  }

  _updateParticles(dt) {
    const s = this.state;
    // Spawn engine plumes
    if (s.status === 'flying') {
      const heading = { x: Math.sin(s.angle), y: -Math.cos(s.angle) };
      for (const e of this._activeEngines(s)) {
        const p = PARTS[e.partId];
        const eyLocal = e.localY - s.comY + (p.height * 0.5);
        const ex = s.pos.x + heading.x * (-eyLocal);
        const ey = s.pos.y + heading.y * (-eyLocal);
        const thrustFrac = p.kind === 'srb' ? 1 : s.throttle;
        const n = Math.floor(thrustFrac * (p.width * 5));
        for (let i = 0; i < n; i++) {
          const spread = 0.25 + (Math.random() - 0.5) * 0.4;
          const dir = -s.angle + Math.PI + (Math.random() - 0.5) * 0.25;
          const v = (40 + Math.random() * 60) * (0.6 + thrustFrac * 0.6);
          s.particles.push({
            x: ex + (Math.random() - 0.5) * p.width * 0.3,
            y: ey + (Math.random() - 0.5) * p.width * 0.1,
            vx: s.vel.x + Math.sin(dir) * v,
            vy: s.vel.y - Math.cos(dir) * v,
            life: 0.4 + Math.random() * 0.4, t: 0,
            size: 0.3 + Math.random() * 0.8,
            color: Math.random() < 0.7 ? '#ffd166' : '#ff8a3a'
          });
        }
      }
    }
    // Update
    for (let i = s.particles.length - 1; i >= 0; i--) {
      const pt = s.particles[i];
      pt.t += dt;
      if (pt.t >= pt.life) { s.particles.splice(i, 1); continue; }
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vx *= 0.96;
      pt.vy *= 0.96;
    }
    if (s.particles.length > 600) s.particles.splice(0, s.particles.length - 600);
    // Stage debris fall
    for (let i = s.stageDebris.length - 1; i >= 0; i--) {
      const d = s.stageDebris[i];
      d.ttl -= dt;
      if (d.ttl <= 0) { s.stageDebris.splice(i, 1); continue; }
      // simple gravity using primary
      const g = vscale(vnorm(vsub(s.primaryPos, d.pos)), s.primary.mu / Math.max(1, vmag(vsub(s.primaryPos, d.pos))**2));
      d.vel = vadd(d.vel, vscale(g, dt));
      d.pos = vadd(d.pos, vscale(d.vel, dt));
      d.angle += d.angVel * dt;
    }
  }

  _updateHud() {
    const s = this.state;
    const upVec = vnorm(vsub(s.pos, s.primaryPos));
    const vUp = vdot(s.vel, upVec);
    const speed = vmag(s.vel);
    const el = (id) => document.getElementById(id);
    el('hud-alt').textContent  = fmt.dist(s.alt);
    el('hud-vel').textContent  = fmt.speed(speed);
    el('hud-vs').textContent   = fmt.speed(vUp);
    let twr = 0;
    let thrustNow = 0;
    for (const e of this._activeEngines(s)) {
      const p = PARTS[e.partId];
      const atmP = s.primary.atm ? Math.exp(-Math.max(0, s.alt) / s.primary.atm.scaleH) : 0;
      thrustNow += lerp(p.thrustVac, p.thrustSl, atmP) * (p.throttleable ? s.throttle : 1);
    }
    const gAcc = s.primary.mu / (s.r * s.r);
    twr = thrustNow / (s.mass * gAcc);
    el('hud-twr').textContent  = isFinite(twr) ? twr.toFixed(2) : '—';

    // Estimated remaining ΔV (single-stage approx)
    let totalFuel = s.poolFuel;
    let srbFuel = 0;
    for (const i of s.inst) if (i.attached !== false && PARTS[i.partId].kind === 'srb') srbFuel += i.fuel;
    const ispNum = this._activeEngines(s).reduce((a, e) => {
      const p = PARTS[e.partId]; return a + p.ispVac * p.thrustVac;
    }, 0);
    const ispDen = this._activeEngines(s).reduce((a, e) => a + PARTS[e.partId].thrustVac, 0);
    const ispAvg = ispDen > 0 ? ispNum / ispDen : 0;
    const dv = (ispAvg > 0 && totalFuel + srbFuel > 0) ?
      ispAvg * 9.81 * Math.log(s.mass / Math.max(0.01, s.mass - totalFuel - srbFuel)) : 0;
    el('hud-dv').textContent = fmt.dv(dv);

    const orbit = orbitalElements(s.pos, s.vel, s.primary.mu, s.primaryPos);
    el('hud-apo').textContent  = isFinite(orbit.apo) && orbit.apo > 0 ? fmt.dist(orbit.apo - s.primary.radius) : '—';
    el('hud-peri').textContent = isFinite(orbit.peri) && orbit.peri > 0 ? fmt.dist(orbit.peri - s.primary.radius) : '—';
    el('hud-warp').textContent = WARP_LEVELS[this.warpIdx] + '×';
    el('hud-throttle').textContent = (s.throttle * 100).toFixed(0) + '%';
    el('hud-throttle-fill').style.width = (s.throttle * 100).toFixed(1) + '%';
    el('hud-next-stage').textContent = s.currentStage < s.maxStage ? `Next: stage ${s.currentStage}` : 'No more stages';
  }

  _updateMissionFromState() {
    const s = this.state;
    const m = this.game.mission;
    m.maxAlt = Math.max(m.maxAlt, s.alt);
    m.maxSpd = Math.max(m.maxSpd, vmag(s.vel));
    const orbit = orbitalElements(s.pos, s.vel, s.primary.mu, s.primaryPos);
    if (s.primary.id === 'kerbin' && orbit.peri - s.primary.radius > 70_000 && orbit.apo - s.primary.radius > 70_000) {
      m.orbitAchieved = true;
    }
    if (s.munEntered) m.munEntered = true;
    if (s.status === 'landed') {
      const hasPod = s.inst.some(i => i.attached !== false && PARTS[i.partId].kind === 'command');
      if (hasPod) {
        m.safeLanding = true;
        if (s.primary.id === 'mun') m.munLanded = true;
        if (s.primary.id === 'kerbin' && m.munEntered) m.munReturn = true;
      }
    }
    this.game.checkContracts();
  }

  draw(ctx) {
    const w = this.game.vw, h = this.game.vh;
    drawBackdrop(ctx, w, h);
    // Camera shake
    ctx.save();
    if (this.shake > 0) {
      ctx.translate((Math.random() - 0.5) * this.shake * 8, (Math.random() - 0.5) * this.shake * 8);
    }
    this.game.camera.apply(ctx, w, h);

    // Draw all bodies (planets + moons)
    for (const id in SYSTEM) {
      const b = SYSTEM[id];
      const bp = bodyPosAt(b, this.state.time, SYSTEM);
      drawBody(ctx, b, bp, this.game.camera.zoom);
    }

    // Draw stage debris
    for (const d of this.state.stageDebris) {
      ctx.save();
      ctx.translate(d.pos.x, d.pos.y);
      ctx.rotate(d.angle);
      // simple gray block
      ctx.fillStyle = 'rgba(180,190,210,0.7)';
      ctx.fillRect(-0.6, -0.6, 1.2, 1.2);
      ctx.restore();
    }

    // Draw rocket
    const s = this.state;
    ctx.save();
    ctx.translate(s.pos.x, s.pos.y);
    ctx.rotate(s.angle);
    for (const i of s.inst) {
      if (i.attached === false) continue;
      const p = PARTS[i.partId];
      const fn = PART_RENDER[i.partId];
      if (!fn) continue;
      ctx.save();
      ctx.translate(0, i.localY - s.comY);
      const fuelFrac = p.kind === 'tank' ? (s.poolFuelCap > 0 ? s.poolFuel / s.poolFuelCap : 1)
        : p.kind === 'srb' ? (i.fuel / Math.max(0.01, p.fuel)) : 1;
      fn(ctx, p, { fuelFrac, deployed: i.chuteState === 'deployed' });
      // Deployed parachute canopy
      if (p.kind === 'chute' && i.chuteState === 'deployed') {
        drawChuteCanopy(ctx, 0, -p.height * 0.6 - 0.5, 1.6, '#d45a5a');
      }
      ctx.restore();
    }
    ctx.restore();

    // Particles
    for (const pt of s.particles) {
      const a = 1 - pt.t / pt.life;
      ctx.fillStyle = pt.color;
      ctx.globalAlpha = a;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    ctx.restore();

    // Flash message overlay
    if (this.flashT > 0) {
      ctx.fillStyle = `rgba(255,209,102,${clamp(this.flashT, 0, 1)})`;
      ctx.font = '700 22px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(this.flashMsg, w / 2, 110);
      ctx.textAlign = 'left';
    }

    // High dynP warning
    if (s.dynP > 12_000 && s.status === 'flying') {
      ctx.fillStyle = 'rgba(255,109,109,0.9)';
      ctx.font = '700 14px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('⚠ MAX Q', w / 2, 60);
      ctx.textAlign = 'left';
    }

    // Status banner
    if (s.status === 'crashed') {
      this._banner(ctx, w, h, 'CRAFT DESTROYED', '#ff6d6d', 'Press B to return to hangar.');
    } else if (s.status === 'landed') {
      this._banner(ctx, w, h, 'TOUCHDOWN', '#77e4a1', 'Press B to recover & build next.');
    }
  }

  _banner(ctx, w, h, msg, color, sub) {
    ctx.fillStyle = 'rgba(5,8,15,0.7)';
    ctx.fillRect(w / 2 - 200, h / 2 - 50, 400, 100);
    ctx.strokeStyle = color; ctx.lineWidth = 2;
    ctx.strokeRect(w / 2 - 200, h / 2 - 50, 400, 100);
    ctx.fillStyle = color;
    ctx.font = '700 24px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(msg, w / 2, h / 2 - 5);
    ctx.fillStyle = '#cdd5e3';
    ctx.font = '13px ui-sans-serif, system-ui, sans-serif';
    ctx.fillText(sub, w / 2, h / 2 + 22);
    ctx.textAlign = 'left';
  }
}

// Draw a celestial body with surface, atmosphere glow.
export function drawBody(ctx, body, pos, zoom) {
  ctx.save();
  ctx.translate(pos.x, pos.y);
  // Atmosphere glow
  if (body.atm) {
    const ah = body.atm.height;
    const grd = ctx.createRadialGradient(0, 0, body.radius, 0, 0, body.radius + ah);
    grd.addColorStop(0, 'rgba(120,180,255,0.35)');
    grd.addColorStop(1, 'rgba(120,180,255,0)');
    ctx.fillStyle = grd;
    ctx.beginPath(); ctx.arc(0, 0, body.radius + ah, 0, Math.PI * 2); ctx.fill();
  }
  // Body
  const grd = ctx.createRadialGradient(-body.radius * 0.4, -body.radius * 0.4, body.radius * 0.1, 0, 0, body.radius * 1.05);
  grd.addColorStop(0, body.color);
  grd.addColorStop(1, body.color2);
  ctx.fillStyle = grd;
  ctx.beginPath(); ctx.arc(0, 0, body.radius, 0, Math.PI * 2); ctx.fill();
  // Land/sea hint for kerbin (tiny continents)
  if (body.id === 'kerbin') {
    ctx.fillStyle = body.landColor || '#5cc28a';
    ctx.globalAlpha = 0.85;
    for (let k = 0; k < 9; k++) {
      const a = k * 0.7 + 0.4;
      const r = body.radius * 0.94;
      ctx.beginPath();
      ctx.ellipse(Math.cos(a) * r, Math.sin(a) * r, body.radius * 0.18, body.radius * 0.07, a, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  if (body.id === 'mun') {
    ctx.fillStyle = body.color2;
    ctx.globalAlpha = 0.5;
    for (let k = 0; k < 10; k++) {
      const a = k * 0.63 + 1.0;
      const r = body.radius * (0.4 + (k % 3) * 0.18);
      ctx.beginPath();
      ctx.arc(Math.cos(a) * r, Math.sin(a) * r, body.radius * (0.04 + (k % 4) * 0.02), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

function show(ids){ ids.forEach(id => document.getElementById(id).classList.remove('hidden')); }
function hide(ids){ ids.forEach(id => document.getElementById(id).classList.add('hidden')); }
