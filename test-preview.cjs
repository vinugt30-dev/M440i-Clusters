'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// Exercise the staged app with mock subscriptions, a virtual clock and an
// in-memory renderer. No sockets, SDK, removable media or vehicle needed.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const dir = path.join(__dirname, 'dist/g22clusters/source/javascript');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cluster-test-'));
const req = require('node:module').createRequire(path.join(dir, 'app.js'));
const spec = req('./kit/app-spec.json');
const { SignalStore } = req('./signals');
const { SPEED, GEAR, PARK_AGE } = req('./park_check');
const { Recorder } = req('./kit/record');
const { theme } = req('./kit/themes');
const base = req('./engine');
const nativeNow = Date.now;
let now = 100000, engine, renderer, start, refresh, change, pause, panic, hide;
let visible = true, demo = false, hold = null, live = true;
const clicks = {}, tap = {}, fields = {}, links = {}, watchOpts = {}, warnings = [], labels = [];
const log = {info() {}, warn(s) {warnings.push(s)}};
const store = new SignalStore();
const data = Object.fromEntries(spec.settings.map(s => [s.key, s.default]));
data.show = 'on'; // simulate an upgrade from 1.6.0
const settings = {
  get(k) {return data[k]},
  set(k,v) {data[k] = v; if (change) change(k)},
  item(k) {return spec.settings.find(s => s.key === k)},
  onChange(f) {change = f}
};
class Client extends req('./cluster_render_client').ClusterRender {
  connect() {
    renderer = this;
    this.ready = true;
    this.targets = 'panel:1920x720,map:1088x480';
    this.emit('ready');
  }
}
class Engine extends base.ClusterEngine {
  start() {engine = this}
}
class Canvas extends Recorder {
  text(s,...args) {labels.push(String(s)); return super.text(s,...args)}
  target(x,y,w,h,fn,key,r) {tap[key] = fn; return super.target(x,y,w,h,fn,key,r)}
}
const ctx = {
  dataDir, spec, log, settings, theme: () => theme(), canvas: (w,h) => new Canvas(w,h),
  ui: {
    onClick(k,f) {clicks[k] = f}, onVisible(f) {hide = f}, onFocus() {},
    isVisible() {return visible}, hasFocus() {return true},
    text() {}, async image(k,cv) {assert.ok(cv.words().length)}
  },
  onPanic(f) {panic = f}, onTab() {}, loop(k,hz,f) {refresh = f},
  signals: {async watch(id, instance, handlers, logger, opts) {
    fields[id] = handlers;
    watchOpts[id] = opts;
    return links[id] = {iface:id, available:true};
  }}
};
const env = {
  Date, console, Buffer, process, __dirname:dir, setTimeout:()=>({}), setInterval:()=>({}),
  clearInterval() {}, clearTimeout() {}
};
function startVehicle(context, opts) {
  const filename = path.join(dir, 'kit/car.js');
  const mod = {exports:{}};
  vm.runInNewContext(fs.readFileSync(filename,'utf8'),
    {...env, module:mod, require:require('node:module').createRequire(filename)}, {filename});
  const car = new mod.exports(context,['speed','gear','rpm'],{},opts.parkCheck);
  return {store, car, carUnits:()=>null, hold:()=>hold, live:()=>live,
    status:()=>({demo,raw:{},providers:'test'})};
}
const substitutes = {
  './kit/mgu': {run:o=>{start=o.start}}, './vehicle':{startVehicle},
  './engine': {...base,ClusterEngine:Engine}, './cluster_render_client':{ClusterRender:Client},
  './usb_themes': {...req('./usb_themes'), UsbWatcher:class {start(){}}}
};
const filename = path.join(dir, 'app.js');
const speed = v => fields[SPEED].statusCarSpeed2({speedVehicleCentreOfGravity:v});
const selector = v => fields[GEAR].DataPowerTrain2({statusGearSelectionDrive:v});
const stage = v => fields[GEAR].statusGearboxDrive({statusActualStageDrive:v,statusActualGearDrive:'N_OR_P'});
function sample() {
  stage('P'); selector('P'); speed(0);
  store.set('drive.mode','SPORT',now);
  store.set('engine.rpm',800,now);
  store.set('transmission.gear','P',now);
  store.set('vehicle.speed',0,now);
}
function ticks(n) {
  while (n--) {
    now += 250;
    sample(); pause(); engine.tick();
    if (engine.shown) renderer.emit('target','panel','shown');
  }
}
function off() {
  assert.equal(engine.enabled(),false);
  assert.equal(engine.shown,false);
  assert.equal(renderer.layers.size,0);
}
async function test() {
  Date.now = () => now;
  vm.runInNewContext(fs.readFileSync(filename,'utf8'), {...env,
    require:id=>substitutes[id]||req(id), setInterval(f,ms){if (ms===250) pause=f}
  }, {filename});
  await start(ctx);
  await Promise.resolve();
  assert.equal(data.show,'off');
  assert.ok(!clicks.BTN_SHOW);
  assert.equal(engine.theme.name,'G22');
  await tap['theme-try'](); off(); // no speed or Park
  speed(0); await tap['theme-try'](); off();
  ticks(8); off();
  const seen = new Set();
  for(let i=0;i<16;i++) {
    seen.add(engine.theme.name);
    await clicks.BTN_THEME(); await clicks.BTN_PALETTE(); ticks(1); await refresh();
  }
  assert.equal(seen.size,16);
  assert.equal(engine.theme.name,'G22');
  settings.set('palette','auto');
  settings.set('modeThemeSport','g22-mlite');
  ticks(1); await refresh();
  assert.equal(engine.theme.name,'M Lite');
  assert.ok(labels.some(s=>s.includes('39 layers')));
  assert.ok(!labels.some(s=>s.includes('undefined layers')));
  await clicks.BTN_MODE_TEST(); ticks(8); assert.ok(engine.shown);
  assert.equal(engine.theme.name,'M Lite');
  await clicks.BTN_MODE_TEST(); off();
  await tap['theme-try'](); ticks(39);
  assert.ok(engine.shown && renderer.layers.size>0);
  assert.equal(engine.theme.name,'G22');
  ticks(1); off(); assert.equal(engine.theme.name,'M Lite');
  await clicks.BTN_MODE_TEST(); off(); // stale Stop cannot re-arm
  await refresh();
  console.log('All 16 selections, layer count, mode test, Stop and 10-second expiry passed.');
  settings.set('modeThemeSport','theme');
  const cancel = async (event) => {
    ticks(1); await refresh(); await tap['theme-try'](); ticks(8); assert.ok(engine.shown);
    event(); engine.tick(); off();
    visible=true; live=true; renderer.ready=true; hold=null; panic(false);
    settings.set('demo','off'); links[GEAR].available=true; links[SPEED].available=true;
    ticks(9); off(); // recovery alone must never re-arm
  };
  await cancel(()=>speed(1)); // even one raw speed increment
  await cancel(()=>speed(65535));
  await cancel(()=>speed(undefined));
  await cancel(()=>stage('D'));
  await cancel(()=>selector('N'));
  await cancel(()=>selector('R'));
  await cancel(()=>selector('NP'));
  await cancel(()=>selector(null));
  await cancel(()=>{links[GEAR].available=false});
  await cancel(()=>watchOpts[SPEED].onUnavailable());
  await cancel(()=>{now+=2100;store.set('vehicle.speed',0,now)});
  now+=PARK_AGE;
  speed(0); await refresh(); await tap['theme-try'](); off(); // stale P
  await cancel(()=>watchOpts[GEAR].onUnavailable());
  await cancel(()=>{live=false});
  await cancel(()=>{hold='wait'});
  await cancel(()=>settings.set('demo','on'));
  await cancel(()=>{visible=false;hide('MAIN',false)});
  await cancel(()=>panic(true));
  await cancel(()=>renderer.emit('disconnected'));
  await cancel(()=>{now-=25000});
  selector('D'); stage('P'); store.set('chassis.handbrake',true,now);
  await tap['theme-try'](); off();
  assert.deepEqual(warnings.filter(s=>!s.includes('disconnected')),[]);
  console.log('Movement, invalid/stale data, gear disagreement, provider loss, demo, visibility, panic, clock and disconnect checks passed.');
}
test().catch(e=>{console.error(e.stack);process.exitCode=1}).finally(()=>{
  Date.now=nativeNow;
  fs.rmSync(dataDir,{recursive:true,force:true});
});
