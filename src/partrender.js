// Render functions per part. Each draws the part centered at (0,0),
// local up = -Y (tip of rocket points to -Y). Units: meters.
// Context is expected to already have world → screen transform applied.

function grad(ctx, x0,y0,x1,y1, c0,c1){
  const g = ctx.createLinearGradient(x0,y0,x1,y1);
  g.addColorStop(0, c0); g.addColorStop(1, c1);
  return g;
}

function metalSide(ctx, w, h, hi, lo){
  return grad(ctx, -w/2, 0, w/2, 0, lo, hi);
}

function outline(ctx){
  ctx.lineWidth = 0.04;
  ctx.strokeStyle = 'rgba(10,16,32,0.8)';
  ctx.stroke();
}

export const PART_RENDER = {
  'pod-1'(ctx, p, state){
    const w = p.width, h = p.height;
    // Heatshield
    ctx.fillStyle = '#3c3338';
    ctx.beginPath();
    ctx.moveTo(-w*0.5, h*0.4);
    ctx.quadraticCurveTo(0, h*0.58, w*0.5, h*0.4);
    ctx.lineTo(w*0.45, h*0.46);
    ctx.quadraticCurveTo(0, h*0.64, -w*0.45, h*0.46);
    ctx.closePath(); ctx.fill();
    // Body (trapezoid)
    ctx.fillStyle = metalSide(ctx, w, h, '#e8edf5','#8d97aa');
    ctx.beginPath();
    ctx.moveTo(-w*0.5, h*0.4);
    ctx.lineTo(-w*0.35, -h*0.35);
    ctx.quadraticCurveTo(0, -h*0.62, w*0.35, -h*0.35);
    ctx.lineTo(w*0.5, h*0.4);
    ctx.closePath(); ctx.fill(); outline(ctx);
    // Window
    ctx.fillStyle = '#7ad0ff';
    ctx.beginPath();
    ctx.ellipse(0, -h*0.18, w*0.18, h*0.12, 0, 0, Math.PI*2);
    ctx.fill();
    ctx.strokeStyle = '#223344'; ctx.lineWidth = 0.03; ctx.stroke();
  },

  'tank-s'(ctx, p, state){ drawTank(ctx, p, state, '#dfe4ee','#8a93a7'); },
  'tank-m'(ctx, p, state){ drawTank(ctx, p, state, '#dfe4ee','#8a93a7'); },
  'tank-l'(ctx, p, state){ drawTank(ctx, p, state, '#dfe4ee','#8a93a7'); },

  'engine-s'(ctx, p, state){ drawEngine(ctx, p, state, 0.7); },
  'engine-m'(ctx, p, state){ drawEngine(ctx, p, state, 0.85); },
  'engine-l'(ctx, p, state){ drawEngine(ctx, p, state, 1.0); },

  'booster-radial'(ctx, p, state){
    const w = p.width, h = p.height;
    // Body — warm metal cylinder
    ctx.fillStyle = metalSide(ctx, w, h, '#d9c2a8','#6d5435');
    roundedRect(ctx, -w/2, -h/2, w, h, w*0.1);
    ctx.fill(); outline(ctx);
    // Segmentation bands
    ctx.strokeStyle = 'rgba(0,0,0,0.28)';
    ctx.lineWidth = 0.035;
    for (let y = -h*0.3; y < h*0.4; y += h*0.16) {
      ctx.beginPath(); ctx.moveTo(-w/2, y); ctx.lineTo(w/2, y); ctx.stroke();
    }
    // Nose cone tip
    ctx.fillStyle = '#3d3538';
    ctx.beginPath();
    ctx.moveTo(-w*0.45, -h*0.5);
    ctx.lineTo(0, -h*0.65);
    ctx.lineTo(w*0.45, -h*0.5);
    ctx.closePath(); ctx.fill();
    // Exhaust skirt
    ctx.fillStyle = '#2a2022';
    ctx.beginPath();
    ctx.moveTo(-w*0.35, h/2);
    ctx.lineTo(w*0.35, h/2);
    ctx.lineTo(w*0.48, h/2 + 0.32);
    ctx.lineTo(-w*0.48, h/2 + 0.32);
    ctx.closePath(); ctx.fill();
  },

  'booster-solid'(ctx, p, state){
    const w = p.width, h = p.height;
    ctx.fillStyle = metalSide(ctx, w, h, '#c77d5a','#6e3f2a');
    roundedRect(ctx, -w/2, -h/2, w, h, w*0.06);
    ctx.fill(); outline(ctx);
    ctx.strokeStyle = 'rgba(0,0,0,0.25)';
    ctx.lineWidth = 0.04;
    for(let y = -h*0.35; y < h*0.4; y += h*0.14){
      ctx.beginPath(); ctx.moveTo(-w/2, y); ctx.lineTo(w/2, y); ctx.stroke();
    }
    // nozzle
    ctx.fillStyle = '#2a2022';
    ctx.beginPath();
    ctx.moveTo(-w*0.3, h/2);
    ctx.lineTo(w*0.3, h/2);
    ctx.lineTo(w*0.45, h/2+0.4);
    ctx.lineTo(-w*0.45, h/2+0.4);
    ctx.closePath(); ctx.fill();
  },

  'decoupler'(ctx, p, state){
    const w = p.width, h = p.height;
    ctx.fillStyle = '#e8b44a';
    roundedRect(ctx, -w/2, -h/2, w, h, 0.04);
    ctx.fill(); outline(ctx);
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    for(let x = -w*0.4; x <= w*0.4; x += w*0.15){
      ctx.fillRect(x-0.02, -h/2+0.03, 0.04, h-0.06);
    }
  },

  'parachute'(ctx, p, state){
    const w = p.width, h = p.height;
    if(state && state.deployed){
      // Canopy drawn separately during flight (above the craft); here just the pack
    }
    ctx.fillStyle = metalSide(ctx, w, h, '#f2f5fa','#a0a8b8');
    roundedRect(ctx, -w/2, -h/2, w, h, 0.06);
    ctx.fill(); outline(ctx);
    ctx.fillStyle = '#d45a5a';
    ctx.fillRect(-w*0.25, -h*0.15, w*0.5, h*0.3);
    ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = 0.03;
    ctx.strokeRect(-w*0.25, -h*0.15, w*0.5, h*0.3);
  },

  'legs'(ctx, p, state){
    const w = p.width, h = p.height;
    ctx.fillStyle = metalSide(ctx, w, h, '#cfd6e3','#7f8899');
    roundedRect(ctx, -w*0.35, -h/2, w*0.7, h, 0.04);
    ctx.fill(); outline(ctx);
    // Struts
    ctx.strokeStyle = '#7f8899'; ctx.lineWidth = 0.08;
    ctx.beginPath();
    ctx.moveTo(-w*0.3, -h*0.3); ctx.lineTo(-w*0.48, h*0.5);
    ctx.moveTo( w*0.3, -h*0.3); ctx.lineTo( w*0.48, h*0.5);
    ctx.stroke();
    // Feet
    ctx.fillStyle = '#444';
    ctx.fillRect(-w*0.55, h*0.5, 0.18, 0.08);
    ctx.fillRect( w*0.37, h*0.5, 0.18, 0.08);
  },

  'nose'(ctx, p, state){
    const w = p.width, h = p.height;
    ctx.fillStyle = metalSide(ctx, w, h, '#e8edf5','#8d97aa');
    ctx.beginPath();
    ctx.moveTo(-w*0.5, h*0.5);
    ctx.lineTo(-w*0.15, -h*0.3);
    ctx.quadraticCurveTo(0, -h*0.6, w*0.15, -h*0.3);
    ctx.lineTo(w*0.5, h*0.5);
    ctx.closePath(); ctx.fill(); outline(ctx);
  }
};

