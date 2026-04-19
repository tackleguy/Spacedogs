// Vehicle Assembly Building scene.
// DOM-driven palette + canvas rocket preview.
import { PARTS, STARTER_CRAFT, MEDIUM_CRAFT } from './data.js';
import { buildCraft, craftStats, stageDeltaV } from './rocket.js';
import { PART_RENDER, drawPartThumb } from './partrender.js';
import { fmt } from './math.js';

export class BuilderScene {
  constructor(game) {
    this.game = game;
    this.draggingFromPalette = null;
    this.draggingInst = null;
    this.dragOffset = { x: 0, y: 0 };
    this.hoverInst = null;
    this._bind();
  }

  enter() {
    const c = this.game.camera;
    c.follow = null;
    c.x = 0; c.y = 0;
    c.targetZoom = 60;
    c.update(0, true);
    show(['builder-ui', 'stages-ui']);
    this._refreshAll();
    this.game.setSceneLabel('Hangar');
  }
  exit() {
    hide(['builder-ui', 'stages-ui']);
  }

  _bind() {
    document.getElementById('btn-clear').onclick = () => {
      this.game.save.craft = { name: 'Custom', parts: [] };
      this._refreshAll();
    };
    document.getElementById('btn-starter').onclick = () => {
      this.game.save.craft = JSON.parse(JSON.stringify(STARTER_CRAFT));
      this._refreshAll();
    };
    document.getElementById('btn-strapon').onclick = () => {
      const unlocked = new Set(this.game.save.unlockedParts);
      if (!unlocked.has('booster-radial')) {
        this.game.toast('Strap-on booster is locked. Unlock Heavy Launch.', 'bad');
        return;
      }
      // Two mirrored boosters, both ignite at stage 0 and self-eject on burnout.
      this.game.save.craft.parts.push({ part: 'booster-radial', stage: 0, radial: true, side:  1 });
      this.game.save.craft.parts.push({ part: 'booster-radial', stage: 0, radial: true, side: -1 });
      this._refreshAll();
    };
    document.getElementById('btn-hero').onclick = () => {
      // SFS-2-style "hero" craft: core stack + radial pair.
      const unlocked = new Set(this.game.save.unlockedParts);
      const parts = [
        { part: 'parachute', stage: 3 },
        { part: 'pod-1',     stage: 4 },
        { part: 'decoupler', stage: 2 },
        { part: 'tank-m',    stage: 1 },
        { part: 'engine-s',  stage: 1 },
        { part: 'decoupler', stage: 1 },
        { part: 'tank-l',    stage: 0 },
        { part: 'engine-m',  stage: 0 }
      ];
      if (unlocked.has('booster-radial')) {
        parts.push({ part: 'booster-radial', stage: 0, radial: true, side:  1 });
        parts.push({ part: 'booster-radial', stage: 0, radial: true, side: -1 });
      }
      // Drop any parts the player hasn't unlocked yet
      const filtered = parts.filter(s => unlocked.has(s.part));
      this.game.save.craft = { name: 'Hero', parts: filtered };
      this._refreshAll();
    };
    document.getElementById('btn-launch').onclick = () => {
      const stats = craftStats(buildCraft(this.game.save.craft.parts));
      const hasEngine = this.game.save.craft.parts.some(s => {
        const k = PARTS[s.part]?.kind; return k === 'engine' || k === 'srb';
      });
      const hasCommand = this.game.save.craft.parts.some(s => PARTS[s.part]?.kind === 'command');
      if (!hasCommand) return this.game.toast('Craft needs a command pod.', 'bad');
      if (!hasEngine)  return this.game.toast('Craft needs an engine.', 'bad');
      if (stats.fuel <= 0) return this.game.toast('No fuel on board.', 'bad');
      this.game.shipState = null; // fresh mission
      this.game.save.shipState = null; // don't restore old mission on next load
      this.game.mission = this.game.newMission();
      this.game.switchScene('flight');
    };

    // Click on canvas to delete a part you click on (and drag to reorder later).
    this.game.input.on('pointerDown', e => {
      if (this.game.scene !== this) return;
      // Convert to world
      const w = this.game.vw, h = this.game.vh;
      const p = this.game.camera.screenToWorld({ x: e.x, y: e.y }, w, h);
      const inst = this._buildInst();
      // Find the topmost part under the click (radial-aware)
      let hit = null;
      for (let i = inst.length - 1; i >= 0; i--) {
        const part = PARTS[inst[i].partId];
        const cx = inst[i].localX || 0;
        const cy = inst[i].localY - this._comY(inst);
        if (Math.abs(p.x - cx) <= part.width / 2 && Math.abs(p.y - cy) <= part.height / 2) {
          hit = i; break;
        }
      }
      if (hit !== null) {
        // Right-click or shift-click → delete
        if (e.raw && (e.raw.button === 2 || e.raw.shiftKey)) {
          this.game.save.craft.parts.splice(hit, 1);
          this._refreshAll();
        } else {
          // Cycle stage of clicked part
          const cur = this.game.save.craft.parts[hit].stage ?? 0;
          this.game.save.craft.parts[hit].stage = (cur + 1) % 6;
          this._refreshAll();
        }
      }
    });

    // Wheel to zoom builder camera
    this.game.input.on('wheel', e => {
      if (this.game.scene !== this) return;
      this.game.camera.zoomBy(e.deltaY < 0 ? 1.15 : 1/1.15);
    });
  }

