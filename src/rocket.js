// Rocket assembly + aggregate stats.
// A "craft design" is an ordered array of { part: partId, stage: int }.
// A "craft instance" is the same array lifted into runtime objects with positions, fuel, flags.
import { PARTS } from './data.js';

export function buildCraft(partSpecs) {
  const inst = [];
  for (let i = 0; i < partSpecs.length; i++) {
    const spec = partSpecs[i];
    const p = PARTS[spec.part];
    if (!p) continue;
    let localY;
    if (inst.length === 0) {
      localY = 0;
    } else {
      const prev = inst[inst.length - 1];
      const prevPart = PARTS[prev.partId];
      const prevBottom = prevPart.nodes.bottom?.y ?? prevPart.height / 2;
      const myTop = p.nodes.top?.y ?? -p.height / 2;
      localY = prev.localY + prevBottom - myTop;
    }
    inst.push({
      instId: i,
      partId: p.id,
      stage: spec.stage ?? 0,
      localY,
      fuel: p.fuel || 0,
      fuelCap: p.fuel || 0,
      active: false,     // engine currently firing
      fired: false,      // stage already triggered
      chuteState: 'packed', // packed | deploying | deployed | cut
      chuteT: 0,
      heat: 0,           // accumulated heat (J/kg-equivalent)
      damaged: false,
      broken: false
    });
  }
  // Offset everything so that the bottom of the lowest part sits at y = 0.
  if (inst.length > 0) {
    const last = inst[inst.length - 1];
    const lastPart = PARTS[last.partId];
    const bottomLocal = last.localY + (lastPart.nodes.bottom?.y ?? lastPart.height / 2);
    for (const i of inst) i.localY -= bottomLocal;
  }
  return inst;
}

// Walk the stack from a given engine; return tanks reachable without crossing
// an *attached* decoupler. SRBs do not crossfeed, so they are not included here
// (they consume their own onboard fuel).
export function fuelGroupTanks(inst, engineIdx) {
  const tanks = [];
  // Walk upward (toward array start)
  for (let i = engineIdx - 1; i >= 0; i--) {
    const ip = inst[i];
    if (ip.attached === false) continue;
    const p = PARTS[ip.partId];
    if (p.kind === 'decoupler') break;
    if (p.kind === 'tank') tanks.push(ip);
  }
  // Walk downward
  for (let i = engineIdx + 1; i < inst.length; i++) {
    const ip = inst[i];
    if (ip.attached === false) continue;
    const p = PARTS[ip.partId];
    if (p.kind === 'decoupler') break;
    if (p.kind === 'tank') tanks.push(ip);
  }
  return tanks;
}

// Total mass, fuel, thrust, average isp, drag area, COM offset from reference.
export function craftStats(inst) {
  let totalMass = 0, dryMass = 0, fuel = 0, fuelCap = 0;
  let thrustSl = 0, thrustVac = 0;
  let comNum = 0;
  let dragArea = 0;
  let momentI = 0;          // approximate moment of inertia about COM (z-axis)
  let topY = Infinity, bottomY = -Infinity;
  let crossMax = 0;
  for (const i of inst) {
    if (i.attached === false) continue;
    const p = PARTS[i.partId];
    const m = (p.dryMass || 0) + i.fuel;
    totalMass += m;
    dryMass += p.dryMass || 0;
    fuel += i.fuel;
    fuelCap += p.fuel || 0;
    comNum += m * i.localY;
    dragArea += (p.drag || 0.2) * (p.width || 1);
    crossMax = Math.max(crossMax, p.width || 1);
    if (p.kind === 'engine' || p.kind === 'srb') {
      thrustSl += p.thrustSl || 0;
      thrustVac += p.thrustVac || 0;
    }
    const top = i.localY + (p.nodes.top?.y ?? -p.height / 2);
    const bot = i.localY + (p.nodes.bottom?.y ?? p.height / 2);
    if (top < topY) topY = top;
    if (bot > bottomY) bottomY = bot;
  }
  const comY = totalMass > 0 ? comNum / totalMass : 0;
  // 2nd-pass MOI about COM, treating each part as a slim rod along Y plus a box.
  for (const i of inst) {
    if (i.attached === false) continue;
    const p = PARTS[i.partId];
    const m = (p.dryMass || 0) + i.fuel;
    const dy = i.localY - comY;
    // Iyy of a uniform rod of length h: m*h^2/12; plus parallel-axis m*dy^2.
    momentI += m * (p.height * p.height / 12 + dy * dy);
  }
  // Weighted-average vacuum Isp for ΔV display
  let ispNum = 0, ispDen = 0;
  for (const i of inst) {
    if (i.attached === false) continue;
    const p = PARTS[i.partId];
    if (p.kind === 'engine' || p.kind === 'srb') {
      ispNum += (p.ispVac || 0) * (p.thrustVac || 0);
      ispDen += (p.thrustVac || 0);
    }
  }
  const ispVac = ispDen > 0 ? ispNum / ispDen : 0;
  const dv = (totalMass > 0 && fuel > 0 && ispVac > 0 && fuel < totalMass) ?
    ispVac * 9.81 * Math.log(totalMass / (totalMass - fuel)) : 0;
  return {
    totalMass, dryMass, fuel, fuelCap,
    thrustSl, thrustVac, ispVac, dv,
    dragArea, comY, topY, bottomY, height: bottomY - topY,
    momentI, crossMax
  };
}

