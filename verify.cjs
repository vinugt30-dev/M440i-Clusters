'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// Run after python3 kit/tools/build.py g22clusters --preview-only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const [component] = require('./mgu-repo.json').components;
const app = require('./'+component.path+'/app.json');
const settings = Object.fromEntries(app.settings.map(x => [x.key, x]));
assert.equal(component.id, app.id);
assert.equal(component.title, app.title);
assert.deepEqual(component.build.args, [app.id]);
for (const name of ['demo','store','recordDrive']) assert.equal(settings[name].default,'off');
const dir = path.join(__dirname, 'dist', app.id, 'source/javascript');
const filename = path.join(dir, 'app.js');
const load = createRequire(filename);
const {themes,cards} = load('./themes_index');
assert.equal(themes.length,16);
assert.equal(settings.show,undefined);
assert.equal(load('./panels').parserVersion,'0.2.38');
assert.equal(require('./apps/g22clusters/package.json').version,app.version);
assert.equal(new Set(themes.map(x=>x.id)).size,16);
assert.deepEqual(settings.clusterTheme.options,themes.map(x=>[x.id,x.name]));
assert.equal(settings.clusterTheme.default, 'noctane-g22');
assert.equal(Object.keys(settings).length,app.settings.length);
assert.deepEqual(load('./kit/app-spec.json').settings,app.settings);
for (const extra of load('./extras').settings) assert.deepEqual(settings[extra.key],extra);
for (const field of app.settings) {
  const values = field.type==='choice' ? field.options.map(o=>o[0]) : field.steps;
  assert.ok(values.includes(field.default),field.key+' missing default');
  assert.equal(new Set(values).size,values.length,field.key+' duplicate option');
}
for (const [mode,key] of load('./drive_themes').MODES) {
  assert.deepEqual(settings[key].options.slice(2),settings.clusterTheme.options,mode);
}
for (const mode of ['HYBRID','ELECTRIC'])
  assert.equal(load('./signals').driveModeOf('PHEV_'+mode+'_STANDARD'),mode);
assert.equal(settings.redlineRpm.default-settings.shiftLead.default,6000);
assert.equal(settings.startWithCar.default,'off');
assert.equal(settings.keepStrip.default,'on');
console.log(app.settings.length+' settings verified against the staged app.');
const pictures = load('./thumbs').library(dir,console);
const options = load('./options');
const { applyUnits, unitGroups } = load('./units');
const { SignalStore } = load('./signals');
const meter = Object.create(load('./engine').ClusterEngine.prototype);
meter.signals = new SignalStore();
const groups = unitGroups('mph-fahrenheit', { speed:'mph', consumption:'mpg_us' });
assert.deepEqual(groups,[]);
let litreDisplays = 0;
function checkMetric(panel) {
  const seen = new Set();
  for (const piece of panel.pieces) for (const d of piece.dynamics) {
    const b = d.binding;
    if (!b) continue;
    seen.add(b.signal);
    const units = {
      'vehicle.speed':['kmh','km/h'], 'vehicle.range':['km','km'],
      'vehicle.trip.distance':['km','km'], 'fuel.volume':['liter','L']
    }[b.signal];
    if (units) {
      assert.equal(b.catalogUnit,units[0]);
      assert.equal(b.unit || b.catalogUnit,units[0]);
      assert.equal(b.unitSymbol,units[1]);
      if (d.secondary) assert.equal(d.secondary.text,units[1]);
    }
    if (b.signal === 'fuel.level') {
      assert.notEqual(d.kind,'text');
      assert.equal(b.catalogUnit,'percent');
    }
    if (b.signal === 'fuel.volume') {
      meter.signals.set('fuel.level',68,1000);
      meter.signals.invalidate('fuel.volume');
      const read = () => meter._displayText(b,d.format,1000).text;
      assert.equal(read(),'-'); // Never substitute a percentage.
      meter.signals.set('fuel.volume',37,1000);
      assert.equal(read(),'37');
      meter.signals.set('fuel.volume',0,1000);
      assert.equal(read(),'0');
    }
  }
  assert.ok(seen.has('vehicle.speed') && seen.has('vehicle.range'));
  return seen.has('fuel.volume');
}

let registered = false;
const sandbox = {console, Buffer, __dirname:dir, __filename:filename,
  require(id) {
    if (id === './kit/mgu') return {run(o){registered=typeof o.start==='function'}};
    if (id === './kit/i18n') return {getLanguage:()=> 'en',t:s=>s};
    return load(id);
  }
};
vm.runInNewContext(fs.readFileSync(filename,'utf8')+'\nthis.loadPanel = loadTheme;',sandbox,{filename});
assert.ok(registered);
let count = 0;
for(const entry of themes) {
  const {key,theme,fonts,pixels} = sandbox.loadPanel(entry.id);
  assert.equal(key,entry.id);
  assert.equal(theme.id,key);
  assert.equal(theme.name,entry.name);
  assert.equal(theme.layers,theme.images.length+theme.pieces.length);
  assert.equal(cards[key].layers,theme.layers);
  assert.doesNotMatch(JSON.stringify(theme),/chassis\.brake|engine\.throttle/);
  if (key==='g22-carbon' || key==='g22-corsa') assert.ok(theme.signals.includes('engine.power'));
  if (key==='g22-carbon') assert.ok(theme.signals.includes('engine.torque'));
  assert.ok(pictures.get(entry.thumb));
  assert.ok(theme.options.some(x=>x.id==='colour'));
  assert.ok(theme.options.some(x=>x.id==='shift-lights'));
  for (const face of theme.fonts) assert.ok(fonts[face].pixels.length);
  for (const img of theme.images) {
    const data=pixels[img.file];
    assert.ok(Buffer.isBuffer(data));
    assert.equal(data.length,img.iw*img.ih*(img.format==='etc2rgba'?1:4));
    count++;
  }
  const prefs=options.resolveChoices(theme,{});
  const metric = applyUnits(theme,groups);
  const displaysLitres = checkMetric(options.applyOptions(metric,prefs,groups));
  if (displaysLitres) litreDisplays++;
  for (const o of theme.options) for (const value of o.values) {
    const next = Object.assign({},prefs,{[o.id]:value.id});
    assert.equal(checkMetric(options.applyOptions(metric,next,groups)),displaysLitres);
  }
  console.log('OK',entry.name);
}
console.log(themes.length,'themes and thumbnails,',count,'image layers checked.');
assert.equal(litreDisplays,10);
console.log('All layouts use km/h and km. All 10 numeric tank displays use reported litres.');
