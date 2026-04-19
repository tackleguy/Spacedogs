// Smoke test: exercise physics, rocket, trajectory without DOM.
import { buildCraft, craftStats, stageDeltaV } from '../src/rocket.js';
import { STARTER_CRAFT, MEDIUM_CRAFT, SYSTEM, PARTS } from '../src/data.js';
import { flightStep, bodyPosAt, orbitalElements } from '../src/physics.js';
import { predictTrajectory } from '../src/trajectory.js';
import { vadd, vsub, vscale, vmag, vnorm, TAU } from '../src/math.js';

function log(tag, ok, extra = '') {
  console.log(`${ok ? '✓' : '✗'} ${tag}${extra ? ' — ' + extra : ''}`);
  if (!ok) process.exitCode = 1;
}

// 1) Build starter craft
const inst = buildCraft(STARTER_CRAFT.parts);
log('build starter', inst.length === STARTER_CRAFT.parts.length, `${inst.length} parts`);

// 2) Craft stats
const st = craftStats(inst);
log('craft mass', st.totalMass > 1000, `${st.totalMass.toFixed(0)} kg`);
log('craft thrust', st.thrustVac > 0, `${(st.thrustVac/1000).toFixed(0)} kN`);
log('est dv', st.dv > 0, `${st.dv.toFixed(0)} m/s`);

// 3) Stage dv
const sd = stageDeltaV(inst);
log('stage dv total', sd.total > 0, `${sd.total.toFixed(0)} m/s, ${sd.stages.length} stages`);

// 4) Orbital elements of a synthetic state
const kerbin = SYSTEM.kerbin;
const r0 = kerbin.radius + 100_000;
const vCirc = Math.sqrt(kerbin.mu / r0);
const pos = { x: 0, y: -r0 };
const vel = { x: vCirc, y: 0 };
const el = orbitalElements(pos, vel, kerbin.mu, { x: 0, y: 0 });
log('circular peri ≈ apo', Math.abs(el.peri - el.apo) / r0 < 0.001, `a=${el.a.toFixed(0)} e=${el.e.toFixed(4)}`);
log('orbit above surface', el.peri - kerbin.radius > 95_000, `peri=${(el.peri-kerbin.radius)/1000|0} km`);

// 5) Flight step sanity
const state = {
  pos: { ...pos }, vel: { ...vel }, angle: 0, angVel: 0,
  mass: 1000, dryMass: 1000, poolFuel: 0, poolFuelCap: 0,
  dragArea: 0.5, chuteDragArea: 0,
  activeEngines: [], throttle: 0,
  primary: kerbin, primaryPos: { x: 0, y: 0 },
  r: r0, alt: 100_000, time: 0
};
for (let i = 0; i < 200; i++) flightStep(state, 1.0, state.time, SYSTEM);
log('step keeps ship above surface', state.r > kerbin.radius, `alt=${Math.round(state.alt)} m after 200s`);

// 5b) Full launch simulation — ignite lower stage, burn upward, confirm altitude increase
const surfAng = -Math.PI / 2;
const dist0 = kerbin.radius + (st.bottomY - st.comY);
const launch = {
  pos: { x: 0, y: -dist0 }, vel: { x: 0, y: 0 }, angle: 0, angVel: 0,
  mass: st.totalMass, dryMass: st.dryMass,
  poolFuel: st.fuel, poolFuelCap: st.fuelCap,
  dragArea: st.dragArea, chuteDragArea: 0,
  activeEngines: inst.filter(i => PARTS[i.partId].kind === 'engine' && i.stage === 0)
    .map(i => ({ ...i, active: true, attached: true })),
  throttle: 1.0,
  primary: kerbin, primaryPos: { x: 0, y: 0 },
  time: 0, r: dist0, alt: 0
};
for (let i = 0; i < 60; i++) flightStep(launch, 0.5, launch.time, SYSTEM);
const gainedAlt = (dist0 - kerbin.radius) < launch.r - kerbin.radius;
log('craft climbs under thrust', gainedAlt, `Δalt=${Math.round((launch.r - dist0))} m in 30 s`);

// 6) Trajectory prediction
const pred = predictTrajectory(pos, vel, 0, SYSTEM, { maxSteps: 800, maxTime: 3600 });
log('predict returns points', pred.points.length > 10, `${pred.points.length} points`);
log('predict has maxR', isFinite(pred.maxR.r), `maxR=${(pred.maxR.r/1000)|0} km`);

// 7) Mun position orbit
const munT0 = bodyPosAt(SYSTEM.mun, 0, SYSTEM);
const munT = bodyPosAt(SYSTEM.mun, 3600 * 24 * 2, SYSTEM);
log('mun moves', vmag(vsub(munT, munT0)) > 100, `Δr=${(vmag(vsub(munT, munT0))/1000)|0} km`);

// 8) Trans-mun burn sanity: set circular orbit at 100km, add 1000 m/s prograde,
// check trajectory goes farther than current orbit radius.
const pb_pos = { x: 0, y: -r0 };
const pb_vel = { x: vCirc + 850, y: 0 };
const pred2 = predictTrajectory(pb_pos, pb_vel, 0, SYSTEM, { maxSteps: 1400, maxTime: 3600 * 12 });
log('prograde burn raises apo', pred2.maxR.r > r0 * 1.5, `maxR=${(pred2.maxR.r/1000)|0} km`);

// 9) Medium craft stats sanity
const inst2 = buildCraft(MEDIUM_CRAFT.parts);
const sd2 = stageDeltaV(inst2);
log('medium-craft multi-stage', sd2.stages.length >= 2, `${sd2.stages.length} stages, Δv=${sd2.total.toFixed(0)} m/s`);

console.log('\nSmoke test complete.');
