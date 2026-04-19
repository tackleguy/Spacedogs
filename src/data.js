// Data-driven definitions: parts, celestial bodies, contracts, tech tree.
// Keep stats here; rendering shapes are defined in partrender.js.

// ---------- Celestial system ----------
// Simplified scaled-down Kerbin-like system.
// Units: meters, kg, seconds. mu = G*M  (m^3/s^2).
export const SYSTEM = {
  kerbin: {
    id: 'kerbin', name: 'Kerbin',
    color: '#4a8fd4', color2: '#234b7d', landColor: '#5cc28a',
    radius: 600_000, mu: 3.5316e12,
    atm: { height: 70_000, p0: 1.225, scaleH: 5600 },
    rotPeriod: 21_600,
    parent: null, orbit: null,
    soi: Infinity,
    terrain: { seed: 11, octaves: [
      { cells: 24,  amp: 450, seed: 1 },
      { cells: 90,  amp: 120, seed: 2 },
      { cells: 340, amp: 40,  seed: 3 }
    ]}
  },
  mun: {
    id: 'mun', name: 'Mun',
    color: '#cfd3db', color2: '#6b7380',
    radius: 200_000, mu: 6.5138e10,
    atm: null, rotPeriod: 138_984,
    parent: 'kerbin',
    orbit: { r: 12_000_000, phase: 1.4, dir: 1 },
    soi: 2_429_559,
    terrain: { seed: 29, octaves: [
      { cells: 12,  amp: 2800, seed: 1 },
      { cells: 48,  amp: 800,  seed: 2 },
      { cells: 200, amp: 180,  seed: 3 }
    ]}
  },
  minmus: {
    id: 'minmus', name: 'Minmus',
    color: '#b8e6d2', color2: '#5ea089',
    radius: 60_000, mu: 1.766e9,
    atm: null, rotPeriod: 40_400,
    parent: 'kerbin',
    orbit: { r: 47_000_000, phase: 3.1, dir: 1 },
    soi: 2_247_428,
    terrain: { seed: 43, octaves: [
      { cells: 8,   amp: 1400, seed: 1 },
      { cells: 36,  amp: 500,  seed: 2 }
    ]}
  }
};

