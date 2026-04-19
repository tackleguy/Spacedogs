// Physical simulation utilities: gravity, atmosphere, integration.
import { PARTS, SYSTEM } from './data.js';
import {
  vadd, vsub, vscale, vmag, vmag2, vnorm, vrot, v2,
  TAU, lerp, clamp
} from './math.js';
import { windAt } from './wind.js';

// ---------- Atmosphere ----------
export function atmDensity(atm, alt) {
  if (!atm || alt < 0 || alt > atm.height) return 0;
  return atm.p0 * Math.exp(-alt / atm.scaleH);
}
export function atmPressureNorm(atm, alt) {
  if (!atm || alt < 0 || alt > atm.height) return 0;
  return Math.exp(-alt / atm.scaleH);
}

// ---------- Body position over time ----------
// For circular orbits only.
export function bodyPosAt(body, t, bodies) {
  if (!body.parent) return { x: 0, y: 0 };
  const parent = bodies[body.parent];
  const parentPos = bodyPosAt(parent, t, bodies);
  const n = Math.sqrt(parent.mu / Math.pow(body.orbit.r, 3)) * body.orbit.dir;
  const a = body.orbit.phase + n * t;
  return {
    x: parentPos.x + body.orbit.r * Math.cos(a),
    y: parentPos.y + body.orbit.r * Math.sin(a)
  };
}

export function bodyVelAt(body, t, bodies) {
  if (!body.parent) return { x: 0, y: 0 };
  const parent = bodies[body.parent];
  const parentVel = bodyVelAt(parent, t, bodies);
  const n = Math.sqrt(parent.mu / Math.pow(body.orbit.r, 3)) * body.orbit.dir;
  const a = body.orbit.phase + n * t;
  return {
    x: parentVel.x - body.orbit.r * n * Math.sin(a),
    y: parentVel.y + body.orbit.r * n * Math.cos(a)
  };
}

// Determine dominant body at point p (largest gravitational pull).
// If within SOI of a non-home body, force that body.
export function dominantBody(p, t, bodies) {
  let best = null, bestA = -Infinity;
  for (const id in bodies) {
    const b = bodies[id];
    const bp = bodyPosAt(b, t, bodies);
    const r2 = Math.max(1, vmag2(vsub(p, bp)));
    // SOI check: if inside a non-root body's SOI, pick it
    if (b.parent && b.soi && Math.sqrt(r2) < b.soi) {
      return { body: b, bodyPos: bp };
    }
    const a = b.mu / r2;
    if (a > bestA) { bestA = a; best = { body: b, bodyPos: bp }; }
  }
  return best;
}

// Acceleration from all bodies at point p, time t (n-body with all primary masses).
// For stability under RK4 we'll usually use single-body (dominant) gravity.
export function gravityAt(p, t, bodies) {
  let ax = 0, ay = 0;
  for (const id in bodies) {
    const b = bodies[id];
    const bp = bodyPosAt(b, t, bodies);
    const dx = bp.x - p.x, dy = bp.y - p.y;
    const r2 = Math.max(1, dx * dx + dy * dy);
    const r = Math.sqrt(r2);
    const a = b.mu / r2;
    ax += a * dx / r;
    ay += a * dy / r;
  }
  return { x: ax, y: ay };
}

// Dominant-body gravity (patched conic style).
export function gravityDominant(p, t, bodies) {
  const dom = dominantBody(p, t, bodies);
  const { body, bodyPos } = dom;
  const dx = bodyPos.x - p.x, dy = bodyPos.y - p.y;
  const r2 = Math.max(1, dx * dx + dy * dy);
  const r = Math.sqrt(r2);
  const a = body.mu / r2;
  return { acc: { x: a * dx / r, y: a * dy / r }, body, bodyPos, r };
}

// RK4 step under dominant-body gravity (no atmosphere, no thrust — for prediction).
export function rk4GravityStep(p, v, t, dt, bodies) {
  const k1a = gravityDominant(p, t, bodies).acc;
  const k1v = v;

  const p2 = vadd(p, vscale(k1v, dt / 2));
  const v2_ = vadd(v, vscale(k1a, dt / 2));
  const k2a = gravityDominant(p2, t + dt / 2, bodies).acc;

  const p3 = vadd(p, vscale(v2_, dt / 2));
  const v3 = vadd(v, vscale(k2a, dt / 2));
  const k3a = gravityDominant(p3, t + dt / 2, bodies).acc;

  const p4 = vadd(p, vscale(v3, dt));
  const v4 = vadd(v, vscale(k3a, dt));
  const k4a = gravityDominant(p4, t + dt, bodies).acc;

  const dv = vscale(vadd(vadd(k1a, vscale(k2a, 2)), vadd(vscale(k3a, 2), k4a)), dt / 6);
  const dp = vscale(vadd(vadd(k1v, vscale(v2_, 2)), vadd(vscale(v3, 2), v4)), dt / 6);

  return { p: vadd(p, dp), v: vadd(v, dv) };
}

