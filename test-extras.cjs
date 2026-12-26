'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// Run after python3 kit/tools/build.py g22clusters --preview-only.
const assert = require('node:assert/strict');
const path = require('node:path');
const req = require('node:module').createRequire(path.resolve(__dirname,'dist/g22clusters/source/javascript/app.js'));
const { Recorder } = req('./kit/record');
const { theme } = req('./kit/themes');
const { themes } = req('./themes_index');
const { read } = req('./panels');
const { evaluate } = req('./conditions');
const { SignalStore } = req('./signals');
const { settings, apply, paletteId, holiday, Sport } = req('./extras');
const values = Object.fromEntries(settings.map(s=>[s.key,s.default]));
Object.assign(values,{temperature:'celsius',pressure:'bar',power:'kw',clock:'12h'});
const prefs = {get:k=>values[k]};
const store = new SignalStore();
const day = Date.UTC(2026,11,25,17);
assert.equal(new Set(settings.map(s=>s.key)).size,settings.length);
for(const s of settings) assert.ok(s.options.some(o=>o[0]===s.default));
assert.equal(settings.filter(s=>/^readout[1-7]$/.test(s.key)).length,7);
assert.ok(settings.find(s=>s.key==='gTrail').options.some(o=>o[0]==='4'));
values.holiday='auto';
for(const [m,d,name] of [[12,25,'christmas'],[1,1,'newyear'],[10,12,'thanksgiving'],[11,26,'thanksgiving'],[7,4,'july4'],[7,3,'off']])
  assert.equal(holiday(prefs,Date.UTC(2026,m-1,d,12),-300),name);
assert.equal(holiday(prefs,Date.UTC(2026,6,4,1),-300),'off');
store.set('light.low.beam',true,day);
values.tempWhenNeeded='on';
values.holiday='christmas';
let tempCount=0,boostCount=0;
for (const entry of themes) {
  const base = read(entry).theme;
  const palette = base.paletteSelection.default;
  const original = base.palettes[palette].colors;
  const before = JSON.stringify(base);
  const x = apply(base,prefs,store,-300);
  assert.equal(x.layers,base.pieces.length+base.images.length);
  const night = x.palettes[paletteId(palette,prefs,store)].colors;
  assert.equal(x.palettes[palette].colors.accent,'#6ce1b6');
  assert.notEqual(night.text,original.text);
  for (const token of ['danger','warning','success']) assert.equal(night[token],original[token]);
  for (const p of x.pieces) for (const d of p.dynamics||[]) {
    const b=d.binding;
    if(!b || d.kind!=='text') continue;
    if (b.signal==='engine.boost') {boostCount++; assert.ok(d.zones.length)}
    if(!['engine.oil.temp','engine.coolant.temp'].includes(b.signal)) continue;
    tempCount++;
    for (const [n,visible] of [[50,true],[89,false],[142,true]]) {
      store.set(b.signal,n,day);
      assert.equal(evaluate(p.visibleWhen,store,day),visible);
    }
    assert.ok(d.zones.some(z=>z.color==='$warning'));
  }
  values.warnOil='0';
  const silent = apply(base,prefs,store,0);
  for (const p of silent.pieces) for (const d of p.dynamics||[]) {
    if (!d.binding || d.binding.signal!=='engine.oil.temp' || d.kind!=='text') continue;
    assert.ok(!(d.zones||[]).some(z=>z.color==='$warning'));
    store.set('engine.oil.temp',90,day);
    assert.equal(evaluate(p.visibleWhen,store,day),false);
    store.set('engine.oil.temp',120,day);
    assert.equal(evaluate(p.visibleWhen,store,day),true);
  }
  values.warnOil='120';
  values.showBoost='off';
  const without = apply(base,prefs,store,0);
  assert.ok(!without.pieces.some(p=>(p.dynamics||[]).some(d=>d.binding && d.binding.signal==='engine.boost')));
  assert.ok(without.layers<=x.layers);
  assert.equal(JSON.stringify(base),before);
  values.showBoost='on';
}
assert.ok(tempCount>0 && boostCount>0);
class Output extends Recorder {
  constructor(){super(1600,520); this.labels=[]}
  text(label,x,y,size,colour,opts) {
    this.labels.push(label);
    assert.ok(y>=44 && y<520);
    const w=this.textWidth(label,size,opts);
    if (y===211 || y===465) assert.ok(w<293,label+' too wide '+w);
    if (y===281 || y===327) assert.ok(w<203,label+' too wide '+w);
    return super.text(label,x,y,size,colour,opts);
  }
}
const sport = new Sport(prefs,store,()=>-300);
const draw = now => {
  const cv=new Output();
  sport.draw(cv,theme(),now);
  assert.ok(cv.words().length);
  return cv.labels.join(' | ');
};
assert.match(draw(day),/NO LIVE DATA/);
for(const [key,n] of Object.entries({'chassis.accel.lat':0.33,'chassis.accel.lon':0.12,'engine.boost':1.8,
  'engine.power':267,'engine.torque':481,'engine.oil.temp':122,'engine.coolant.temp':91,'fuel.volume':42,'vehicle.range':380}))
  store.set(key,n,day);
for(let i=0;i<30;i++) sport.sample(day+i*100,true);
const now=day+2900;
assert.equal(sport.points.length,21);
assert.match(draw(now),/0.33 g/);
assert.match(draw(now),/BMW M440i/);
assert.match(draw(now),/FUEL .* RANGE .* TRIP .* SPEED/);
values.badgeBMW='off';
assert.match(draw(now),/M440i/);
assert.doesNotMatch(draw(now),/BMW/);
values.badgeBMW='on';
values.badge='g22';
assert.match(draw(now),/G22/);
assert.doesNotMatch(draw(now),/BMW/);
for(const [key,setting] of [['oil','warnOil'],['coolant','warnCoolant'],['boost','warnBoost']]){
  const limit=values[setting];
  values[setting]='0';
  assert.equal(sport.alert(key,999),false);
  assert.match(draw(now),/\/ Off/);
  values[setting]=limit;
}
values.gFlipLat='on';
values.gFlipLong='on';
assert.match(draw(now),/-0.33 g/);
assert.match(draw(now),/-0.12 g/);
assert.equal(sport.alert('oil',122),true);
values.alerts='off';
assert.equal(sport.alert('oil',122),false);
values.showBoost='off';
assert.doesNotMatch(draw(now),/BOOST|1.8 bar/);
values.showBoost='on';
values.alerts='on';
values.temperature='fahrenheit'; values.pressure='psi'; values.power='hp';
assert.match(draw(now),/psi/);
assert.match(draw(now),/hp/);
assert.match(draw(now),/°F/);
for(const [metric] of settings.find(s=>s.key==='readout7').options) {
  values.readout7=metric;
  draw(now);
}
values.gTrail='0';
sport.sample(now,true);
assert.equal(sport.points.length,1);
sport.sample(day+3300,true);
assert.equal(sport.points.length,0);
sport.sample(day+3400,false);
assert.match(draw(day+3400),/NO LIVE DATA/);
console.log('16 layouts: night and seasonal colours, alert zones, boost and temperature visibility, Sport readouts, G-meter trail and axes passed.');
