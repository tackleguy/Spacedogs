// Entry point: boot game, wire scenes, drive loop.
import { Input } from './input.js';
import { Camera } from './camera.js';
import { BuilderScene } from './builder.js';
import { FlightScene } from './flight.js';
import { MapScene } from './mapview.js';
import { loadSave, persist, wipe, quickSave, quickLoad, restoreShipState, serializeShipState } from './save.js';
import { CONTRACTS, TECH_TREE, STARTER_CRAFT } from './data.js';
import { evaluateContracts, nextTech, canUnlockNextTech, unlockNextTech, newMissionStats } from './progression.js';
import { fmt } from './math.js';

class Game {
  constructor() {
    this.canvas = document.getElementById('view');
    this.ctx = this.canvas.getContext('2d');
    this.input = new Input(this.canvas);
    this.camera = new Camera();

    this.save = loadSave();
    if (!this.save.craft || !this.save.craft.parts || this.save.craft.parts.length === 0) {
      this.save.craft = JSON.parse(JSON.stringify(STARTER_CRAFT));
    }
    this.mission = newMissionStats();
    this.shipState = null;
    // Restore persisted in-flight mission, if any. Active flying/landed missions
    // survive refreshes so long transfers aren't lost to a browser close.
    if (this.save.shipState) {
      const s = restoreShipState(this.save.shipState);
      if (s) this.shipState = s;
    }

    this.scenes = {
      builder: new BuilderScene(this),
      flight:  new FlightScene(this),
      map:     new MapScene(this)
    };
    this._resize();
    window.addEventListener('resize', () => this._resize());

    // If an active mission was restored, drop straight into flight.
    this.scene = this.shipState && this.shipState.status !== 'prelaunch'
      ? this.scenes.flight
      : this.scenes.builder;
    this.scene.enter();
    if (this.shipState && this.shipState.status !== 'prelaunch') {
      this.toast('Mission restored', 'good');
    }

    // Top bar scene buttons
    document.querySelectorAll('.scene-btn').forEach(btn => {
      btn.addEventListener('click', () => this.switchScene(btn.dataset.scene));
    });
    document.getElementById('btn-save').onclick = () => this.saveNow();
    const missionsBtn = document.getElementById('btn-missions');
    missionsBtn.onclick = () => this.toggleMissions();

    this.input.on('key', e => {
      if (e.type !== 'down') return;
      if (e.key === 'f5') this.saveNow();
      if (e.key === 'f9') this.quickLoad();
      if (e.key === 'c')  this.toggleMissions();
    });

    this._renderCareer();
    this._lastTime = performance.now();
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  _resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.floor(window.innerWidth * dpr);
    this.canvas.height = Math.floor(window.innerHeight * dpr);
    this.canvas.style.width = window.innerWidth + 'px';
    this.canvas.style.height = window.innerHeight + 'px';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.vw = window.innerWidth;
    this.vh = window.innerHeight;
    this.dpr = dpr;
  }

  switchScene(name) {
    const next = this.scenes[name];
    if (!next || next === this.scene) return;
    // If leaving flight and craft is destroyed or landed, recover & make new mission
    if (this.scene === this.scenes.flight && name === 'builder') {
      const s = this.shipState;
      if (s && (s.status === 'crashed' || s.status === 'landed' || s.status === 'prelaunch')) {
        this.recoverAndReset(s);
      }
    }
    this.scene.exit();
    this.scene = next;
    next.enter();
  }

  // Drop state, reset mission, save progress
  recoverAndReset(s) {
    // Award recovery funds if safe landing with pod
    if (s.status === 'landed') {
      this.save.funds += 1000;
      this.toast('Recovery +§1000', 'good');
    }
    this.save.shipState = null;
    persist(this.save);
    this.shipState = null;
    this.mission = newMissionStats();
    this._renderCareer();
  }

  autosaveShip(reason) {
    if (!this.shipState) return;
    this.save.shipState = serializeShipState(this.shipState);
    persist(this.save);
    if (reason) this.toast(`Autosaved (${reason})`, null);
  }

  setSceneLabel(t) {
    // Active scene indicated by button highlight; keep method as a no-op stub for callers.
    document.querySelectorAll('.scene-btn').forEach(b => {
      b.classList.toggle('active', b.textContent.trim().toLowerCase() === (t || '').toLowerCase());
    });
  }

