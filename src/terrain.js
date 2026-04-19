// Deterministic multi-octave noise-based terrain around each body.
// Elevation is meters above the nominal body radius; can be positive or negative.
import { TAU } from './math.js';

function hash(n) {
  const x = Math.sin(n) * 43758.5453123;
  return x - Math.floor(x);
}

function smoothstep(a, b, t) {
  const s = t * t * (3 - 2 * t);
  return a + (b - a) * s;
}

// 1D value noise on a periodic angle (so terrain wraps around the body).
// `periodSamples` = number of cells around the body; larger = finer features.
function periodicNoise(angle, periodSamples, seed) {
  const n = angle / TAU * periodSamples;
  const i = Math.floor(n);
  const f = n - i;
  const a = hash((((i % periodSamples) + periodSamples) % periodSamples) + seed * 73856093);
  const b = hash(((((i + 1) % periodSamples) + periodSamples) % periodSamples) + seed * 73856093);
  return smoothstep(a, b, f);
}

// Body terrain is defined by a seed + a list of octaves {cells, amp}.
// Returns meters above nominal radius.
export function terrainElevation(body, angle) {
  if (!body.terrain) return 0;
  let e = 0;
  for (const oct of body.terrain.octaves) {
    e += (periodicNoise(angle, oct.cells, (oct.seed ?? 1) + body.terrain.seed) * 2 - 1) * oct.amp;
  }
  return e;
}

// Sample N points along a body arc (angles a0..a1) and return [{angle, elevation}].
export function sampleTerrainArc(body, a0, a1, n) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + (a1 - a0) * (i / n);
    pts.push({ angle: a, elevation: terrainElevation(body, a) });
  }
  return pts;
}
