// Centralized input: keyboard, pointer, wheel, touch.
// Per-frame state + edge-triggered events via subscribers.
export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.justPressed = new Set();
    this.justReleased = new Set();
    this.pointer = { x: 0, y: 0, down: false, dx: 0, dy: 0, dragging: false };
    this.wheelDelta = 0;
    this._listeners = { key: [], pointerDown: [], pointerUp: [], wheel: [] };
    this._dragStart = null;
    this._lastPointer = { x: 0, y: 0 };
    this._setup();
  }
  on(evt, fn) { this._listeners[evt].push(fn); }
  emit(evt, ...args) { for (const fn of this._listeners[evt]) fn(...args); }
  isDown(k) { return this.keys.has(k); }
  wasPressed(k) { return this.justPressed.has(k); }
  endFrame() {
    this.justPressed.clear();
    this.justReleased.clear();
    this.pointer.dx = 0; this.pointer.dy = 0;
    this.wheelDelta = 0;
  }
  _setup() {
    window.addEventListener('keydown', e => {
      const k = e.key.toLowerCase();
      if (!this.keys.has(k)) this.justPressed.add(k);
      this.keys.add(k);
      this.emit('key', { type: 'down', key: k, raw: e });
      // Prevent space scroll, etc.
      if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) e.preventDefault();
    });
    window.addEventListener('keyup', e => {
      const k = e.key.toLowerCase();
      this.keys.delete(k);
      this.justReleased.add(k);
      this.emit('key', { type: 'up', key: k, raw: e });
    });
    const ptrPos = (e) => {
      const r = this.canvas.getBoundingClientRect();
      const t = e.touches ? e.touches[0] : e;
      return { x: t.clientX - r.left, y: t.clientY - r.top };
    };
    const onDown = e => {
      const p = ptrPos(e);
      this.pointer.x = p.x; this.pointer.y = p.y;
      this._lastPointer = { ...p };
      this.pointer.down = true; this._dragStart = { ...p };
      this.pointer.dragging = false;
      this.emit('pointerDown', { x: p.x, y: p.y, raw: e });
    };
    const onMove = e => {
      const p = ptrPos(e);
      this.pointer.dx += p.x - this._lastPointer.x;
      this.pointer.dy += p.y - this._lastPointer.y;
      this._lastPointer = { ...p };
      this.pointer.x = p.x; this.pointer.y = p.y;
      if (this.pointer.down && !this.pointer.dragging) {
        const dx = p.x - this._dragStart.x, dy = p.y - this._dragStart.y;
        if (dx * dx + dy * dy > 25) this.pointer.dragging = true;
      }
    };
    const onUp = e => {
      const p = { ...this.pointer };
      const wasDragging = this.pointer.dragging;
      this.pointer.down = false;
      this.pointer.dragging = false;
      this.emit('pointerUp', { x: p.x, y: p.y, dragging: wasDragging, raw: e });
    };
    this.canvas.addEventListener('mousedown', onDown);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    this.canvas.addEventListener('touchstart', e => { e.preventDefault(); onDown(e); }, { passive: false });
    window.addEventListener('touchmove', e => { onMove(e); }, { passive: false });
    window.addEventListener('touchend', e => { onUp(e); });
    this.canvas.addEventListener('wheel', e => {
      e.preventDefault();
      this.wheelDelta = e.deltaY;
      this.emit('wheel', { deltaY: e.deltaY, x: e.clientX, y: e.clientY });
    }, { passive: false });
    // Stop right-click menu over canvas
    this.canvas.addEventListener('contextmenu', e => e.preventDefault());
  }
}
