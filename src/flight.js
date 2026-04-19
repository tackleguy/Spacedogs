// Flight scene: launch, control, simulate, render.
import { PARTS, SYSTEM } from './data.js';
import { buildCraft, craftStats, fuelGroupTanks } from './rocket.js';
import { PART_RENDER, drawChuteCanopy } from './partrender.js';
import { flightStep, atmDensity, bodyPosAt, orbitalElements } from './physics.js';
import { vadd, vsub, vscale, vmag, vnorm, vdot, vrot, v2, TAU, fmt, clamp, lerp } from './math.js';
import { drawBackdrop } from './builder.js';
import { terrainElevation } from './terrain.js';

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
    this.game.camera.follow = () => {
      const sp = vmag(this.state.vel);
      const lookBoost = clamp(sp / 400, 0, 1.6) * 25 / Math.max(0.01, this.game.camera.zoom);
      const dir = vnorm(this.state.vel);
      return vadd(this.state.pos, vscale(dir, lookBoost));
    };
    this.game.camera.targetZoom = 8;
    this.game.camera.update(0, true);
    this._bindSasRow();
    this._renderSasButtons();
  }

  _bindSasRow() {
    const row = document.getElementById('sas-row');
    if (!row || row._bound) return;
    row._bound = true;
    row.querySelectorAll('button').forEach(b => {
      b.onclick = () => this.setSas(b.dataset.sas);
    });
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
    const surfR = primary.radius + terrainElevation(primary, surfAng);
    const dist = surfR + (stats.bottomY - stats.comY);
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
      dryMass: 0, mass: 0, fuel: 0, fuelCap: 0,
      dragArea: 0, chuteDragArea: 0,
      dynP: 0, alt: 0, r: dist,
      heat: 0,
      particles: [],
      maxAlt: 0, maxSpd: 0, lastDynP: 0,
      messages: [],
      crashed: false,
      stageDebris: [],
      sas: 'off',                 // off | hold | prograde | retrograde | radial-out | radial-in | surface
      surfRefAng: surfAng,
      surfRefDist: primary.radius,
      stats
    };
    this._recomputeAggregates(state);
    return state;
  }

  _recomputeAggregates(state) {
    let dry = 0, fuel = 0, fuelCap = 0, drag = 0, chute = 0;
    let topY = Infinity, bottomY = -Infinity, crossMax = 0;
    let commandTorque = 0;
    let gimbalCapacity = 0;
    let heatShieldArea = 0;
    for (const i of state.inst) {
      if (i.attached === false) continue;
      const p = PARTS[i.partId];
      dry += p.dryMass || 0;
      if (p.kind === 'tank' || p.kind === 'srb') {
        fuel += i.fuel;
        fuelCap += p.fuel || 0;
      }
      drag += (p.drag || 0.2) * (p.width || 1);
      crossMax = Math.max(crossMax, p.width || 1);
      if (p.kind === 'chute' && i.chuteState === 'deployed') {
        chute += (p.deployedDrag || 0) * (p.width || 1);
      }
      if (p.kind === 'command') commandTorque += (p.torque || 1500); // N·m
      if (p.kind === 'engine') gimbalCapacity += (p.thrustVac || 0) * (p.gimbal || 0);
      if (p.kind === 'command' || p.kind === 'pod') heatShieldArea += (p.heatShield || 1.5);
      const top = i.localY + (p.nodes.top?.y ?? -p.height / 2);
      const bot = i.localY + (p.nodes.bottom?.y ?? p.height / 2);
      if (top < topY) topY = top;
      if (bot > bottomY) bottomY = bot;
    }
    state.dryMass = dry;
    state.fuel = fuel;
    state.fuelCap = fuelCap;
    state.mass = dry + fuel;
    state.dragArea = drag;
    state.chuteDragArea = chute;
    state.commandTorque = commandTorque;
    state.gimbalCapacity = gimbalCapacity;
    state.heatShieldArea = heatShieldArea;
    state.topY = topY; state.bottomY = bottomY;
    state.crossMax = crossMax;
    state.height = bottomY - topY;

    // COM (per-instance mass × localY)
    let comNum = 0, totM = 0;
    let momentI = 0;
    for (const i of state.inst) {
      if (i.attached === false) continue;
      const p = PARTS[i.partId];
      let m = p.dryMass || 0;
      if (p.kind === 'tank' || p.kind === 'srb') m += i.fuel;
      comNum += m * i.localY;
      totM += m;
    }
    state.comY = totM > 0 ? comNum / totM : 0;
    // Moment of inertia about COM
    for (const i of state.inst) {
      if (i.attached === false) continue;
      const p = PARTS[i.partId];
      let m = p.dryMass || 0;
      if (p.kind === 'tank' || p.kind === 'srb') m += i.fuel;
      const dy = i.localY - state.comY;
      momentI += m * (p.height * p.height / 12 + dy * dy);
    }
    state.momentI = Math.max(1, momentI);
  }

  _activeEngines(state) {
    const out = [];
    for (let idx = 0; idx < state.inst.length; idx++) {
      const i = state.inst[idx];
      if (i.attached === false || !i.active) continue;
      const p = PARTS[i.partId];
      if (p.kind === 'srb') {
        if (i.fuel > 0) out.push(i);
      } else if (p.kind === 'engine') {
        const tanks = fuelGroupTanks(state.inst, idx);
        if (tanks.some(t => t.fuel > 0)) out.push(i);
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
      else if (k === 't') this.setSas(this.state.sas === 'off' ? 'hold' : 'off');
      else if (k === '1') this.setSas('prograde');
      else if (k === '2') this.setSas('retrograde');
      else if (k === '3') this.setSas('radial-out');
      else if (k === '4') this.setSas('radial-in');
      else if (k === '5') this.setSas('surface');
      else if (k === '0') this.setSas('off');
    });
  }

  setSas(mode) {
    if (!this.state) return;
    this.state.sas = mode;
    this._renderSasButtons();
    const label = {
      'off': 'SAS off', 'hold': 'SAS hold',
      'prograde': 'SAS prograde', 'retrograde': 'SAS retrograde',
      'radial-out': 'SAS radial+', 'radial-in': 'SAS radial−',
      'surface': 'SAS surface'
    }[mode] || mode;
    this.game.toast(label, mode === 'off' ? null : 'good');
  }

  _renderSasButtons() {
    const row = document.getElementById('sas-row');
    if (!row) return;
    const mode = this.state?.sas || 'off';
    row.querySelectorAll('button').forEach(b => {
      b.classList.toggle('active', b.dataset.sas === mode);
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
    // Decouplers in this stage — conserve momentum, spawn functional debris
    const decs = s.inst.filter(i => i.attached !== false && i.stage === sid && PARTS[i.partId].kind === 'decoupler');
    for (const dec of decs) {
      // Parts below this decoupler (higher localY)
      const dropped = s.inst.filter(i => i.attached !== false && i !== dec && i.localY > dec.localY + 0.001);
      if (dropped.length === 0) { dec.attached = false; continue; }
      // Masses
      const partMass = (i) => {
        const p = PARTS[i.partId];
        return (p.dryMass || 0) + (p.kind === 'tank' || p.kind === 'srb' ? i.fuel : 0);
      };
      const mLower = dropped.reduce((a, i) => a + partMass(i), 0) + partMass(dec);
      const mUpper = s.inst.filter(i => i.attached !== false && i !== dec && !dropped.includes(i)).reduce((a, i) => a + partMass(i), 0);
      const mTotal = mLower + mUpper;
      const decData = PARTS[dec.partId];
      const sepV = decData.ejectImpulse || 8;
      // Axis from upper → lower = +Y in ship's local frame (rotated by angle)
      const axisLocal = { x: 0, y: 1 };
      const axisWorld = vrot(axisLocal, s.angle);
      // Upper gets pushed along -axis, lower along +axis
      const dvU = -sepV * (mLower / mTotal);
      const dvL =  sepV * (mUpper / mTotal);

      // Local COM of dropped segment (for positioning debris visually)
      let lowerComY = 0, lowerMassSum = 0;
      for (const di of dropped) { const m = partMass(di); lowerComY += m * di.localY; lowerMassSum += m; }
      if (lowerMassSum > 0) lowerComY /= lowerMassSum;
      // Debris pos = ship pos + (lowerComY - s.comY) along axis
      const debrisOffsetWorld = vscale(axisWorld, lowerComY - s.comY);
      const debrisPos = vadd(s.pos, debrisOffsetWorld);

      // Apply impulses
      s.vel = vadd(s.vel, vscale(axisWorld, dvU));
      const debrisVel = vadd(s.vel, vscale(axisWorld, dvL - dvU)); // starts from ship, pushed the other way
      s.angVel = (s.angVel || 0) + 0.02 * (Math.random() - 0.5);

      // Detach parts
      for (const d of dropped) d.attached = false;
      dec.attached = false;

      s.stageDebris.push({
        pos: debrisPos,
        vel: debrisVel,
        angle: s.angle,
        angVel: 0.15 * (Math.random() - 0.5),
        ttl: 30,
        parts: dropped.map(d => ({ ...d, attached: true })),
        localComY: lowerComY,
        primary: s.primary,
        primaryPos: s.primaryPos
      });

      didSomething = true;
      // Small stage separation puff
      const puffCenter = vadd(s.pos, vscale(axisWorld, (lowerComY + s.comY) * 0.5 - s.comY));
      for (let k = 0; k < 14; k++) {
        const a = Math.random() * TAU;
        const vv = 20 + Math.random() * 30;
        s.particles.push({
          x: puffCenter.x, y: puffCenter.y,
          vx: Math.cos(a) * vv, vy: Math.sin(a) * vv,
          life: 0.5 + Math.random() * 0.4, t: 0,
          size: 0.4 + Math.random() * 0.6,
          color: 'rgba(240,240,255,0.6)'
        });
      }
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

    // Player rotation input → command torque demand
    let rotDir = 0;
    if (this.game.input.isDown('a') || this.game.input.isDown('arrowleft') || this._tpLeft) rotDir -= 1;
    if (this.game.input.isDown('d') || this.game.input.isDown('arrowright') || this._tpRight) rotDir += 1;
    if (this.game.input.isDown('q')) rotDir -= 0.4;
    if (this.game.input.isDown('e')) rotDir += 0.4;
    if (this.game.input.isDown('shift')) rotDir *= 0.35;  // fine control
    s.playerRotInput = rotDir;

    // Physics — only step the world while flying. Pre-launch sits on the pad.
    if (s.status === 'flying') {
      const warp = WARP_LEVELS[this.warpIdx];
      const subSteps = warp <= 5 ? 2 : warp <= 100 ? 4 : warp <= 1000 ? 8 : 16;
      const baseDt = (1 / 60) * warp;
      const stepDt = baseDt / subSteps;
      for (let i = 0; i < subSteps; i++) {
        if (s.status === 'crashed' || s.status === 'landed') break;
        this._physicsStep(stepDt);
      }
    } else if (s.status === 'prelaunch') {
      // Idle on pad: keep aggregates fresh, no integration.
      this._recomputeAggregates(s);
    } else if (s.status === 'landed' || s.status === 'crashed') {
      this._postLandingTick(dt);
    }

    // Particles + camera shake decay
    this._updateParticles(dt);
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt * 2.5);

    // Camera zoom auto-adjusts with altitude (tighter near ground, wider in orbit)
    const desiredZoom = clamp(25 / (1 + s.alt / 8000) + 0.7, 0.4, 30);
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
    // Per-engine liquid burn — drain from each engine's reachable tank group
    if (s.throttle > 0) {
      const atmP = s.primary.atm ? Math.exp(-Math.max(0, s.alt) / s.primary.atm.scaleH) : 0;
      for (let idx = 0; idx < s.inst.length; idx++) {
        const e = s.inst[idx];
        if (e.attached === false || !e.active) continue;
        const p = PARTS[e.partId];
        if (p.kind !== 'engine') continue;
        const tanks = fuelGroupTanks(s.inst, idx);
        let total = 0;
        for (const t of tanks) total += t.fuel;
        if (total <= 0) continue; // flamed out
        const isp = lerp(p.ispVac, p.ispSl, atmP);
        const thr = lerp(p.thrustVac, p.thrustSl, atmP) * (p.throttleable ? s.throttle : 1.0);
        const flow = thr / Math.max(1, isp * 9.81);
        const consume = Math.min(flow * dt, total);
        for (const t of tanks) {
          if (total > 0) t.fuel = Math.max(0, t.fuel - consume * (t.fuel / total));
        }
      }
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

    // State for flightStep (linear motion + aero)
    s.activeEngines = activeEngs;
    flightStep(s, dt, s.time, SYSTEM);

    // ---- Rotation: torque-based with aerodynamic weathervaning + SAS ----
    this._integrateRotation(s, dt);

    // ---- Heating: accumulate, dissipate, damage parts ----
    this._integrateHeat(s, dt);

    // Mission time
    s.missionTime += dt;

    // Camera shake from dynamic pressure
    if (s.dynP > 8000) this.shake = Math.max(this.shake, (s.dynP - 8000) / 30000);
    s.lastDynP = s.dynP;

    // Ground contact uses actual bottom point + terrain elevation at that longitude
    const bottomLocal = { x: 0, y: (s.bottomY || 0) - (s.comY || 0) };
    const bottomWorld = vadd(s.pos, vrot(bottomLocal, s.angle));
    const bottomVec = vsub(bottomWorld, s.primaryPos);
    const bottomR = vmag(bottomVec);
    const bottomAng = Math.atan2(bottomVec.y, bottomVec.x);
    const surfR = s.primary.radius + terrainElevation(s.primary, bottomAng);
    if (bottomR <= surfR + 0.2) {
      this._handleGroundContact(bottomWorld, bottomVec, surfR);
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

  // Compute net torque (command + gimbal + aero) and integrate rotation.
  _integrateRotation(s, dt) {
    // Peak controllable torque: reaction wheels + gimbal at current thrust
    const gimbalTorque = this._gimbalCurrentTorque(s); // N·m at full deflection
    const peakTorque = (s.commandTorque || 0) + gimbalTorque;

    // SAS modes compute desired control effort (−1..+1)
    let desired = s.playerRotInput || 0;
    if (s.sas && s.sas !== 'off' && Math.abs(desired) < 0.01) {
      desired = this._sasDemand(s, peakTorque);
    }
    desired = clamp(desired, -1, 1);
    const controlTorque = desired * peakTorque;

    // Aerodynamic weathervaning torque
    // Stable restoring torque: tau_aero = -k * dynP * (S_side) * armLength * sin(2*aoa)
    // For typical rocket, COM below geometric center → arm is positive (stabilizing).
    let aeroTorque = 0;
    if (s.dynP > 1 && s.height > 0) {
      const sideArea = s.height * (s.crossMax || 1) * 0.5;
      const arm = Math.max(0.3, s.height * 0.15);  // CoP-to-COM distance (simplification)
      aeroTorque = -s.dynP * sideArea * arm * Math.sin(2 * (s.aoa || 0)) * 0.02;
    }

    const netTorque = controlTorque + aeroTorque;
    const angAcc = netTorque / Math.max(1, s.momentI || 1);
    s.angVel = (s.angVel || 0) + angAcc * dt;
    // Light damping so inputs feel tight rather than floaty
    s.angVel *= Math.pow(0.985, dt * 60);
    s.angle += s.angVel * dt;
    if (s.angle > Math.PI) s.angle -= TAU;
    if (s.angle < -Math.PI) s.angle += TAU;
  }

  _gimbalCurrentTorque(s) {
    let tau = 0;
    const atmP = s.primary.atm ? Math.exp(-Math.max(0, s.alt) / s.primary.atm.scaleH) : 0;
    for (let idx = 0; idx < s.inst.length; idx++) {
      const e = s.inst[idx];
      if (e.attached === false || !e.active) continue;
      const p = PARTS[e.partId];
      if (p.kind !== 'engine' && p.kind !== 'srb') continue;
      if (!p.gimbal) continue;
      const tanks = p.kind === 'engine' ? fuelGroupTanks(s.inst, idx) : null;
      const hasFuel = p.kind === 'srb' ? e.fuel > 0 : tanks.some(t => t.fuel > 0);
      if (!hasFuel) continue;
      const thr = lerp(p.thrustVac, p.thrustSl, atmP) * (p.throttleable ? s.throttle : 1.0);
      const arm = Math.max(0.2, Math.abs(e.localY - s.comY));
      tau += thr * Math.sin(p.gimbal) * arm;
    }
    return tau;
  }

  _sasDemand(s, peakTorque) {
    // Compute target heading angle
    const head = { x: Math.sin(s.angle), y: -Math.cos(s.angle) };
    const upVec = vnorm(vsub(s.pos, s.primaryPos));
    const progDir = vnorm(s.vel);
    let target = head; // default hold
    switch (s.sas) {
      case 'prograde':   target = progDir; break;
      case 'retrograde': target = vscale(progDir, -1); break;
      case 'radial-out': target = upVec; break;
      case 'radial-in':  target = vscale(upVec, -1); break;
      case 'surface':    target = upVec; break;
      case 'hold':       target = head; break;
    }
    if (!target || (target.x === 0 && target.y === 0)) return 0;
    // Target angle using heading convention: heading(a) = (sin a, -cos a) → a = atan2(h.x, -h.y)
    const targetAngle = Math.atan2(target.x, -target.y);
    let err = targetAngle - s.angle;
    while (err > Math.PI) err -= TAU;
    while (err < -Math.PI) err += TAU;
    // PD controller on angle + angVel
    const kP = 2.2;
    const kD = 3.0;
    const accDemand = kP * err - kD * (s.angVel || 0);
    const tauDemand = accDemand * Math.max(1, s.momentI || 1);
    return clamp(tauDemand / Math.max(1, peakTorque), -1, 1);
  }

  _integrateHeat(s, dt) {
    // Heat input rate from aerodynamic friction: proportional to dynP * v
    const q = s.dynP || 0;
    const v = s.vRelSpd || 0;
    const aoa = Math.abs(s.aoa || 0);
    // Side-on reentry burns hotter than nose-on (5× at 90°)
    const aoaScale = 1 + 4 * Math.sin(aoa) * Math.sin(aoa);
    const input = q * v * 1e-4 * aoaScale;
    // Heatshield on pod bottom cuts input
    const shield = s.heatShieldArea || 0;
    const protectionFactor = 1 / (1 + shield * 0.8);
    s.heat = (s.heat || 0) + input * protectionFactor * dt;
    // Dissipation
    s.heat = Math.max(0, s.heat - 200 * dt);
    // Damage: if any part heatTol exceeded, part breaks
    if (s.heat > 1200) {
      // find weakest attached part and damage it
      let worst = null, worstMargin = Infinity;
      for (const i of s.inst) {
        if (i.attached === false || i.broken) continue;
        const p = PARTS[i.partId];
        const tol = p.heatTol || 1500;
        const margin = tol - s.heat;
        if (margin < worstMargin) { worstMargin = margin; worst = i; }
      }
      if (worst && worstMargin < 0) {
        worst.broken = true;
        worst.attached = false;
        this._recomputeAggregates(s);
        this.game.toast(`${PARTS[worst.partId].short || PARTS[worst.partId].name} burned up`, 'bad');
        // Catastrophe — if pod destroyed, mission ends
        if (PARTS[worst.partId].kind === 'command') {
          s.status = 'crashed';
          this._explosion(s.pos, 2);
        }
      }
    }
  }

  _handleGroundContact(bottomWorld, bottomVec, surfR) {
    const s = this.state;
    const upBottom = vnorm(bottomVec);
    // Vertical speed relative to surface (radial component at the bottom point)
    const vRel = s.vel;
    const vUp = vdot(vRel, upBottom);
    const vDown = -vUp;
    const speed = vmag(vRel);
    // Snap so the bottom rests on the surface: move the COM up along upBottom by the overlap
    const bottomR = vmag(bottomVec);
    const lift = (surfR + 0.1) - bottomR;
    s.pos = vadd(s.pos, vscale(upBottom, lift));
    s.vel = { x: 0, y: 0 };
    s.angVel = 0;
    s.r = vmag(vsub(s.pos, s.primaryPos));
    s.alt = s.r - s.primary.radius;

    // Survival thresholds
    const hasLegs = s.inst.some(i => i.attached !== false && PARTS[i.partId].kind === 'legs');
    const hasChuteDeployed = s.inst.some(i => i.attached !== false && PARTS[i.partId].kind === 'chute' && i.chuteState === 'deployed');
    let safeSpd = 8;
    if (hasLegs) safeSpd = 12;
    if (hasChuteDeployed) safeSpd = 14;
    // Horizontal (skidding) speed also matters
    const horizSpd = Math.sqrt(Math.max(0, speed * speed - vDown * vDown));
    const tooFastHoriz = horizSpd > (hasLegs ? 12 : 6);

    // Tip-over check: angle error from local "up" at bottom
    const upVec = vnorm(vsub(s.pos, s.primaryPos));
    const shipUpAngle = Math.atan2(upVec.x, -upVec.y); // target angle
    let tilt = s.angle - shipUpAngle;
    while (tilt > Math.PI) tilt -= TAU;
    while (tilt < -Math.PI) tilt += TAU;
    const tiltDeg = Math.abs(tilt) * 180 / Math.PI;
    const tipLimit = hasLegs ? 28 : 12;

    const badDown = vDown > safeSpd;
    const badHoriz = tooFastHoriz;
    const badTilt = tiltDeg > tipLimit;

    if (badDown || badHoriz || badTilt) {
      s.status = 'crashed';
      s.crashed = true;
      this._explosion(bottomWorld, 1.6);
      let reason = `${vDown.toFixed(0)} m/s`;
      if (badTilt) reason = `tipped ${tiltDeg.toFixed(0)}°`;
      else if (badHoriz) reason = `skid ${horizSpd.toFixed(0)} m/s`;
      this.game.toast(`Crash — ${reason}`, 'bad');
    } else {
      s.status = 'landed';
      // Stand the pod up smoothly (snap to local up)
      s.angle = shipUpAngle;
      this.game.toast(`Touchdown — ${vDown.toFixed(1)} m/s · tilt ${tiltDeg.toFixed(0)}°`, 'good');
      const bodyId = s.primary.id;
      if (bodyId === 'mun') s.munLanded = true;
      if (bodyId === 'minmus') s.minmusLanded = true;
      if (bodyId === 'kerbin' && s.munEntered) s.munReturn = true;
    }
  }

  _explosion(p, scale) {
    // Fireball
    for (let i = 0; i < 60; i++) {
      const a = Math.random() * TAU;
      const v = 20 + Math.random() * 120;
      const c = Math.random();
      const color = c < 0.15 ? '#ffffff'
                  : c < 0.45 ? '#ffd166'
                  : c < 0.85 ? '#ff6d3a'
                  :            '#601916';
      this.state.particles.push({
        x: p.x, y: p.y,
        vx: Math.cos(a) * v, vy: Math.sin(a) * v,
        life: 0.7 + Math.random() * 1.4, t: 0,
        size: scale * (0.6 + Math.random() * 1.6),
        color
      });
    }
    // Smoke
    for (let i = 0; i < 24; i++) {
      const a = Math.random() * TAU;
      const v = 10 + Math.random() * 40;
      this.state.particles.push({
        x: p.x, y: p.y,
        vx: Math.cos(a) * v, vy: Math.sin(a) * v - 12,
        life: 1.2 + Math.random() * 1.6, t: 0,
        size: scale * (1.0 + Math.random() * 2.0),
        color: Math.random() < 0.6 ? 'rgba(30,30,40,0.9)' : 'rgba(90,90,100,0.8)'
      });
    }
    this.shake = Math.max(this.shake, 2.0);
  }

  _updateParticles(dt) {
    const s = this.state;
    // Spawn engine plumes — react to throttle + atmospheric density
    if (s.status === 'flying') {
      const heading = { x: Math.sin(s.angle), y: -Math.cos(s.angle) };
      const atmP = s.primary.atm ? Math.exp(-Math.max(0, s.alt) / s.primary.atm.scaleH) : 0;
      for (const e of this._activeEngines(s)) {
        const p = PARTS[e.partId];
        const eyLocal = (e.localY - s.comY) + (p.height * 0.5);
        const exAx = vrot({ x: 0, y: eyLocal }, s.angle);
        const ex = s.pos.x + exAx.x;
        const ey = s.pos.y + exAx.y;
        const thrustFrac = p.kind === 'srb' ? 1 : s.throttle;
        // Under-expanded nozzle: plume spreads wider in near-vacuum
        const spread = 0.12 + (1 - atmP) * 0.38;
        const isSrb = p.kind === 'srb';
        const n = Math.floor(thrustFrac * (p.width * 6));
        for (let i = 0; i < n; i++) {
          const jitter = (Math.random() - 0.5) * spread;
          const dir = -s.angle + Math.PI + jitter;
          const v = (60 + Math.random() * 80) * (0.55 + thrustFrac * 0.85);
          const c = Math.random();
          const color = isSrb
            ? (c < 0.3 ? '#fff1a8' : c < 0.85 ? '#ff8a3a' : '#5a2410')
            : (c < 0.22 ? '#ffffff' : c < 0.65 ? '#8bc2ff' : '#ffd166');
          s.particles.push({
            x: ex + (Math.random() - 0.5) * p.width * 0.25,
            y: ey + (Math.random() - 0.5) * p.width * 0.08,
            vx: s.vel.x + Math.sin(dir) * v,
            vy: s.vel.y - Math.cos(dir) * v,
            life: 0.35 + Math.random() * 0.45, t: 0,
            size: 0.25 + Math.random() * 0.9 * (0.6 + thrustFrac * 0.8),
            color
          });
        }
      }
    }

    // Reentry plasma trail when heat + velocity are high
    if ((s.heat || 0) > 400 && (s.vRelSpd || 0) > 600) {
      const heading = { x: Math.sin(s.angle), y: -Math.cos(s.angle) };
      const below = vadd(s.pos, vscale(heading, ((s.bottomY || 0) - (s.comY || 0)) * 0.9));
      const count = Math.min(8, Math.floor((s.heat - 300) / 300));
      for (let i = 0; i < count; i++) {
        const v = vmag(s.vel);
        const dir = Math.atan2(s.vel.y, s.vel.x) + Math.PI + (Math.random() - 0.5) * 0.35;
        const sp = 80 + Math.random() * 120;
        const c = Math.random();
        const color = s.heat > 2000 ? (c < 0.5 ? '#ffffff' : '#ffb347')
                   : s.heat > 1000 ? (c < 0.4 ? '#ffc53a' : '#ff6d3a')
                   :                 (c < 0.4 ? '#ff8a3a' : '#a83212');
        s.particles.push({
          x: below.x + (Math.random() - 0.5) * 1.6,
          y: below.y + (Math.random() - 0.5) * 1.6,
          vx: s.vel.x * 0.4 + Math.cos(dir) * sp,
          vy: s.vel.y * 0.4 + Math.sin(dir) * sp,
          life: 0.5 + Math.random() * 0.5, t: 0,
          size: 0.5 + Math.random() * 1.2,
          color
        });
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
    // Stage debris: proper gravity + atmospheric drag, tumble on fall
    for (let i = s.stageDebris.length - 1; i >= 0; i--) {
      const d = s.stageDebris[i];
      d.ttl -= dt;
      const body = d.primary, bp = d.primaryPos;
      const toBody = vsub(bp, d.pos);
      const r = vmag(toBody);
      const gDir = vscale(toBody, 1 / Math.max(1, r));
      const gAcc = vscale(gDir, body.mu / Math.max(1, r * r));
      d.vel = vadd(d.vel, vscale(gAcc, dt));
      const alt = r - body.radius;
      if (body.atm && alt < body.atm.height && alt > 0) {
        const rho = atmDensity(body.atm, alt);
        if (rho > 0) {
          const v = vmag(d.vel);
          if (v > 1e-3) {
            const dragF = 0.5 * rho * v * v * 1.2;
            const vHat = vscale(d.vel, 1 / v);
            const debMass = (d.parts.reduce((a, p) => a + (PARTS[p.partId].dryMass || 0) + ((p.kind === 'tank' || p.kind === 'srb') ? (p.fuel || 0) : 0), 0)) || 500;
            d.vel = vadd(d.vel, vscale(vHat, -dragF / debMass * dt));
          }
        }
      }
      d.pos = vadd(d.pos, vscale(d.vel, dt));
      d.angle += d.angVel * dt;
      // Remove when below surface or ttl
      const rr = vmag(vsub(d.pos, bp));
      if (d.ttl <= 0 || rr < body.radius - 2000) s.stageDebris.splice(i, 1);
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

    // Estimated remaining ΔV (uses reachable fuel for currently-active engines)
    const reachableTanks = new Set();
    let srbFuel = 0;
    for (let idx = 0; idx < s.inst.length; idx++) {
      const e = s.inst[idx];
      if (e.attached === false || !e.active) continue;
      const p = PARTS[e.partId];
      if (p.kind === 'srb') srbFuel += e.fuel;
      else if (p.kind === 'engine') {
        for (const t of fuelGroupTanks(s.inst, idx)) reachableTanks.add(t);
      }
    }
    let totalFuel = 0;
    for (const t of reachableTanks) totalFuel += t.fuel;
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
    const aoaDeg = (s.aoa || 0) * 180 / Math.PI;
    const aoaEl = el('hud-aoa');
    aoaEl.textContent = s.dynP > 1 ? `${aoaDeg.toFixed(0)}°` : '—';
    aoaEl.style.color = Math.abs(aoaDeg) > 30 && s.dynP > 5000 ? 'var(--danger)' : 'var(--ink)';
    const heatEl = el('hud-heat');
    const heat = s.heat || 0;
    heatEl.textContent = heat > 10 ? `${(heat/1000).toFixed(1)}k` : '—';
    heatEl.style.color = heat > 1200 ? 'var(--danger)' : heat > 600 ? 'var(--accent-2)' : 'var(--ink)';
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
    // Altitude-driven sky: dense at surface, fades into space by the karman line
    const atmHeight = this.state.primary.atm?.height || 0;
    const atmFrac = atmHeight > 0 ? clamp(1 - this.state.alt / atmHeight, 0, 1) : 0;
    const skyR = Math.floor(8 + atmFrac * atmFrac * 42);
    const skyG = Math.floor(12 + atmFrac * atmFrac * 95);
    const skyB = Math.floor(28 + atmFrac * 160);
    ctx.fillStyle = `rgb(${skyR},${skyG},${skyB})`;
    ctx.fillRect(0, 0, w, h);
    // Stars attenuate with daytime density
    if (atmFrac < 0.65) {
      ctx.globalAlpha = 1 - atmFrac;
      drawBackdrop(ctx, w, h);
      ctx.globalAlpha = 1;
    }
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

    // Detailed terrain ring for the ship's current primary, if zoom is close
    const sAng = Math.atan2(this.state.pos.y - this.state.primaryPos.y, this.state.pos.x - this.state.primaryPos.x);
    drawTerrainRing(ctx, this.state.primary, this.state.primaryPos, sAng, this.game.camera.zoom, this.state);

    // Draw stage debris — actual dropped parts
    for (const d of this.state.stageDebris) {
      ctx.save();
      ctx.translate(d.pos.x, d.pos.y);
      ctx.rotate(d.angle);
      for (const dp of d.parts) {
        const p = PARTS[dp.partId];
        const fn = PART_RENDER[dp.partId];
        if (!fn) continue;
        ctx.save();
        ctx.translate(0, dp.localY - (d.localComY || 0));
        const fuelFrac = (p.kind === 'tank' || p.kind === 'srb')
          ? (dp.fuel / Math.max(0.01, p.fuel)) : 1;
        fn(ctx, p, { fuelFrac });
        ctx.restore();
      }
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
      const fuelFrac = (p.kind === 'tank' || p.kind === 'srb')
        ? (i.fuel / Math.max(0.01, p.fuel)) : 1;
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

// Draw a strip of detailed terrain around the given ship-longitude on `body`.
// Only renders when terrain features would be more than a couple pixels tall.
export function drawTerrainRing(ctx, body, pos, centerAng, zoom, state) {
  if (!body.terrain) return;
  const maxAmp = body.terrain.octaves.reduce((a, o) => a + o.amp, 0);
  if (maxAmp * zoom < 0.5) return;  // too far to resolve
  // Dynamic arc window based on zoom — wider when zoomed out
  const arc = clamp(0.8 / Math.max(0.02, body.radius * zoom * 0.0002), 0.05, Math.PI);
  const n = 140;
  const a0 = centerAng - arc, a1 = centerAng + arc;
  const outer = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + (a1 - a0) * (i / n);
    const r = body.radius + terrainElevation(body, a);
    outer.push({ a, x: pos.x + Math.cos(a) * r, y: pos.y + Math.sin(a) * r });
  }
  // Fill as a polygon back to a deep inner ring (guaranteed below min terrain)
  const innerR = body.radius - Math.max(1500, maxAmp + 500);
  ctx.beginPath();
  ctx.moveTo(outer[0].x, outer[0].y);
  for (const p of outer) ctx.lineTo(p.x, p.y);
  for (let i = n; i >= 0; i--) {
    const a = a0 + (a1 - a0) * (i / n);
    ctx.lineTo(pos.x + Math.cos(a) * innerR, pos.y + Math.sin(a) * innerR);
  }
  ctx.closePath();
  // Color pick: kerbin → land color; airless moons → body color2
  ctx.fillStyle = body.id === 'kerbin' ? (body.landColor || '#5cc28a')
                 : (body.color2 || '#6b7380');
  ctx.fill();
  // Subtle surface edge
  ctx.strokeStyle = 'rgba(10,16,32,0.55)';
  ctx.lineWidth = Math.max(10 / zoom, 20);
  ctx.beginPath();
  ctx.moveTo(outer[0].x, outer[0].y);
  for (const p of outer) ctx.lineTo(p.x, p.y);
  ctx.stroke();
  // At very close range, dot crater/rock details for airless bodies
  if (!body.atm && body.radius * zoom > 0.5) {
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    for (let k = 0; k < 80; k++) {
      const a = a0 + (a1 - a0) * ((k * 0.137) % 1);
      const r = body.radius + terrainElevation(body, a);
      const size = (1200 - (k % 4) * 200);
      ctx.beginPath();
      ctx.arc(pos.x + Math.cos(a) * (r - size * 0.3), pos.y + Math.sin(a) * (r - size * 0.3), size * 0.25, 0, TAU);
      ctx.fill();
    }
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