// ---------- Parts catalog ----------
// Sizes in meters (height/width), mass in kg, fuel in kg,
// thrust in N (sea level / vacuum), isp in seconds.
export const PARTS = {
  'pod-1': {
    id: 'pod-1', name: 'Mk1 Command Pod', short: 'Pod', kind: 'command',
    width: 1.3, height: 1.6,
    dryMass: 840,
    nodes: { top: { x: 0, y: -0.8, type: 'chute' }, bottom: { x: 0, y: 0.8, type: 'stack' } },
    drag: 0.8, heatTol: 2400, heatShield: 2.0,
    torque: 2500,            // N·m of reaction-wheel authority
    tech: 0, cost: 600,
    desc: 'Seats one. Reentry-hardened. Ablative heatshield on the bottom.'
  },
  'tank-s': {
    id: 'tank-s', name: 'FL-T200 Tank', short: 'T200', kind: 'tank',
    width: 1.25, height: 1.1,
    dryMass: 125, fuel: 1000,
    nodes: { top: { x: 0, y: -0.55, type: 'stack' }, bottom: { x: 0, y: 0.55, type: 'stack' } },
    drag: 0.3, heatTol: 1400,
    tech: 0, cost: 275,
    desc: 'Light tank. 1.0 t of LF/OX.'
  },
  'tank-m': {
    id: 'tank-m', name: 'FL-T400 Tank', short: 'T400', kind: 'tank',
    width: 1.25, height: 1.9,
    dryMass: 250, fuel: 2250,
    nodes: { top: { x: 0, y: -0.95, type: 'stack' }, bottom: { x: 0, y: 0.95, type: 'stack' } },
    drag: 0.3, heatTol: 1400,
    tech: 0, cost: 500,
    desc: 'Workhorse tank. 2.25 t of LF/OX.'
  },
  'tank-l': {
    id: 'tank-l', name: 'FL-T800 Tank', short: 'T800', kind: 'tank',
    width: 1.25, height: 3.75,
    dryMass: 500, fuel: 4500,
    nodes: { top: { x: 0, y: -1.87, type: 'stack' }, bottom: { x: 0, y: 1.87, type: 'stack' } },
    drag: 0.3, heatTol: 1400,
    tech: 1, cost: 900,
    desc: 'Heavy tank. 4.5 t of LF/OX.'
  },
  'engine-s': {
    id: 'engine-s', name: 'LV-909 "Terrier"', short: 'Terrier', kind: 'engine',
    width: 1.1, height: 0.9,
    dryMass: 500, fuel: 0,
    thrustSl: 60_000, thrustVac: 120_000,
    ispSl: 180, ispVac: 345,
    throttleable: true, gimbal: 0.1,
    nodes: { top: { x: 0, y: -0.45, type: 'stack' } },
    drag: 0.2, heatTol: 2200,
    tech: 0, cost: 390,
    desc: 'Vacuum-optimized. Ideal upper stage.'
  },
  'engine-m': {
    id: 'engine-m', name: 'LV-T45 "Swivel"', short: 'Swivel', kind: 'engine',
    width: 1.25, height: 1.1,
    dryMass: 1500, fuel: 0,
    thrustSl: 167_970, thrustVac: 215_000,
    ispSl: 250, ispVac: 320,
    throttleable: true, gimbal: 0.12,
    nodes: { top: { x: 0, y: -0.55, type: 'stack' } },
    drag: 0.2, heatTol: 2200,
    tech: 0, cost: 1200,
    desc: 'Balanced workhorse engine. Gimbals 7°.'
  },
  'engine-l': {
    id: 'engine-l', name: 'RE-M3 "Mainsail"', short: 'Mainsail', kind: 'engine',
    width: 2.2, height: 1.6,
    dryMass: 6000, fuel: 0,
    thrustSl: 1_379_000, thrustVac: 1_500_000,
    ispSl: 285, ispVac: 310,
    throttleable: true, gimbal: 0.04,
    nodes: { top: { x: 0, y: -0.8, type: 'stack' } },
    drag: 0.25, heatTol: 2200,
    tech: 2, cost: 13_000,
    desc: 'Heavy lifter. Sips from huge tanks.'
  },
  'booster-solid': {
    id: 'booster-solid', name: 'BACC "Thumper"', short: 'Thumper', kind: 'srb',
    width: 1.25, height: 2.9,
    dryMass: 850, fuel: 6370,
    thrustSl: 300_000, thrustVac: 330_000,
    ispSl: 175, ispVac: 210,
    throttleable: false, gimbal: 0,
    burnTime: 36,
    nodes: { top: { x: 0, y: -1.45, type: 'stack' }, bottom: { x: 0, y: 1.45, type: 'stack' } },
    drag: 0.3, heatTol: 1800,
    tech: 1, cost: 850,
    desc: 'Burns to completion. No throttle, no gimbal. Cheap thrust.'
  },
  'booster-radial': {
    id: 'booster-radial', name: 'RT-10 "Hammer" Radial', short: 'RadBoost', kind: 'srb',
    width: 0.9, height: 2.4,
    dryMass: 450, fuel: 3750,
    thrustSl: 180_000, thrustVac: 197_000,
    ispSl: 170, ispVac: 195,
    throttleable: false, gimbal: 0,
    burnTime: 22,
    radial: true,               // attaches to the side of a host tank
    nodes: { top: { x: 0, y: -1.2, type: 'radial' }, bottom: { x: 0, y: 1.2, type: 'radial' } },
    drag: 0.2, heatTol: 1800,
    tech: 1, cost: 450,
    desc: 'Slim strap-on SRB. Mounts in mirrored pairs. Auto-ejects at burnout.'
  },
  'decoupler': {
    id: 'decoupler', name: 'TR-18A Decoupler', short: 'Dec', kind: 'decoupler',
    width: 1.25, height: 0.25,
    dryMass: 50,
    nodes: { top: { x: 0, y: -0.125, type: 'stack' }, bottom: { x: 0, y: 0.125, type: 'stack' } },
    drag: 0.1, heatTol: 1600,
    tech: 0, cost: 400,
    ejectImpulse: 12,
    desc: 'Pyro separation. Blocks fuel crossfeed.'
  },
  'parachute': {
    id: 'parachute', name: 'Mk16 Parachute', short: 'Chute', kind: 'chute',
    width: 1.1, height: 0.45,
    dryMass: 100,
    nodes: { bottom: { x: 0, y: 0.225, type: 'chute' } },
    drag: 0.2, deployedDrag: 60.0, heatTol: 800,
    safeDeploySpd: 250, fullDeployAlt: 1000,
    tech: 0, cost: 422,
    desc: 'Slows a pod. Deploy below ~250 m/s or it tears.'
  },
  'legs': {
    id: 'legs', name: 'LT-1 Landing Struts', short: 'Legs', kind: 'legs',
    width: 1.4, height: 0.6,
    dryMass: 200,
    nodes: { top: { x: 0, y: -0.3, type: 'stack' }, bottom: { x: 0, y: 0.3, type: 'stack' } },
    drag: 0.15, heatTol: 1400,
    crushSpd: 12,
    tech: 1, cost: 440,
    desc: 'Four-footed landing struts. Survive harder touchdowns.'
  },
  'nose': {
    id: 'nose', name: 'Aerodynamic Nose', short: 'Nose', kind: 'nose',
    width: 1.25, height: 1.2,
    dryMass: 80,
    nodes: { bottom: { x: 0, y: 0.6, type: 'stack' } },
    drag: 0.05, heatTol: 2000,
    tech: 0, cost: 240,
    desc: 'Sharpens airflow. Cuts drag.'
  }
};