function drawTank(ctx, p, state, hi, lo){
  const w = p.width, h = p.height;
  const fuelFrac = state?.fuelFrac ?? 1.0;
  ctx.fillStyle = metalSide(ctx, w, h, hi, lo);
  roundedRect(ctx, -w/2, -h/2, w, h, w*0.06);
  ctx.fill(); outline(ctx);
  // Stripe bands
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.fillRect(-w/2, -h/2+h*0.05, w, h*0.02);
  ctx.fillRect(-w/2, h/2 - h*0.07, w, h*0.02);
  // Fuel level slit (subtle indicator)
  if(fuelFrac < 0.999){
    ctx.fillStyle = 'rgba(255,180,80,0.18)';
    ctx.fillRect(-w*0.48, -h/2 + (1-fuelFrac)*h*0.98, w*0.06, fuelFrac*h*0.98);
  }
}

function drawEngine(ctx, p, state, throatScale){
  const w = p.width, h = p.height;
  // Upper mount ring
  ctx.fillStyle = '#8a93a7';
  ctx.fillRect(-w*0.35, -h*0.5, w*0.7, h*0.12);
  // Bell nozzle
  const bellW = w * 0.95, bellH = h * 0.78;
  ctx.fillStyle = '#3d3538';
  ctx.beginPath();
  ctx.moveTo(-w*0.38 * throatScale, -h*0.38);
  ctx.lineTo(w*0.38 * throatScale, -h*0.38);
  ctx.lineTo(bellW/2, h*0.5);
  ctx.lineTo(-bellW/2, h*0.5);
  ctx.closePath(); ctx.fill(); outline(ctx);
  // Throat highlight
  ctx.fillStyle = '#1a0f10';
  ctx.beginPath();
  ctx.ellipse(0, -h*0.38, w*0.22*throatScale, 0.04, 0, 0, Math.PI*2);
  ctx.fill();
}

