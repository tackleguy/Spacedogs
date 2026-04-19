// Variable atmosphere: per-mission-seeded wind by altitude band + gusts + density bumps.
// Cheap deterministic noise. Wind is tangential (around the primary); negligible in vacuum.
import { TAU } from './math.js';

function hash(n) {
  const x = Math.sin(n * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

// 1D value noise in [-1, 1].
function noise1(seed, x) {
  const i = Math.floor(x);
  const f = x - i;
  const a = hash(seed + i * 17.31);
  const b = hash(seed + (i + 1) * 17.31);
  const s = f * f * (3 - 2 * f);
  return ((a + (b - a) * s) * 2 - 1);
}

// 2D-ish layered noise.
function noise2(seed, x, y) {
  return (noise1(seed, x + y * 0.37) + noise1(seed + 131.7, y - x * 0.21)) * 0.5;
}

// Per-mission seed picker (deterministic-fair feel).
export function pickWindSeed() {
  return Math.floor(Math.random() * 1e6);
}

// Compute the current wind + density perturbation.
//   alt: meters above surface
//   t:   world time (sec)
//   seed: mission wind seed
// Returns { vTang, densityMul, gust, shearWarn }
//   vTang is tangential wind speed (m/s; positive = same direction as rotation)
//   densityMul is ~1 (slight bumps)
export function windAt(body, alt, t, seed) {
  if (!body.atm || alt < 0 || alt > body.atm.height) {
    return { vTang: 0, densityMul: 1, gust: 0, shear: 0 };
  }
  // Attenuate strongly above scale height; wind is basically gone above ~40km.
  const atmFrac = Math.exp(-alt / (body.atm.scaleH * 1.3));
  // Low-level trade wind layer (0–3 km): slow, persistent drift.
  const low = 8 * noise1(seed + 1.13, t * 0.003 + seed * 0.001)
              * Math.exp(-alt / 2500);
  // Mid-tropospheric jet band (8–14 km): stronger, gustier.
  const jetCenter = 10500;
  const jetWidth = 4500;
  const jetBand = Math.exp(-Math.pow((alt - jetCenter) / jetWidth, 2));
  const jet = 38 * jetBand * noise2(seed + 3.71, alt * 0.00006, t * 0.0015);
  // Gust layer (short-timescale) strongest in dense air.
  const gust = 14 * noise1(seed + 9.17, t * 0.35 + alt * 0.0012)
             * Math.exp(-alt / 6000);
  const vTang = (low + jet + gust) * atmFrac;
  // Density perturbation ±6% — gives ascent a "bumpy" feel.
  const dMul = 1 + 0.06 * noise2(seed + 5.9, alt * 0.0002, t * 0.01) * atmFrac;
  // Altitude shear: difference across a ~500m slice — useful for warnings.
  const vTangAbove = 38 * Math.exp(-Math.pow((alt + 500 - jetCenter) / jetWidth, 2))
                    * noise2(seed + 3.71, (alt + 500) * 0.00006, t * 0.0015);
  const shear = Math.abs(vTangAbove - jet) * atmFrac;
  return { vTang, densityMul: dMul, gust, shear };
}
