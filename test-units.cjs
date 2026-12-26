'use strict';
// Run directly from the source tree, without the vehicle or the release bundle.
const assert = require('assert');
const { unitGroups, readout, clockText, applyUnits } = require('./apps/g22clusters/units');
const { offsetMinutes } = require('./apps/g22clusters/tz');
const { FuelGauge } = require('./apps/g22clusters/fuel');
const { SignalStore } = require('./apps/g22clusters/signals');
const { ClusterEngine } = require('./apps/g22clusters/engine');
const { themes } = require('./apps/g22clusters/themes_index');
const panels = require('./apps/g22clusters/panels');

const settings = (values) => ({ get: (key) => values[key] });
const alt = settings({ pressure: 'psi', temperature: 'fahrenheit', power: 'hp', clock: '12h' });
assert.deepStrictEqual(unitGroups('mph-fahrenheit'), []);
assert.strictEqual(readout(0, 'temperature', alt), '32°F');
assert.strictEqual(readout(-40, 'temperature', alt), '-40°F');
assert.strictEqual(readout(1, 'pressure', alt), '14.5 psi');
assert.strictEqual(readout(100, 'power', alt), '134 hp');
assert.strictEqual(readout(null, 'power', alt), '- hp');
assert.strictEqual(readout(NaN, 'temperature', alt), '-°F');
assert.strictEqual(readout(0, 'pressure'), '0.00 bar');
assert.strictEqual(readout(21, 'temperature'), '21°C');
assert.strictEqual(readout(100, 'power'), '100 kW');
const midnight = Date.UTC(2026, 0, 15, 5, 2);
const noon = Date.UTC(2026, 6, 15, 16, 2);
assert.strictEqual(offsetMinutes('toronto', midnight), -300);
assert.strictEqual(offsetMinutes('toronto', noon), -240);
assert.strictEqual(clockText(midnight, -300, alt), '12:02 AM');
assert.strictEqual(clockText(noon, -240, alt), '12:02 PM');
assert.strictEqual(clockText(midnight, -300, settings({ clock: '24h' })), '00:02');
assert.strictEqual(clockText(noon, 0, settings({ clock: '24h' })), '16:02');

const gauge = new FuelGauge();
gauge.tank(32.5, 1000);
assert.strictEqual(gauge.level(1000, '65').pct, 50);
assert.strictEqual(gauge.level(1000, '50').pct, 65);
gauge.obd(42, 2000);
assert.strictEqual(gauge.level(2000, '65').pct, 42);

const meter = Object.create(ClusterEngine.prototype);
meter.signals = new SignalStore();
const examples = {
  celsius: ['temperature', 20, 68, 'fahrenheit', '°F'],
  bar: ['pressure', 2, 29.0075476, 'psi', 'psi'],
  kw: ['power', 100, 134.102209, 'hp', 'hp'],
};
let readings = 0;
const tested = new Set();
for (const item of themes) {
  const original = panels.read(item).theme;
  const base = applyUnits(original, []);
  const byKey = new Map(base.pieces.map((p) => [p.key, p]));
  for (let mask = 0; mask < 8; mask++) {
    const groups = unitGroups(settings({
      temperature: mask & 1 ? 'fahrenheit' : 'celsius',
      pressure: mask & 2 ? 'psi' : 'bar',
      power: mask & 4 ? 'hp' : 'kw',
    }));
    const result = applyUnits(original, groups);
    const layers = result.images.concat(result.pieces);
    assert.strictEqual(layers.length, result.layers);
    assert.ok(result.layers <= 64);
    assert.strictEqual(new Set(layers.map((p) => p.z)).size, layers.length);
    for (const p of result.pieces) {
      const before = byKey.get(p.key);
      if (!before) {
        assert.ok(p.key.startsWith('scale-unit-') && result.shaders[p.shader]);
        continue;
      }
      for (let i = 0; i < p.dynamics.length; i++) {
        const d = p.dynamics[i];
        const b = d.binding;
        const e = b && examples[b.catalogUnit];
        // The motion of all scales, bars and needles remains identical. This
        // also checks metric bindings for speed, distance and fuel volume.
        if (!e || d.kind !== 'text' || groups.indexOf(e[0]) < 0) {
          assert.deepStrictEqual(d, before.dynamics[i]);
          continue;
        }
        tested.add(e[0]);
        meter.signals.set(b.signal, e[1], 1000);
        assert.strictEqual(b.unit, e[3]);
        assert.strictEqual(b.unitSymbol, e[4]);
        if (d.secondary) assert.strictEqual(d.secondary.text, e[4]);
        else assert.ok(result.pieces.some((q) => q.dynamics.some((v) => v.template === e[4])));
        assert.ok(Math.abs(meter._value(b, 1000) - e[2]) < 0.00001, b.signal);
        assert.strictEqual(Number(meter._displayText(b, d.format, 1000).text), Math.round(e[2]));
        readings++;
      }
    }
  }
  assert.deepStrictEqual(applyUnits(original, []), base);
}
assert.strictEqual(themes.length, 16);
assert.strictEqual(tested.size, 3);
console.log('Units OK, 16 panels x 8 combinations, ' + readings + ' converted readings, tank and clock.');