// Full-physics step: pure integration under thrust + atmosphere + gravity.
// Caller is responsible for fuel bookkeeping (pool, per-SRB, etc.) before this call.
// state: { pos, vel, angle, mass, throttle, dragArea, activeEngines[], chuteDragArea }
export function flightStep(state, dt, t, bodies) {
  const dom = gravityDominant(state.pos, t, bodies);
  const primary = dom.body;
  const primaryPos = dom.bodyPos;
  const rVec = vsub(state.pos, primaryPos);
  const r = vmag(rVec);
  const alt = r - primary.radius;
  const radUp = vscale(rVec, 1 / r); // unit vec from body center outward

  // Gravity
  const gAcc = vscale(radUp, -primary.mu / (r * r));

  // Thrust (along heading; engine gimbal is handled separately by the caller)
  const heading = { x: Math.sin(state.angle), y: -Math.cos(state.angle) };
  let thrustN = 0;
  if (state.activeEngines && state.activeEngines.length > 0) {
    const atmP = primary.atm ? atmPressureNorm(primary.atm, alt) : 0;
    for (const e of state.activeEngines) {
      const p = PARTS[e.partId];
      const th = p.throttleable ? state.throttle : 1.0;
      thrustN += lerp(p.thrustVac, p.thrustSl, atmP) * th;
    }
  }
  const thrustAcc = vscale(heading, thrustN / Math.max(1e-3, state.mass));

  // ---- Atmospheric aerodynamics with angle-of-attack ----
  let dragAcc = { x: 0, y: 0 };
  let dynP = 0;
  let aoa = 0;           // signed angle of attack
  let vRelSpd = 0;
  let vRelDir = null;
  let windSpd = 0;
  if (primary.atm) {
    const wind = windAt(primary, alt, t, state.windSeed || 0);
    const rho = atmDensity(primary.atm, alt) * (wind.densityMul || 1);
    const omega = TAU / primary.rotPeriod;
    const tang = { x: -radUp.y, y: radUp.x };
    // atmVel = rotation + horizontal wind layer.
    const atmVel = vadd(vscale(tang, omega * r), vscale(tang, wind.vTang));
    const vRel = vsub(state.vel, atmVel);
    vRelSpd = vmag(vRel);
    windSpd = wind.vTang;
    state.windGust = wind.gust || 0;
    state.windShear = wind.shear || 0;
    state.windSpd = wind.vTang;
    if (rho > 0 && vRelSpd > 1e-3) {
      vRelDir = vscale(vRel, 1 / vRelSpd);
      dynP = 0.5 * rho * vRelSpd * vRelSpd;
      // Angle between heading and vRel (vRel pointing away from ship = "wind from front")
      // If ship is flying prograde, vRel direction ≈ heading → cos(aoa)=1, sin(aoa)=0.
      const cosA = heading.x * vRelDir.x + heading.y * vRelDir.y;
      const sinA = heading.x * vRelDir.y - heading.y * vRelDir.x;
      aoa = Math.atan2(sinA, cosA);
      // Drag scales from 1× (prograde) to ~3× (sideways). Feels aerodynamic without killing ascent.
      const aoaFactor = 1 + 2 * Math.sin(aoa) * Math.sin(aoa);
      const dragF = dynP * state.dragArea * aoaFactor;
      dragAcc = vscale(vRelDir, -dragF / state.mass);
    }
  }

  // Parachute drag — always retrograde, scales with deployedDrag * dynP
  let chuteAcc = { x: 0, y: 0 };
  if (primary.atm && state.chuteDragArea && state.chuteDragArea > 0 && vRelDir) {
    const rho = atmDensity(primary.atm, alt);
    if (rho > 0 && vRelSpd > 1e-3) {
      const dragF = 0.5 * rho * vRelSpd * vRelSpd * state.chuteDragArea;
      chuteAcc = vscale(vRelDir, -dragF / state.mass);
    }
  }

  const totalAcc = vadd(vadd(gAcc, thrustAcc), vadd(dragAcc, chuteAcc));

  // Symplectic Euler
  state.vel = vadd(state.vel, vscale(totalAcc, dt));
  state.pos = vadd(state.pos, vscale(state.vel, dt));

  state.time = t + dt;
  state.alt = alt;
  state.primary = primary;
  state.primaryPos = primaryPos;
  state.r = r;
  state.dynP = dynP;
  state.aoa = aoa;
  state.vRelDir = vRelDir;
  state.vRelSpd = vRelSpd;
  if (!primary.atm) { state.windSpd = 0; state.windGust = 0; state.windShear = 0; }
  state.radUp = radUp;
  state.thrustN = thrustN;

  return state;
}

// ---------- Orbital elements from state at a moment ----------
// Returns { a, e, peri, apo, period } relative to the primary body.
export function orbitalElements(pos, vel, mu, primaryPos) {
  const rVec = vsub(pos, primaryPos);
  const r = vmag(rVec);
  const v2_ = vmag2(vel);
  // Specific orbital energy
  const energy = v2_ / 2 - mu / r;
  const a = -mu / (2 * energy);
  // Specific angular momentum (z-component in 2D)
  const h = rVec.x * vel.y - rVec.y * vel.x;
  // Eccentricity vector magnitude
  const eVecX = ((v2_ - mu / r) * rVec.x - (rVec.x * vel.x + rVec.y * vel.y) * vel.x) / mu;
  const eVecY = ((v2_ - mu / r) * rVec.y - (rVec.x * vel.x + rVec.y * vel.y) * vel.y) / mu;
  const e = Math.hypot(eVecX, eVecY);
  const peri = a * (1 - e);
  const apo = a * (1 + e);
  const period = (a > 0 && energy < 0) ? TAU * Math.sqrt(a * a * a / mu) : Infinity;
  const hyperbolic = energy >= 0;
  return { a, e, peri, apo, period, hyperbolic, energy, h };
}