  toggleMissions() {
    const el = document.getElementById('career-ui');
    if (!el) return;
    el.classList.toggle('hidden');
    document.getElementById('btn-missions').classList.toggle('active', !el.classList.contains('hidden'));
  }

  newMission() { return newMissionStats(); }

  checkContracts() {
    const done = evaluateContracts(this.save, this.mission);
    for (const c of done) {
      this.toast(`Contract: ${c.title} — +§${c.reward.funds}, +${c.reward.science}✺`, 'good');
    }
    if (done.length) {
      persist(this.save);
      this._renderCareer();
    }
  }

  saveNow() {
    persist(this.save);
    this.toast('Saved.', 'good');
  }
  quickLoad() {
    const q = quickLoad();
    if (!q) { this.toast('No quicksave.', 'bad'); return; }
    Object.assign(this.save, q);
    this.toast('Loaded.', 'good');
  }
  resetSave() {
    if (!confirm('Wipe save? This is permanent.')) return;
    wipe();
    location.reload();
  }

  toast(msg, kind) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.className = 'show ' + (kind || '');
    clearTimeout(this._toastT);
    this._toastT = setTimeout(() => { el.className = ''; }, 2500);
  }

  _renderCareer() {
    const list = document.getElementById('contracts-list');
    if (!list) return;
    list.innerHTML = '';
    const active = CONTRACTS.filter(c => !this.save.doneContracts.includes(c.id)).slice(0, 4);
    const done = CONTRACTS.filter(c => this.save.doneContracts.includes(c.id));
    for (const c of active) {
      const el = document.createElement('div');
      el.className = 'contract';
      el.innerHTML = `
        <div class="title">${c.title}</div>
        <div class="desc">${c.desc}</div>
        <div class="reward">§${c.reward.funds.toLocaleString()} · ${c.reward.science}✺</div>`;
      list.appendChild(el);
    }
    for (const c of done) {
      const el = document.createElement('div');
      el.className = 'contract done';
      el.innerHTML = `<div class="title">✓ ${c.title}</div>`;
      list.appendChild(el);
    }

    const ms = document.getElementById('milestones-list');
    ms.innerHTML = '';
    // Simple milestones derived from contract IDs
    const nt = nextTech(this.save);
    if (nt) {
      const canUnlock = canUnlockNextTech(this.save);
      const el = document.createElement('div');
      el.className = 'milestone';
      el.innerHTML = `Next Tech: <b>${nt.name}</b> — ${this.save.science}/${nt.cost} ✺`;
      ms.appendChild(el);
      if (canUnlock) {
        const btn = document.createElement('button');
        btn.textContent = `Unlock ${nt.name}`;
        btn.className = 'primary';
        btn.style.width = '100%';
        btn.style.marginTop = '6px';
        btn.onclick = () => {
          if (unlockNextTech(this.save)) {
            this.toast(`Tech unlocked: ${nt.name}`, 'good');
            persist(this.save);
            this._renderCareer();
            // also refresh builder palette if in builder
            if (this.scene.enter) this.scene.enter();
          }
        };
        ms.appendChild(btn);
      }
    } else {
      const el = document.createElement('div');
      el.className = 'milestone done';
      el.innerHTML = `All tech unlocked.`;
      ms.appendChild(el);
    }
    document.getElementById('funds').textContent = this.save.funds.toLocaleString();
    document.getElementById('science').textContent = this.save.science.toLocaleString();
    // Top-bar mini display
    document.getElementById('top-funds').textContent   = `§${this.save.funds.toLocaleString()}`;
    document.getElementById('top-science').textContent = `${this.save.science.toLocaleString()}✺`;
  }

  _loop(now) {
    const dt = Math.min(0.05, (now - this._lastTime) / 1000);
    this._lastTime = now;

    this.scene.update(dt);
    this.camera.update(dt);

    this.ctx.clearRect(0, 0, this.vw, this.vh);
    this.scene.draw(this.ctx);

    this.input.endFrame();
    requestAnimationFrame(this._loop);
  }
}

// Boot
window.addEventListener('DOMContentLoaded', () => {
  window.game = new Game();
});