// ---------- Starter craft: "Pioneer-1" — orbit-capable two-stage ----------
export const STARTER_CRAFT = {
  name: 'Pioneer-1',
  parts: [
    { part: 'parachute', stage: 3 },
    { part: 'pod-1',     stage: 4 },
    { part: 'decoupler', stage: 2 },
    { part: 'tank-s',    stage: 1 },
    { part: 'engine-s',  stage: 1 },
    { part: 'decoupler', stage: 1 },
    { part: 'tank-m',    stage: 0 },
    { part: 'tank-m',    stage: 0 },
    { part: 'engine-m',  stage: 0 }
  ]
};

// Reserved for a later preset button.
export const MEDIUM_CRAFT = STARTER_CRAFT;

// ---------- Contracts ----------
export const CONTRACTS = [
  {
    id: 'first-flight', title: 'First Flight',
    desc: 'Leave the launchpad. Reach altitude > 1 km.',
    reward: { funds: 2500, science: 2 },
    check: (s) => s.maxAlt > 1000
  },
  {
    id: 'break-atmosphere', title: 'Breach the Kármán Line',
    desc: 'Climb above the atmosphere (70 km).',
    reward: { funds: 8_000, science: 8 },
    check: (s) => s.maxAlt > 70_000
  },
  {
    id: 'orbit', title: 'Achieve Stable Orbit',
    desc: 'Reach orbit with periapsis above 70 km.',
    reward: { funds: 25_000, science: 30 },
    check: (s) => s.orbitAchieved === true
  },
  {
    id: 'return-safe', title: 'Return Safely',
    desc: 'Splashdown or landing with a surviving pod.',
    reward: { funds: 10_000, science: 10 },
    check: (s) => s.safeLanding === true
  },
  {
    id: 'mun-flyby', title: 'Mun Flyby',
    desc: 'Enter the Mun sphere of influence.',
    reward: { funds: 60_000, science: 80 },
    check: (s) => s.munEntered === true
  },
  {
    id: 'mun-land', title: 'Land on the Mun',
    desc: 'Safe landing on the Mun with an intact crew pod.',
    reward: { funds: 180_000, science: 250 },
    check: (s) => s.munLanded === true
  },
  {
    id: 'mun-return', title: 'Return from the Mun',
    desc: 'Land safely on Kerbin after visiting the Mun.',
    reward: { funds: 300_000, science: 400 },
    check: (s) => s.munReturn === true
  }
];

// ---------- Tech tree (very light) ----------
// Levels 0–3. Player unlocks next level by spending science.
export const TECH_TREE = [
  { level: 0, cost: 0,   name: 'Basic Rocketry', unlocks: ['pod-1','tank-s','tank-m','engine-s','engine-m','decoupler','parachute','nose'] },
  { level: 1, cost: 25,  name: 'Heavy Launch',   unlocks: ['tank-l','booster-solid','booster-radial','legs'] },
  { level: 2, cost: 90,  name: 'Advanced Engines', unlocks: ['engine-l'] },
  { level: 3, cost: 200, name: 'Deep Space',     unlocks: [] }
];

// Convenience
export const DEFAULT_SAVE = {
  tech: 0,
  funds: 25_000,
  science: 0,
  doneContracts: [],
  doneMilestones: [],
  unlockedParts: TECH_TREE[0].unlocks.slice(),
  craft: STARTER_CRAFT
};
