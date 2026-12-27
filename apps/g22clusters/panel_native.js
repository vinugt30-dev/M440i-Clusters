// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Lower the bundled panel pieces after colour, unit and visibility choices.
// Keep the package untouched. Every text run gets normal staging and cleanup.
const {layoutLine, textLine} = require('./text');
const shift = require('./shift');
const IW = 256, IH = 16;
const defaults = {get: () => undefined};

const arcSource = require('./shaders')['arc-band'];

// In the bundled arc shader the only sources of alpha are track, fill
// and redline. A needle has its own drawing layer. Keep unfamiliar inputs.
function emptyBand(p, pieces, shaders) {
  if (p.shader !== 'arc-band' || !arcSource || !shaders || shaders[p.shader] !== arcSource ||
      p.alert || p.visibleWhen || p.usesTime || p.texture || !p.componentId ||
      !Array.isArray(p.animations) || p.animations.length || p.dynamics.length !== 1 ||
      p.dynamics[0].kind !== 'norm' || p.dynamics[0].uniform !== 'u_value') return false;
  const {u_geo:g, u_red:r} = p.statics;
  return g && g.length === 4 && g[1] === 0 && g[2] === 0 && r && r.length === 4 && r[3] === 0 &&
    pieces.some(n => n.componentId === p.componentId && n.shader === 'needle');
}

function plan(pieces, settings, shaders) {
  const result = [];
  const lamps = pieces.filter(p => p.shader === 'shiftlights');
  const bar = lamps.find(p => p.key === 'shift-lights');
  const red = lamps.find(p => p.key === 'shift-solid');
  for (const p of pieces) {
    if (emptyBand(p,pieces,shaders)) continue;
    if (p.shader === 'shiftlights') {
      if ((settings && settings.get('shiftStyle') === 'off') ||
          (bar && bar.opacity === 0) || (red && red.opacity === 0)) continue;
      if (!bar || !red || lamps.length !== 2 ||
          ['x','y','w','h'].some(k => bar[k] !== red[k]) ||
          [bar,red].some(q => q.rotation || q.visibleWhen || q.alert ||
            q.statics.u_cfg[0] !== 16 || q.statics.u_cfg[1] !== 1 || !q.statics.u_sym[0] ||
            q.dynamics.length !== 1 || q.dynamics[0].binding.signal !== 'engine.rpm'))
        throw Error('Unsupported lamp pair');
      if (p === bar) result.push(Object.assign({}, bar, {stripRed:red}));
      continue;
    }
    const d = p.dynamics[0];
    if (p.shader !== 'text' || !d || !d.secondary) {
      result.push(p);
      continue;
    }
    if (d.kind !== 'text' || p.dynamics.length !== 1 || d.align !== 0.5 ||
        d.spread || d.tracking || p.rotation || !d.secondary.text ||
        !(d.secondary.scale > 0 && d.secondary.scale <= 1))
      throw Error('Unsupported unit layout ' + p.key);
    result.push(Object.assign({},p,{run:'value'}));
    result.push(Object.assign({},p,{
      key:p.key + ':unit', run:'unit',
      colors:{u_color:p.colors.u_color2},
      dynamics:[Object.assign({},d,{zones:[]})],
    }));
  }
  return result;
}

// In physical pixels, keep the smaller suffix bottom-aligned. Both runs use
// the same formatted number and font metrics, even across digit-count changes.
function line(piece, box, metrics, parts, tracking) {
  let size = box.h, x = box.x, y = box.y, w = box.w;
  let string = parts.map(p => p.text).join('');
  if (piece.run) {
    const secondary = piece.dynamics[0].secondary;
    const value = parts.filter(p => !p.secondary).map(p => p.text).join('');
    const unit = secondary.text;
    const width = s => layoutLine([{text:s}],metrics,1000,0,0,1,false).width;
    const a = width(value), b = width(unit)*secondary.scale;
    // Allow for rounding of the layer's edges and the font table's advances.
    const h = Math.min(box.h, Math.max(1, Math.floor((box.w-2)/(a+b+0.12))));
    if (piece.run === 'unit') {
      string = unit;
      size = Math.max(1,Math.round(h*secondary.scale));
      x += Math.round((a+0.12)*h);
      w -= x-box.x;
    } else {
      string = value;
      size = h;
      w -= Math.round((b+0.12)*h);
    }
    y += box.h-size;
  }
  if (w < 1) throw Error('No space for ' + piece.key);
  const out = textLine(string,metrics,w/size,tracking);
  if (string && !out.text) throw Error('No glyphs for ' + piece.key);
  return {x,y,w,h:size,text:out.text,spacing:Math.round(out.spacing*size*100)/100};
}

