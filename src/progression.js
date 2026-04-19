// Contracts + milestones + tech unlocks.
import { CONTRACTS, TECH_TREE } from './data.js';

export function evaluateContracts(save, missionStats) {
  const completed = [];
  for (const c of CONTRACTS) {
    if (save.doneContracts.includes(c.id)) continue;
    if (c.check(missionStats)) {
      save.doneContracts.push(c.id);
      save.funds += c.reward.funds;
      save.science += c.reward.science;
      completed.push(c);
    }
  }
  return completed;
}

export function nextTech(save) {
  const next = TECH_TREE.find(t => t.level === save.tech + 1);
  return next || null;
}

export function canUnlockNextTech(save) {
  const n = nextTech(save);
  return n && save.science >= n.cost;
}

export function unlockNextTech(save) {
  const n = nextTech(save);
  if (!n || save.science < n.cost) return false;
  save.science -= n.cost;
  save.tech = n.level;
  for (const id of n.unlocks) {
    if (!save.unlockedParts.includes(id)) save.unlockedParts.push(id);
  }
  return true;
}

export function newMissionStats() {
  return {
    maxAlt: 0,
    maxSpd: 0,
    minPeri: Infinity,
    orbitAchieved: false,
    safeLanding: false,
    munEntered: false,
    munLanded: false,
    munReturn: false,
    visitedBodies: new Set(),
    landedOnBodies: new Set(),
    crashedThisMission: false,
    startTime: Date.now()
  };
}
