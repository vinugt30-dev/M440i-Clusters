'use strict';
/**
 * units.js - unit conversion for compiled bindings (mirrors
 * packages/vehicle-signals/src/units.ts). value_display = canonical * factor + offset.
 */
const UNITS = {
  none: { dim: 'none', f: 1, o: 0 },
  kmh: { dim: 'speed', f: 1, o: 0 },
  mph: { dim: 'speed', f: 0.621371192, o: 0 },
  rpm: { dim: 'rotation', f: 1, o: 0 },
  celsius: { dim: 'temperature', f: 1, o: 0 },
  fahrenheit: { dim: 'temperature', f: 1.8, o: 32 },
  bar: { dim: 'pressure', f: 1, o: 0 },
  psi: { dim: 'pressure', f: 14.5037738, o: 0 },
  kpa: { dim: 'pressure', f: 100, o: 0 },
  volt: { dim: 'voltage', f: 1, o: 0 },
  ampere: { dim: 'current', f: 1, o: 0 },
  kw: { dim: 'power', f: 1, o: 0 },
  hp: { dim: 'power', f: 1.34102209, o: 0 },
  nm: { dim: 'torque', f: 1, o: 0 },
  percent: { dim: 'ratio', f: 1, o: 0 },
  km: { dim: 'distance', f: 1, o: 0 },
  mi: { dim: 'distance', f: 0.621371192, o: 0 },
  m: { dim: 'distance', f: 1000, o: 0 },
  liter: { dim: 'volume', f: 1, o: 0 },
  gallon_us: { dim: 'volume', f: 0.264172052, o: 0 },
  l_100km: { dim: 'consumption', f: 1, o: 0 },
  mpg_us: { dim: 'consumption', f: 235.214583, o: 0, inverse: true },
  kwh_100km: { dim: 'consumption', f: 1, o: 0 },
  g: { dim: 'acceleration', f: 1, o: 0 },
  ms2: { dim: 'acceleration', f: 9.80665, o: 0 },
  deg: { dim: 'angle', f: 1, o: 0 },
  seconds: { dim: 'time', f: 1, o: 0 },
  minutes: { dim: 'time', f: 1 / 60, o: 0 },
  hours: { dim: 'time', f: 1 / 3600, o: 0 },
};

function convert(value, from, to) {
  if (from === to) return value;
  const a = UNITS[from],
    b = UNITS[to];
  if (!a || !b || a.dim !== b.dim) return value;
  if (a.dim === 'consumption') {
    const canonical = a.inverse ? (value === 0 ? 0 : a.f / value) : value;
    if (b.inverse) return canonical === 0 ? 0 : b.f / canonical;
    return canonical;
  }
  const canonical = (value - a.o) / a.f;
  return canonical * b.f + b.o;
}

// Road speed, distance, consumption and volume always stay metric. Only
// these three independent display preferences can select an alternate unit.
const SYSTEMS = { metric: [] };
const choices = {
  temperature: ['celsius', 'fahrenheit'],
  pressure: ['bar', 'psi'],
  power: ['kw', 'hp'],
};
const symbols = { celsius: '°C', fahrenheit: '°F', bar: ' bar', psi: ' psi', kw: ' kW', hp: ' hp' };
function alternate(settings, kind) {
  return settings && typeof settings.get === 'function' && settings.get(kind) === choices[kind][1];
}

function unitGroups(settings) {
  return Object.keys(choices).filter((kind) => alternate(settings, kind));
}

function readout(value, kind, settings) {
  const units = choices[kind];
  const unit = units[alternate(settings, kind) ? 1 : 0];
  const decimals = unit === 'psi' ? 1 : unit === 'bar' ? 2 : 0;
  const text = Number.isFinite(value) ? convert(value, units[0], unit).toFixed(decimals) : '-';
  return text + symbols[unit];
}

function clockText(nowMs, offsetMinutes, settings) {
  const t = new Date(nowMs + (offsetMinutes || 0) * 60000);
  const is12 = settings && typeof settings.get === 'function' && settings.get('clock') === '12h';
  return require('./text').formatClock(t.getUTCHours(), t.getUTCMinutes(), t.getUTCSeconds(),
    { format: is12 ? '12h' : '24h', showSuffix: true, showSeconds: false });
}

// Tank volume and fuel level are separate signals. Only the numerical
// readout gets litres. Hands, bars and reserve conditions still need the
// fill ratio. A missing volume must not be inferred from a guessed capacity.
function withFuelVolume(theme) {
  if (!theme || !theme.pieces || !Array.isArray(theme.signals) ||
      theme.signals.indexOf('fuel.level') < 0) return theme;
  let changed = false;
  const pieces = theme.pieces.map((p) => {
    if (p.shader !== 'text' || !p.dynamics) return p;
    let replace = false;
    const dynamics = p.dynamics.map((d) => {
      const b = d.binding;
      if (d.kind !== 'text' || !b || b.signal !== 'fuel.level' ||
          !d.secondary || d.secondary.text !== '%') return d;
      replace = changed = true;
      return Object.assign({}, d, {
        binding: Object.assign({}, b, {
          signal: 'fuel.volume', catalogUnit: 'liter', unit: 'liter', unitSymbol: 'L',
          scale: 1, offset: 0, rangeMin: 0, rangeMax: 254, fallback: 'dash',
        }),
        secondary: Object.assign({}, d.secondary, { text: 'L' }),
      });
    });
    return replace ? Object.assign({}, p, { dynamics }) : p;
  });
  if (!changed) return theme;
  const signals = theme.signals.indexOf('fuel.volume') >= 0
    ? theme.signals : theme.signals.concat('fuel.volume');
  return Object.assign({}, theme, { pieces, signals });
}