// The two compiled rows coincide. The solid row takes over at the exact
// adjusted threshold. State 0 is unlit, 1..8 light pairs, 9 is solid red.
function level(piece, settings, signals, now, rpm) {
  const cfg = settings || defaults;
  if (cfg.get('shiftStyle') === 'off' || !Number.isFinite(rpm)) return 0;
  const d = shift.adjust(piece.dynamics[0],piece.key,cfg,signals,now);
  if (d.to <= d.from || rpm <= d.from) return 0;
  if (rpm >= d.to) return 9;
  return Math.ceil(8*(rpm-d.from)/(d.to-d.from));
}

// Rasterise the original 16 rounded cells once per distinct step. The renderer
// uses its built-in image path and keeps the requested destination rectangle.
function pixels(piece, step, resolve) {
  const data = Buffer.alloc(IW*IH*4);
  const cfg = piece.statics.u_cfg;
  const n = cfg[0], gap = cfg[2], margin = cfg[3];
  const w = (piece.w-2*margin-gap*(n-1))/n, h = piece.h-2*margin;
  const size = Math.min(w,h), aa = Math.max(piece.w/IW,piece.h/IH);
  const colors = (step === 9 ? piece.stripRed : piece).colorArrays.u_colors;
  const off = resolve(piece.colors.u_off);
  for (let x=0;x<IW;x++) {
    const u = (x+0.5)*piece.w/IW-margin;
    const i = Math.max(0,Math.min(n-1,Math.floor((u+gap/2)/(w+gap))));
    const lit = Math.min(i,n-1-i) < step;
    const c = lit ? resolve(colors[i]) : off;
    const dx = Math.abs(u-i*(w+gap)-w/2)-w/2+2;
    for (let y=0;y<IH;y++) {
      const dy = Math.abs((y+0.5)*piece.h/IH-piece.h/2)-h/2+2;
      const d = Math.sqrt(Math.pow(Math.max(dx,0),2)+Math.pow(Math.max(dy,0),2)) +
        Math.min(Math.max(dx,dy),0)-2;
      const fill = c[3]*Math.min(1,Math.max(0,0.5-d/aa));
      const glow = lit && margin && d>=0 ? c[3]*0.55*Math.exp(-Math.pow(d/(size*0.35),2)) : 0;
      const k = (y*IW+x)*4;
      for (let j=0;j<3;j++) data[k+j] = Math.round(255*c[j]);
      data[k+3] = Math.round(255*(fill+glow*(1-fill)));
    }
  }
  return data;
}

// A changed pair usually affects two narrow columns of lamps. Use at most
// two rectangles. Send a whole frame on first use or a wide colour change.
function changes(previous, data) {
  const whole = {rects:null, bytes:data};
  if (!previous) return whole;
  const rects = [];
  for (let x=0; x<IW; x++) {
    let changed = false;
    for (let i=x*4; i<data.length; i+=4*IW) {
      if (previous.readUInt32LE(i) !== data.readUInt32LE(i)) { changed=true; break; }
    }
    if (!changed) continue;
    const last = rects[rects.length-1];
    if (last && last.x+last.w === x) last.w++;
    else if (rects.length === 2) return whole;
    else rects.push({x,y:0,w:1,h:IH});
  }
  if (!rects.length) return null;
  const size = rects.reduce((n,r) => n+r.w*IH*4,0);
  if (size+8*rects.length >= data.length) return whole;
  const bytes = Buffer.alloc(size);
  let at = 0;
  for (const r of rects) for (let y=0; y<IH; y++) {
    const start = (y*IW+r.x)*4;
    at += data.copy(bytes,at,start,start+4*r.w);
  }
  return {rects,bytes};
}

module.exports = {plan,line,level,pixels,changes,IW,IH};