  _comY(inst) {
    const s = craftStats(inst);
    return s.comY;
  }

  _buildInst() {
    return buildCraft(this.game.save.craft.parts);
  }

  _refreshAll() {
    this._renderPalette();
    this._renderStages();
    this._renderStats();
  }

  _renderPalette() {
    const list = document.getElementById('parts-list');
    list.innerHTML = '';
    const unlocked = new Set(this.game.save.unlockedParts);
    for (const id in PARTS) {
      const p = PARTS[id];
      const card = document.createElement('div');
      card.className = 'part-card';
      if (!unlocked.has(id)) card.classList.add('locked');
      const can = document.createElement('canvas');
      can.width = 64; can.height = 64;
      drawPartThumb(can.getContext('2d'), p, 64, 64);
      card.appendChild(can);
      const name = document.createElement('div');
      name.className = 'name'; name.textContent = p.name;
      const meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = p.kind === 'engine' || p.kind === 'srb'
        ? `${(p.thrustVac/1000).toFixed(0)}kN ${p.ispVac}s`
        : p.kind === 'tank' ? `${(p.fuel/1000).toFixed(1)}t fuel`
        : p.kind === 'command' ? 'Command'
        : p.kind === 'chute' ? 'Parachute'
        : p.kind === 'decoupler' ? 'Decoupler'
        : p.kind === 'legs' ? 'Landing'
        : p.kind === 'nose' ? 'Aerodynamic'
        : '';
      card.appendChild(name); card.appendChild(meta);
      card.title = p.desc || '';
      card.onclick = () => {
        if (!unlocked.has(id)) {
          this.game.toast('Part locked. Unlock its tech tier.', 'bad');
          return;
        }
        // Auto-stage assignment: command → highest, engines/srbs → 0, decouplers/chutes → mid
        const stage = p.kind === 'engine' || p.kind === 'srb' ? 0
                    : p.kind === 'decoupler' ? 1
                    : p.kind === 'chute' ? 2
                    : 3;
        // Radial boosters always go on as a mirrored pair.
        if (p.radial) {
          this.game.save.craft.parts.push({ part: id, stage, radial: true, side:  1 });
          this.game.save.craft.parts.push({ part: id, stage, radial: true, side: -1 });
        } else {
          this.game.save.craft.parts.push({ part: id, stage });
        }
        this._refreshAll();
      };
      list.appendChild(card);
    }
  }

