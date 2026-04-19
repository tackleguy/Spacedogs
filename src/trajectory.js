// Forward-integrated trajectory prediction under patched-conic gravity.
// Produces a polyline of future positions, plus apo/peri and SOI events.
import { rk4GravityStep, dominantBody, bodyPosAt, orbitalElements } from './physics.js';
import { vsub, vmag, vclone, vscale, vadd, clamp, TAU } from './math.js';

export function predictTrajectory(posIn, velIn, timeIn, bodies, opts = {}) {
  const maxSteps = opts.maxSteps ?? 1400;
  const maxTime = opts.maxTime ?? 3600 * 24; // 1 day
  let p = vclone(posIn), v = vclone(velIn);
  let t0 = timeIn, t = 0;
  const pts = [{ x: p.x, y: p.y, t: 0, body: null }];
  const events = [];
  let prevBodyId = null;
  let minR = Infinity, maxR = -Infinity;
  let pathMinR = { r: Infinity, p: null };
  let pathMaxR = { r: -Infinity, p: null };

  for (let i = 0; i < maxSteps; i++) {
    const dom = dominantBody(p, t0 + t, bodies);
    const body = dom.body;
    const bodyPos = dom.bodyPos;
    const r = vmag(vsub(p, bodyPos));
    // Adapt dt to orbit size: larger orbit → larger step
    let dt = clamp(r / 4000, 2, 300);
    // If near surface, tighter
    if (r - body.radius < 80_000) dt = clamp(dt, 2, 20);

    if (prevBodyId !== null && prevBodyId !== body.id) {
      events.push({ type: 'soi', body: body.id, prevBody: prevBodyId, x: p.x, y: p.y, t });
    }
    prevBodyId = body.id;

    // RK4 with the dominant body only (patched-conic style). The body's own
    // position is near-constant over dt for a compact step; use its time-t pos.
    const step = rk4GravityStep(p, v, t0 + t, dt, bodies);
    p = step.p; v = step.v;
    t += dt;
    // Terminate if hit ground
    const nbody = dominantBody(p, t0 + t, bodies);
    const nr = vmag(vsub(p, nbody.bodyPos));
    if (nr < nbody.body.radius) {
      events.push({ type: 'impact', body: nbody.body.id, x: p.x, y: p.y, t });
      pts.push({ x: p.x, y: p.y, t, body: nbody.body.id });
      break;
    }
    if (nr > 2e8) break; // escaped far
    pts.push({ x: p.x, y: p.y, t, body: nbody.body.id });
    if (nr < pathMinR.r) pathMinR = { r: nr, p: { x: p.x, y: p.y }, body: nbody.body.id };
    if (nr > pathMaxR.r) pathMaxR = { r: nr, p: { x: p.x, y: p.y }, body: nbody.body.id };
    if (t > maxTime) break;
  }
  return { points: pts, events, minR: pathMinR, maxR: pathMaxR };
}

// Quick current orbit apo/peri assuming two-body around primary.
export function currentOrbit(state, bodies) {
  const primary = state.primary;
  const bp = state.primaryPos;
  const el = orbitalElements(state.pos, state.vel, primary.mu, bp);
  return { primary, primaryPos: bp, ...el };
}