function roundedRect(ctx, x, y, w, h, r){
  ctx.beginPath();
  ctx.moveTo(x+r, y);
  ctx.lineTo(x+w-r, y);
  ctx.quadraticCurveTo(x+w, y, x+w, y+r);
  ctx.lineTo(x+w, y+h-r);
  ctx.quadraticCurveTo(x+w, y+h, x+w-r, y+h);
  ctx.lineTo(x+r, y+h);
  ctx.quadraticCurveTo(x, y+h, x, y+h-r);
  ctx.lineTo(x, y+r);
  ctx.quadraticCurveTo(x, y, x+r, y);
  ctx.closePath();
}

// Deployed parachute canopy — drawn separately, anchored above craft
export function drawChuteCanopy(ctx, cx, cy, size, fill){
  ctx.fillStyle = fill || '#d45a5a';
  ctx.beginPath();
  ctx.moveTo(cx - size*0.8, cy);
  ctx.quadraticCurveTo(cx, cy - size*1.2, cx + size*0.8, cy);
  ctx.lineTo(cx + size*0.4, cy + size*0.1);
  ctx.quadraticCurveTo(cx, cy - size*0.25, cx - size*0.4, cy + size*0.1);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 0.04;
  ctx.stroke();
  // Shroud lines
  ctx.strokeStyle = 'rgba(10,16,32,0.7)'; ctx.lineWidth = 0.02;
  ctx.beginPath();
  for(let i = -3; i <= 3; i++){
    ctx.moveTo(cx + i * size*0.15, cy + size*0.05);
    ctx.lineTo(cx + i * 0.04, cy + size*1.0);
  }
  ctx.stroke();
}

// Palette thumbnail (uses absolute px)
export function drawPartThumb(ctx, part, w, h){
  ctx.save();
  ctx.translate(w/2, h/2);
  const scale = Math.min(w/(part.width+0.4), h/(part.height+0.4));
  ctx.scale(scale, scale);
  const fn = PART_RENDER[part.id];
  if(fn) fn(ctx, part, { fuelFrac: 1 });
  ctx.restore();
}