  _renderStages() {
    const el = document.getElementById('stages-list');
    el.innerHTML = '';
    const inst = this._buildInst();
    const dvs = stageDeltaV(inst);
    const dvByStage = new Map(dvs.stages.map(s => [s.stage, s]));
    const stages = {};
    this.game.save.craft.parts.forEach((s, idx) => {
      const k = s.stage ?? 0;
      (stages[k] ??= []).push({ idx, ...s });
    });
    const sids = Object.keys(stages).map(Number).sort((a, b) => a - b);
    for (const sid of sids) {
      const row = document.createElement('div');
      row.className = 'stage-row';
      const n = document.createElement('span'); n.className = 'n'; n.textContent = sid; row.appendChild(n);
      const dv = dvByStage.get(sid);
      const items = document.createElement('span'); items.className = 'items';
      const partList = stages[sid].map(s => PARTS[s.part]?.short || PARTS[s.part]?.name?.split(' ')[0] || s.part).join('·');
      const dvLine = dv && dv.dv > 0
        ? `<span class="dv">${Math.round(dv.dv)} m/s</span> <span class="meta">TWR ${dv.twrSurf.toFixed(2)} · ${fmt.time(dv.burnTime)}</span>`
        : `<span class="meta">${dv && dv.engines === 0 ? 'no engine' : 'no burn'}</span>`;
      items.innerHTML = `<div class="parts">${partList}</div><div class="dv-line">${dvLine}</div>`;
      row.appendChild(items);
      const up = document.createElement('button'); up.textContent = '−'; up.title = 'lower stage #';
      up.onclick = () => {
        for (const s of stages[sid]) this.game.save.craft.parts[s.idx].stage = Math.max(0, sid - 1);
        this._refreshAll();
      };
      const dn = document.createElement('button'); dn.textContent = '+'; dn.title = 'raise stage #';
      dn.onclick = () => {
        for (const s of stages[sid]) this.game.save.craft.parts[s.idx].stage = sid + 1;
        this._refreshAll();
      };
      row.appendChild(up); row.appendChild(dn);
      el.appendChild(row);
    }
    // Total
    const tot = document.createElement('div');
    tot.className = 'stage-total';
    tot.innerHTML = `<span class="k">Total ΔV</span><span class="v">${fmt.dv(dvs.total)}</span>`;
    el.appendChild(tot);
  }

  _renderStats() {
    const el = document.getElementById('craft-stats');
    const inst = this._buildInst();
    const s = craftStats(inst);
    const dvs = stageDeltaV(inst);
    const surfG = 9.81;
    const twrSL = s.thrustSl / Math.max(1, s.totalMass * surfG);
    // Verdict: aggregate readiness check
    const verdict = this._verdict(s, dvs);
    el.innerHTML = `
      <span class="k">Mass</span><span class="v">${fmt.mass(s.totalMass)}</span>
      <span class="k">Fuel</span><span class="v">${fmt.mass(s.fuel)}</span>
      <span class="k">Thrust SL</span><span class="v">${fmt.force(s.thrustSl)}</span>
      <span class="k">TWR(SL)</span><span class="v ${twrSL < 1.1 ? 'warn' : twrSL > 2.5 ? 'warn' : 'ok'}">${twrSL.toFixed(2)}</span>
      <span class="k">Isp(vac)</span><span class="v">${s.ispVac.toFixed(0)} s</span>
      <span class="k">Total ΔV</span><span class="v ${dvs.total >= 3300 ? 'ok' : 'warn'}">${fmt.dv(dvs.total)}</span>
      <span class="k">Stages</span><span class="v">${dvs.stages.length}</span>
      <span class="k">Parts</span><span class="v">${this.game.save.craft.parts.length}</span>
    `;
    const v = document.createElement('div');
    v.className = 'verdict ' + verdict.class;
    v.innerHTML = verdict.html;
    el.appendChild(v);
  }