// Per-stage ΔV simulating realistic crossfeed:
//   - Engines burn fuel only from tanks in their own attached segment (decouplers block).
//   - SRBs burn their own onboard fuel.
//   - We assume optimal staging: each stage burns until its active engines run out
//     of reachable fuel, then the next stage fires (drops parts + ignites new engines).
export function stageDeltaV(inst) {
  const stageIdx = [...new Set(inst.map(i => i.stage))].sort((a, b) => a - b);
  const live = inst.map(i => ({ ...i, attached: true }));
  const stageInfos = [];
  const activeEngines = new Set();

  for (const sid of stageIdx) {
    // 1. Decouplers fire first — drop parts below, remove dropped engines from active set
    const decs = live.filter(i => i.attached && i.stage === sid && PARTS[i.partId].kind === 'decoupler');
    for (const dec of decs) {
      for (const i of live) {
        if (i.attached && i !== dec && i.localY > dec.localY + 0.001) {
          i.attached = false;
          activeEngines.delete(i);
        }
      }
      dec.attached = false;
      activeEngines.delete(dec);
    }
    // 2. Engines/SRBs in this stage ignite
    for (const i of live) {
      if (!i.attached || i.stage !== sid) continue;
      const p = PARTS[i.partId];
      if (p.kind === 'engine' || p.kind === 'srb') activeEngines.add(i);
    }
    // 3. Determine which engines are actually burning (have reachable fuel)
    const burning = [];
    for (const e of activeEngines) {
      const p = PARTS[e.partId];
      if (p.kind === 'srb') {
        if (e.fuel > 0) burning.push(e);
      } else if (p.kind === 'engine') {
        const tanks = fuelGroupTanks(live, live.indexOf(e));
        if (tanks.some(t => t.fuel > 0)) burning.push(e);
      }
    }

    const massBefore = totalMass(live);

    let thrust = 0, ispNum = 0;
    for (const e of burning) {
      const p = PARTS[e.partId];
      thrust += p.thrustVac;
      ispNum += p.thrustVac * p.ispVac;
    }
    const isp = thrust > 0 ? ispNum / thrust : 0;

    // Reachable fuel = union of fuel groups for burning liquid engines
    const reachable = new Set();
    for (const e of burning) {
      if (PARTS[e.partId].kind !== 'engine') continue;
      const idx = live.indexOf(e);
      for (const t of fuelGroupTanks(live, idx)) reachable.add(t);
    }
    let lfFuel = 0;
    for (const t of reachable) lfFuel += t.fuel;
    let srbFuel = 0;
    for (const e of burning) if (PARTS[e.partId].kind === 'srb') srbFuel += e.fuel;

    const burnFuel = lfFuel + srbFuel;
    const massAfter = Math.max(1e-3, massBefore - burnFuel);
    const dv = (isp > 0 && burnFuel > 0) ? isp * 9.81 * Math.log(massBefore / massAfter) : 0;
    const burnTime = thrust > 0 && isp > 0 ? burnFuel * isp * 9.81 / thrust : 0;
    const twrSurf = thrust / Math.max(1, massBefore * 9.81);

    stageInfos.push({
      stage: sid, dv, thrust, isp,
      massBefore, massAfter, burnFuel, burnTime, twrSurf,
      engines: burning.length
    });

    // Drain
    for (const t of reachable) t.fuel = 0;
    for (const e of burning) if (PARTS[e.partId].kind === 'srb') e.fuel = 0;
  }
  const total = stageInfos.reduce((a, s) => a + s.dv, 0);
  return { stages: stageInfos, total };
}

function totalMass(live) {
  let m = 0;
  for (const i of live) {
    if (!i.attached) continue;
    const p = PARTS[i.partId];
    m += (p.dryMass || 0) + (p.kind === 'tank' || p.kind === 'srb' ? i.fuel : 0);
  }
  return m;
}
