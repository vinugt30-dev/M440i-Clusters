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
const pictures = load('./thumbs').library(dir,console);
const options = load('./options');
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
  assert.ok(options.applyOptions(theme,prefs));
  console.log('OK',entry.name);
}
console.log(themes.length,'themes and thumbnails,',count,'image layers checked.');
