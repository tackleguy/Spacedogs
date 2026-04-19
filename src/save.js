// Persistence via localStorage (single-player, single slot, with auto and quick-save).
import { DEFAULT_SAVE, SYSTEM } from './data.js';

const KEY = 'spacedogs.save.v1';
const QUICK_KEY = 'spacedogs.quick.v1';

// Ship-state serialization: a minimal, stable snapshot that can be restored
// into a fresh FlightScene state without dragging live references (SYSTEM,
// functions, particle pools, etc.) into localStorage.
export function serializeShipState(s) {
  if (!s) return null;
  return {
    v: 1,
    primaryId: s.primary.id,
    pos: { x: s.pos.x, y: s.pos.y },
    vel: { x: s.vel.x, y: s.vel.y },
    angle: s.angle, angVel: s.angVel || 0,
    throttle: s.throttle, throttleTarget: s.throttleTarget,
    currentStage: s.currentStage, maxStage: s.maxStage,
    status: s.status,
    time: s.time, missionTime: s.missionTime,
    heat: s.heat || 0,
    maxAlt: s.maxAlt || 0, maxSpd: s.maxSpd || 0,
    sas: s.sas || 'off',
    windSeed: s.windSeed || 0,
    munEntered: !!s.munEntered,
    munLanded: !!s.munLanded,
    minmusLanded: !!s.minmusLanded,
    munReturn: !!s.munReturn,
    surfRefAng: s.surfRefAng,
    inst: (s.inst || []).map(i => ({
      instId: i.instId, partId: i.partId, stage: i.stage,
      localY: i.localY, fuel: i.fuel, fuelCap: i.fuelCap,
      active: !!i.active, fired: !!i.fired,
      chuteState: i.chuteState, chuteT: i.chuteT || 0,
      heat: i.heat || 0, broken: !!i.broken, damaged: !!i.damaged,
      attached: i.attached !== false
    })),
    maneuvers: (s.maneuvers || []).map(m => ({
      dt: m.dt, prograde: m.prograde || 0, radial: m.radial || 0
    }))
  };
}

// Rehydrate a serialized ship-state into a runtime shape. The caller is
// expected to run _recomputeAggregates afterwards (mass/COM/MOI depend on it).
export function restoreShipState(data) {
  if (!data || data.v !== 1) return null;
  const primary = SYSTEM[data.primaryId] || SYSTEM.kerbin;
  return {
    inst: data.inst.map(i => ({ ...i })),
    primary,
    primaryPos: { x: 0, y: 0 }, // will be set during physics step
    pos: { ...data.pos },
    vel: { ...data.vel },
    angle: data.angle, angVel: data.angVel || 0,
    throttle: data.throttle || 0, throttleTarget: data.throttleTarget || 0,
    currentStage: data.currentStage || 0,
    maxStage: data.maxStage || 0,
    status: data.status || 'flying',
    time: data.time || 0,
    missionTime: data.missionTime || 0,
    dryMass: 0, mass: 0, fuel: 0, fuelCap: 0,
    dragArea: 0, chuteDragArea: 0,
    dynP: 0, alt: 0, r: 0,
    heat: data.heat || 0,
    particles: [],
    maxAlt: data.maxAlt || 0, maxSpd: data.maxSpd || 0, lastDynP: 0,
    messages: [],
    crashed: data.status === 'crashed',
    stageDebris: [],
    sas: data.sas || 'off',
    surfRefAng: data.surfRefAng || -Math.PI / 2,
    surfRefDist: primary.radius,
    stats: null,
    windSeed: data.windSeed || 0,
    windSpd: 0, windGust: 0, windShear: 0,
    structDamage: 0, structWarnT: 0, structBroken: false,
    maneuvers: (data.maneuvers || []).map(m => ({ ...m })),
    activeBurn: null,
    autosaveAccum: 0,
    landingReport: null,
    landingDustT: 0,
    munEntered: !!data.munEntered,
    munLanded: !!data.munLanded,
    minmusLanded: !!data.minmusLanded,
    munReturn: !!data.munReturn
  };
}

export function loadSave() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return clone(DEFAULT_SAVE);
    return Object.assign(clone(DEFAULT_SAVE), JSON.parse(raw));
  } catch (e) {
    console.warn('Save load failed:', e);
    return clone(DEFAULT_SAVE);
  }
}

export function persist(save) {
  try { localStorage.setItem(KEY, JSON.stringify(save)); }
  catch (e) { console.warn('Save persist failed:', e); }
}

export function quickSave(state) {
  try { localStorage.setItem(QUICK_KEY, JSON.stringify(state)); }
  catch (e) { console.warn('Quicksave failed:', e); }
}

export function quickLoad() {
  try {
    const raw = localStorage.getItem(QUICK_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) { return null; }
}

export function wipe() {
  try {
    localStorage.removeItem(KEY);
    localStorage.removeItem(QUICK_KEY);
  } catch (e) { /* ignore */ }
}

function clone(o) { return JSON.parse(JSON.stringify(o)); }