// Some scales have their labels baked into the panel artwork. Replace just
// those labels, above the plate and below the original moving foreground.
// Entries are centre x/y, width/height and the new inscription.
const plates = {
  temperature: {
    'g22-mlite': [[1804,423,48,26,'302'], [1778,483,48,26,'212'], [1734,541,48,26,'122']],
    'g22-corsa': [[680,80,42,22,'284'], [350,134,32,22,'32'], [1240,80,32,22,'32'], [1570,134,42,22,'320']],
    'g22-alpina': [[1556,534,44,24,'122'], [1840,534,44,24,'302']],
    'g22-monza': [[1270,407,34,20,'104'], [1354,407,34,20,'320'], [1717,407,34,20,'104'], [1801,407,34,20,'284']],
    'g22-weissach': [[82,434,39,23,'122'], [145,322,39,23,'212'], [208,434,39,23,'302']],
  },
  pressure: {
    'g22-mid7': [[451,200,56,28,'psi']],
    'g22-rsdyn': [[1756,551,78,23,'29 psi']],
  },
  power: { 'g22-rsperf': [[1312,343,58,30,'hp']] },
};

function relabel(theme, labels) {
  const base = Math.max.apply(null, theme.images.map((image) => image.z));
  const n = labels.length * 2;
  const pieces = theme.pieces.map((p) => p.z > base ? Object.assign({}, p, { z: p.z + n }) : p);
  labels.forEach(([cx, cy, w, h, template], i) => {
    const componentId = 'scale-unit-' + i;
    const frame = {
      componentId, x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), w, h,
      rotation: 0, opacity: 1, usesTime: false, animations: [],
    };
    const z = base + 2 * i + 1;
    pieces.push(Object.assign({}, frame, {
      key: componentId + ':plate', z, shader: 'flat', usesFont: false,
      statics: { u_grad: [0,0,0,0], u_shape: [0,2,0,0] },
      colors: { u_fill: '#070a10', u_fill2: 'transparent', u_stroke: 'transparent' }, dynamics: [],
    }), Object.assign({}, frame, {
      key: componentId + ':label', z: z + 1, shader: 'text', usesFont: true,
      statics: { u_scale2: [1], u_glow: [0,0,0,0] },
      colors: { u_color: '#e2edff', u_color2: '#e2edff' },
      dynamics: [{ kind: 'text', template, format: '0', align: 0.5, tracking: 0, uppercase: false }],
    }));
  });
  const shaders = Object.assign({}, theme.shaders, { flat: require('./shaders').flat });
  return Object.assign({}, theme, { pieces, shaders, layers: theme.layers + n });
}

function withHorsepower(piece) {
  let changed = false;
  const dynamics = piece.dynamics.map((d) => {
    const b = d.binding;
    if (d.kind !== 'text' || !b || b.signal !== 'engine.power') return d;
    changed = true;
    const binding = Object.assign({}, b, {
      unit: 'hp', unitSymbol: 'hp',
      rangeMin: convert(b.rangeMin, 'kw', 'hp'), rangeMax: convert(b.rangeMax, 'kw', 'hp'),
    });
    const out = Object.assign({}, d, { binding });
    if (d.secondary) out.secondary = Object.assign({}, d.secondary, { text: 'hp' });
    return out;
  });
  return changed ? Object.assign({}, piece, { dynamics }) : piece;
}

function applyUnits(original, groups) {
  let theme = withFuelVolume(original);
  if (!theme || !theme.pieces || !Array.isArray(groups) || !groups.length) return theme;
  const labels = [];
  const replacements = {};
  Object.keys(choices).forEach((kind) => {
    if (groups.indexOf(kind) < 0) return;
    if (theme.units && theme.units[kind]) Object.assign(replacements, theme.units[kind]);
    if (plates[kind][theme.id]) labels.push.apply(labels, plates[kind][theme.id]);
  });
  // Change numeric text and its suffix together. Keep the original binding
  // for all motion, thresholds, normalized levels, animations and colours.
  const hp = groups.indexOf('power') >= 0;
  const pieces = theme.pieces.map((p) => {
    if (p.shader !== 'text') return p;
    const alt = replacements[p.key];
    if (alt) return Object.assign({}, p, { dynamics: alt.dynamics });
    return hp ? withHorsepower(p) : p;
  });
  theme = Object.assign({}, theme, { pieces });
  return labels.length ? relabel(theme, labels) : theme;
}

module.exports = { UNITS, convert, SYSTEMS, unitGroups, applyUnits, readout, clockText };
