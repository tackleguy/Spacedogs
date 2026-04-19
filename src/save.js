// Persistence via localStorage (single-player, single slot, with auto and quick-save).
import { DEFAULT_SAVE } from './data.js';

const KEY = 'spacedogs.save.v1';
const QUICK_KEY = 'spacedogs.quick.v1';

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
