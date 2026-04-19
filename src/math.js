export const TAU = Math.PI * 2;
export const HALF_PI = Math.PI / 2;

export const v2 = (x = 0, y = 0) => ({ x, y });
export const vclone = a => ({ x: a.x, y: a.y });
export const vadd = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
export const vsub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
export const vscale = (a, s) => ({ x: a.x * s, y: a.y * s });
export const vmag = a => Math.hypot(a.x, a.y);
export const vmag2 = a => a.x * a.x + a.y * a.y;
export const vnorm = a => {
  const m = Math.hypot(a.x, a.y);
  return m > 1e-12 ? { x: a.x / m, y: a.y / m } : { x: 0, y: 0 };
};
export const vdot = (a, b) => a.x * b.x + a.y * b.y;
export const vcross = (a, b) => a.x * b.y - a.y * b.x;
export const vperp = a => ({ x: -a.y, y: a.x });
export const vrot = (a, th) => {
  const c = Math.cos(th), s = Math.sin(th);
  return { x: a.x * c - a.y * s, y: a.x * s + a.y * c };
};
export const vangle = a => Math.atan2(a.y, a.x);

export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const angNorm = a => {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
};

export const fmt = {
  dist(m) {
    const am = Math.abs(m);
    if (am >= 1e9) return (m / 1e9).toFixed(2) + ' Gm';
    if (am >= 1e6) return (m / 1e6).toFixed(2) + ' Mm';
    if (am >= 1e3) return (m / 1e3).toFixed(2) + ' km';
    return m.toFixed(0) + ' m';
  },
  speed(v) {
    const av = Math.abs(v);
    if (av >= 1000) return (v / 1000).toFixed(2) + ' km/s';
    return v.toFixed(0) + ' m/s';
  },
  mass(kg) {
    if (kg >= 1000) return (kg / 1000).toFixed(2) + ' t';
    return kg.toFixed(0) + ' kg';
  },
  time(s) {
    s = Math.max(0, Math.floor(s));
    const d = Math.floor(s / 86400); s -= d * 86400;
    const h = Math.floor(s / 3600); s -= h * 3600;
    const m = Math.floor(s / 60); s -= m * 60;
    if (d > 0) return `${d}d ${h}h ${m}m`;
    if (h > 0) return `${h}h ${m}m ${s}s`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
  },
  force(n) {
    const an = Math.abs(n);
    if (an >= 1e6) return (n / 1e6).toFixed(2) + ' MN';
    if (an >= 1e3) return (n / 1e3).toFixed(1) + ' kN';
    return n.toFixed(0) + ' N';
  },
  dv(m) {
    return Math.round(m).toLocaleString() + ' m/s';
  }
};
