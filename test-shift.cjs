// SPDX-License-Identifier: GPL-3.0-or-later
// Pure signal tests and paired indicator checks on every bundled panel.
'use strict';
const assert = require('node:assert/strict');
const req = require('node:module').createRequire(require('node:path').resolve('apps/g22clusters/main.js'));
const { themes } = req('./themes_index');
const { read } = req('./panels');
const { SignalStore } = req('./signals');
const { applyOptions } = req('./options');
const { adjust } = req('./shift');
const settings = {
  shiftStyle:'fixed', coldGuard:'on', redlineRpm:'7000', shiftLead:'1000',
  get(k) { return this[k] }
};
const signals = new SignalStore();
let now = 5000;
function band(p) {
  return adjust(p.dynamics[0], p.key, settings, signals, now);
}
function lit(p, rpm) {
  if (!p.dynamics.length) return 0;
  const a = band(p);
  if (a.from >= a.to) return 0;
  return Math.min(a.count, Math.max(0, Math.ceil((rpm-a.from)*a.count/(a.to-a.from))));
}
let pairs = 0;
for (const entry of themes) {
  const raw = read(entry).theme;
  const opts = raw.options.find(o=>o.id==='shift-lights');
  settings.shiftStyle = 'theme';
  signals.set('engine.oil.temp', 90, now);
  for (const v of opts.values) {
    const layout = applyOptions(raw, {[opts.id]:v.id});
    const [ramp, solid] = ['shift-lights', 'shift-solid'].map(key => layout.pieces.find(p=>p.key===key));
    if (v.id==='off') {
      for (const p of [ramp,solid]) {
        assert.equal(lit(p, 7900), 0);
        assert.equal(p.colors.u_off, '#00000000');
        assert.ok(p.colorArrays.u_colors.every(c=>c==='#00000000'));
      }
    } else {
      const threshold = Number(v.label.replace(/,/g,'').split(' ')[0]);
      assert.ok(Number.isFinite(threshold));
      assert.equal(lit(solid, threshold-0.25), 0);
      assert.equal(lit(solid, threshold), solid.dynamics[0].count);
      assert.equal(lit(ramp, threshold-1500), 0);
      assert.equal(lit(ramp, threshold), ramp.dynamics[0].count);
      if (v.id.endsWith('-dim')) {
        assert.notEqual(solid.colorArrays.u_colors[0], '#ff1426');
        assert.notEqual(solid.colorArrays.u_colors[0], '#00000000');
        assert.equal(solid.colors.u_off, '#00000000');
      }
    }
    pairs++;
  }
  const [ramp, solid] = ['shift-lights', 'shift-solid'].map(key=>raw.pieces.find(p=>p.key===key));
  settings.shiftStyle='off';
  assert.equal(lit(ramp,7800)+lit(solid,7800),0);
  settings.shiftStyle='fixed';
  assert.equal(band(ramp).from,4500);
  assert.equal(band(solid).to,6000);
  settings.shiftStyle='progressive';
  assert.equal(band(ramp).from,3000);
  assert.equal(band(solid).to,6000);
  settings.redlineRpm=5500;
  assert.equal(band(solid).to,4500);
  settings.shiftLead=500;
  assert.equal(band(solid).to,5000);
  settings.redlineRpm=7000;
  settings.shiftLead=1000;
  signals.set('engine.oil.temp', 15, now);
  assert.equal(band(solid).to, 4500);
  signals.set('engine.oil.temp', 60, now);
  assert.equal(band(solid).to,5250);
  signals.invalidate('engine.oil.temp');
  assert.equal(band(solid).to,4500);
  settings.coldGuard='off';
  assert.equal(band(solid).to,6000);
  settings.coldGuard='on';
  settings.shiftStyle='countin';
  now+=1000;
  signals.set('engine.oil.temp', 80, now);
  signals.set('engine.rpm', 4000, now);
  assert.equal(band(ramp).from,5750);
  now+=100;
  signals.set('engine.rpm',4200,now);
  assert.equal(band(ramp).from,4000);
  assert.equal(band(solid).to,6000);
  now+=100;
  signals.set('engine.rpm',3800,now);
  assert.equal(band(ramp).from,5750);
  now+=3100;
  assert.equal(band(solid).to,4500);
}
assert.equal(themes.length,16);
console.log('Shift checks passed for ' + pairs + ' per-theme lamp pairs across ' + themes.length +
  ' layouts, global styles, redline, lead, cold oil, missing signals and rate changes.');
