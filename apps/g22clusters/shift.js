// SPDX-License-Identifier: GPL-3.0-or-later
// Shift-lamp presentation only. These settings never write to the vehicle or
// alter the RPM reading, tachometer scale or the car's own limits.
'use strict';
const { STALE_MS } = require('./conditions');
const rates = new WeakMap();

function sample(signals, key, now) {
  const s = signals.get(key);
  return s && s.valid && Number.isFinite(s.value) && s.at <= now && now - s.at <= STALE_MS
    ? s : null;
}

function setting(settings, key, low, high, fallback) {
  const v = settings.get(key);
  const n = v === '' || v === null ? NaN : Number(v);
  return Number.isFinite(n) && n >= low && n <= high ? n : fallback;
}

// Estimate the RPM span of the next second. Use only distinct, recent samples
// and smooth short bursts. Both shift layers share one estimate for this car.
function countIn(signals, now) {
  const s = sample(signals, 'engine.rpm', now);
  if (!s || now - s.at > 500) {
    rates.delete(signals);
    return 250;
  }
  let r = rates.get(signals);
  if (!r || s.at < r.at || s.at - r.at > 500) {
    r = { at: s.at, rpm: s.value, rate: 0 };
    rates.set(signals, r);
  }
  const ms = s.at - r.at;
  if (ms >= 80) {
    const next = Math.min(4000, Math.max(0, (s.value - r.rpm) * 1000 / ms));
    r.rate = next && r.rate ? r.rate + (next - r.rate) * (1 - Math.exp(-ms / 150)) : next;
    r.at = s.at;
    r.rpm = s.value;
  }
  return Math.max(250, Math.round(r.rate));
}

function adjust(d, key, settings, signals, now) {
  if ((key !== 'shift-lights' && key !== 'shift-solid') || !d.binding ||
      d.binding.signal !== 'engine.rpm') return d;
  const style = settings.get('shiftStyle');
  if (style === 'off' || d.count === 0)
    return Object.assign({}, d, { from: 0, to: 0, flashAbove: 0 });

  // The original compiled solid-red layer begins 500 RPM above its menu
  // label. Use the actual selected value for both parts of the indicator.
  const solid = key === 'shift-solid';
  const redline = setting(settings, 'redlineRpm', 4000, 8000, 7000);
  const lead = setting(settings, 'shiftLead', 0, 2000, 1000);
  let cue = style === 'theme' ? d.to + (solid ? 0 : 1) - 500 : redline - lead;
  if (settings.get('coldGuard') !== 'off' && cue > 4500) {
    const oil = sample(signals, 'engine.oil.temp', now);
    const blend = oil ? Math.max(0, Math.min(1, (oil.value - 40) / 40)) : 0;
    cue = Math.round(4500 + (cue - 4500) * blend);
  }
  const band = style === 'countin' ? countIn(signals, now) :
    style === 'progressive' ? cue / 2 : 1500;
  // The engine's ceil() quantizer starts the first segment strictly above
  // 'from'. Preserve a single exact threshold for the solid red overlay.
  const from = solid ? cue - 0.0001 : Math.max(0, cue - band);
  return Object.assign({}, d, { from, to: cue, flashAbove: 0 });
}

// Effect layers consume colour uniforms rather than the compiled opacity.
// Dim their RGB channels, retaining opaque red at the cue so the underlying
// multicolour bar does not bleed through. Off makes both layers transparent.
function brightness(p) {
  if (p.shader !== 'shiftlights' || (p.key !== 'shift-lights' && p.key !== 'shift-solid') ||
      !(p.opacity >= 0 && p.opacity < 1) || !p.colorArrays ||
      !Array.isArray(p.colorArrays.u_colors)) return p;
  const rgba = (c) => {
    if (!p.opacity) return '#00000000';
    if (!/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(c)) return c;
    return '#' + c.slice(1, 7).replace(/../g, (v) =>
      ('0' + Math.round(parseInt(v, 16) * p.opacity).toString(16)).slice(-2)) + c.slice(7);
  };
  return Object.assign({}, p, {
    colors: Object.assign({}, p.colors, { u_off: rgba(p.colors.u_off) }),
    colorArrays: Object.assign({}, p.colorArrays, { u_colors: p.colorArrays.u_colors.map(rgba) }),
    dynamics: p.opacity ? p.dynamics : [],
  });
}

module.exports = { adjust, brightness };
