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
      broken: false
    });
  }
  // Offset everything so that the bottom of the lowest part sits at y = 0
  // (useful for launchpad placement). Then the COM offset can be computed later.
  if (inst.length > 0) {
    const last = inst[inst.length - 1];
    const lastPart = PARTS[last.partId];
    const bottomLocal = last.localY + (lastPart.nodes.bottom?.y ?? lastPart.height / 2);
    for (const i of inst) i.localY -= bottomLocal - 0; // keep bottom at 0; top negative
  }
  return inst;
}

// Total mass, fuel, thrust, average isp, drag area, COM offset from reference.
export function craftStats(inst) {
  let totalMass = 0, dryMass = 0, fuel = 0, fuelCap = 0;
  let thrustSl = 0, thrustVac = 0;
  let comNum = 0; // sum m*y
  let dragArea = 0;
  let topY = Infinity, bottomY = -Infinity;
  for (const i of inst) {
    const p = PARTS[i.partId];
    const m = (p.dryMass || 0) + i.fuel;
    totalMass += m;
    dryMass += p.dryMass || 0;
    fuel += i.fuel;
    fuelCap += p.fuel || 0;
    comNum += m * i.localY;
    dragArea += (p.drag || 0.2) * (p.width || 1);
    if (p.kind === 'engine' || p.kind === 'srb') {
      thrustSl += p.thrustSl || 0;
      thrustVac += p.thrustVac || 0;
    }
    const top = i.localY + (p.nodes.top?.y ?? -p.height/2);
    const bot = i.localY + (p.nodes.bottom?.y ?? p.height/2);
    if (top < topY) topY = top;
    if (bot > bottomY) bottomY = bot;
  }
  const comY = totalMass > 0 ? comNum / totalMass : 0;
  // Weighted-average isp (vacuum) for dv estimate
  let ispTopVac = 0, ispBotVac = 0;
  for (const i of inst) {
    const p = PARTS[i.partId];
    if (p.kind === 'engine' || p.kind === 'srb') {
      ispTopVac += (p.ispVac || 0) * (p.thrustVac || 0);
      ispBotVac += (p.thrustVac || 0);
    }
  }
  const ispVac = ispBotVac > 0 ? ispTopVac / ispBotVac : 0;
  const dv = (totalMass > 0 && fuel > 0 && ispVac > 0 && fuel < totalMass) ?
    ispVac * 9.81 * Math.log(totalMass / (totalMass - fuel)) : 0;
  return {
    totalMass, dryMass, fuel, fuelCap,
    thrustSl, thrustVac, ispVac, dv,
    dragArea, comY, topY, bottomY, height: bottomY - topY
  };
}

// Per-stage δV (ordered by stage-firing order; stage 0 fires first).
export function stageDeltaV(inst) {
  // Determine ordered stage set.
  const stageIdx = [...new Set(inst.map(i => i.stage))].sort((a, b) => a - b);
  // Track which parts are attached + fuel remaining.
  const live = inst.map(i => ({ ...i, attached: true, drained: 0 }));
  const stageInfos = [];
  for (let s = 0; s < stageIdx.length; s++) {
    const sid = stageIdx[s];
    // Engines that IGNITE this stage: engine or SRB with i.stage === sid
    const igniteEngines = live.filter(i => i.attached && i.stage === sid &&
      (PARTS[i.partId].kind === 'engine' || PARTS[i.partId].kind === 'srb'));
    // Sum thrust and isp available this burn
    let thrust = 0, ispNum = 0;
    for (const e of igniteEngines) {
      const p = PARTS[e.partId];
      thrust += p.thrustVac;
      ispNum += (p.ispVac || 0) * (p.thrustVac || 0);
    }
    const isp = thrust > 0 ? ispNum / thrust : 0;
    // Mass before burn = sum of all still-attached parts + remaining fuel in attached tanks
    const massBefore = live.reduce((a, i) => {
      if (!i.attached) return a;
      const p = PARTS[i.partId];
      return a + (p.dryMass || 0) + (i.fuel - i.drained);
    }, 0);
    // Usable fuel this burn = sum of fuel in attached tanks (engines drain from any attached tank)
    const usableFuel = live.reduce((a, i) => i.attached ? a + (i.fuel - i.drained) : a, 0);
    const burnFuel = usableFuel;
    const massAfter = massBefore - burnFuel;
    const dv = (isp > 0 && massBefore > 0 && massAfter > 0) ?
      isp * 9.81 * Math.log(massBefore / massAfter) : 0;
    stageInfos.push({ stage: sid, dv, thrust, isp, massBefore, massAfter });
    // Drain all fuel proportionally (unified pool model)
    for (const i of live) if (i.attached) i.drained = i.fuel;
    // Apply decouplers in this stage: drop parts BELOW each decoupler (higher localY)
    const decs = live.filter(i => i.attached && i.stage === sid && PARTS[i.partId].kind === 'decoupler');
    for (const dec of decs) {
      // Drop every attached part with localY > dec.localY (below in stack, since y+ is downward).
      for (const i of live) {
        if (i.attached && i !== dec && i.localY > dec.localY + 0.001) i.attached = false;
      }
      // Decoupler itself detaches from upper (stays... or goes?). In KSP decoupler stays with lower.
      dec.attached = false;
    }
    // Chutes in this stage: not a real stage event, skip for dv.
  }
  const total = stageInfos.reduce((a, s) => a + s.dv, 0);
  return { stages: stageInfos, total };
}