  _verdict(s, dvs) {
    const issues = [];
    const surfG = 9.81;
    const twr = s.thrustSl / Math.max(1, s.totalMass * surfG);
    const hasCommand = this.game.save.craft.parts.some(sp => PARTS[sp.part]?.kind === 'command');
    const hasEngine = this.game.save.craft.parts.some(sp => {
      const k = PARTS[sp.part]?.kind; return k === 'engine' || k === 'srb';
    });
    const hasChute = this.game.save.craft.parts.some(sp => PARTS[sp.part]?.kind === 'chute');
    if (!hasCommand) issues.push({ m: 'No command pod', sev: 'bad' });
    if (!hasEngine) issues.push({ m: 'No engine', sev: 'bad' });
    if (twr < 1.05) issues.push({ m: `TWR ${twr.toFixed(2)} — won't lift off`, sev: 'bad' });
    else if (twr < 1.25) issues.push({ m: `TWR ${twr.toFixed(2)} — sluggish ascent`, sev: 'warn' });
    else if (twr > 2.5) issues.push({ m: `TWR ${twr.toFixed(2)} — gravity loss + max-Q risk`, sev: 'warn' });
    if (dvs.total < 1500) issues.push({ m: `${Math.round(dvs.total)} ΔV — suborbital only`, sev: 'warn' });
    else if (dvs.total < 3300) issues.push({ m: `${Math.round(dvs.total)} ΔV — won't make orbit`, sev: 'warn' });
    if (!hasChute) issues.push({ m: 'No parachute — no recovery', sev: 'warn' });
    if (issues.length === 0) {
      return { class: 'ok', html: `✓ Ready for launch` };
    }
    const cls = issues.some(i => i.sev === 'bad') ? 'bad' : 'warn';
    return { class: cls, html: issues.map(i => `<span class="${i.sev}">• ${i.m}</span>`).join('<br>') };
  }

  update(dt) {}

  draw(ctx) {
    const w = this.game.vw, h = this.game.vh;
    // Background + ground hint
    drawBackdrop(ctx, w, h, 0);
    // Floor line
    ctx.save();
    this.game.camera.apply(ctx, w, h);
    // Floor band
    ctx.fillStyle = 'rgba(120,180,255,0.06)';
    ctx.fillRect(-200, 0.3, 400, 0.04);
    // Centerline
    ctx.strokeStyle = 'rgba(120,180,255,0.15)';
    ctx.lineWidth = 0.02;
    ctx.beginPath(); ctx.moveTo(0, -200); ctx.lineTo(0, 200); ctx.stroke();
    // Draw craft
    const inst = this._buildInst();
    const s = craftStats(inst);
    for (const i of inst) {
      const part = PARTS[i.partId];
      const fn = PART_RENDER[i.partId];
      if (!fn) continue;
      ctx.save();
      ctx.translate(i.localX || 0, i.localY - s.comY);
      fn(ctx, part, { fuelFrac: 1, deployed: false });
      ctx.restore();
    }
    // Draw COM marker
    ctx.strokeStyle = 'rgba(255,209,102,0.7)';
    ctx.lineWidth = 0.03;
    ctx.beginPath(); ctx.arc(0, 0, 0.15, 0, Math.PI*2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-0.25, 0); ctx.lineTo(0.25, 0); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, -0.25); ctx.lineTo(0, 0.25); ctx.stroke();
    ctx.restore();

    // Help overlay
    ctx.fillStyle = 'rgba(232,240,255,0.55)';
    ctx.font = '12px ui-sans-serif, system-ui, sans-serif';
    ctx.fillText('Click a part to add. Click on a part in the rocket to cycle its stage. Shift-click or right-click to delete.', 16, h - 18);
  }
}

function show(ids){ ids.forEach(id => document.getElementById(id).classList.remove('hidden')); }
function hide(ids){ ids.forEach(id => document.getElementById(id).classList.add('hidden')); }

export function drawBackdrop(ctx, w, h, parallax = 0) {
  // gradient already in CSS; draw stars layer
  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  const seed = (n) => (Math.sin(n * 9301 + 49297) * 233280) % 1;
  for (let i = 0; i < 140; i++) {
    const x = ((seed(i) + 1) * 0.5 * w + parallax * 0.4) % w;
    const y = ((seed(i + 99) + 1) * 0.5 * h + parallax * 0.2) % h;
    const r = (seed(i + 17) + 1) * 0.5 * 1.3 + 0.2;
    ctx.fillRect(x, y, r, r);
  }
  ctx.restore();
}
