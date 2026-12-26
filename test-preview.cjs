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
const CDS = 'de.bmw.infotainment.vehicle.CDS';
const KOMBI = 'de.bmw.infotainment.KombiIF';
const { Recorder } = req('./kit/record');
const { theme } = req('./kit/themes');
const base = req('./engine');
const nativeNow = Date.now;
let background, now = 100000, engine, renderer, start, refresh, change, pause, panic, hide;
let visible = true, demo = false, hold = null, live = true, focused = true, focus;
let touch;
const clicks = {}, tap = {}, fields = {}, links = {}, watchOpts = {}, warnings = [], labels = [];
const log = {info() {}, warn(s) {warnings.push(s)}};
const store = new SignalStore();
const data = Object.fromEntries(spec.settings.map(s => [s.key, s.default]));
const settings = {
  get(k) {return data[k]},
  set(k,v) {data[k] = v; if (change) change(k)},
  item(k) {return spec.settings.find(s => s.key === k)},
  onChange(f) {change = f}
};
let cutEvents = [];
class Client extends req('./cluster_render_client').ClusterRender {
  cutout(panel, rect, id) {
    cutEvents.push({panel,rect,active:this.layers.size});
    return super.cutout(panel,rect,id);
  }
  connect() {
    renderer = this;
    this.ready = true;
    this.cuts = true;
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
    onClick(k,f) {clicks[k] = f}, onVisible(f) {hide = f}, onFocus(f) {focus = f},
    isVisible() {return visible}, hasFocus() {return focused},
    text() {}, async image(k,cv) {assert.ok(cv.words().length)}
  },
  onTouch(f) {touch = f}, onPanic(f) {panic = f}, onTab() {}, loop(k,hz,f) {refresh = f},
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
  const extra = {[KOMBI]:{statusMenuCCMessage:()=>{}}};
  const car = new mod.exports(context,['speed','gear','rpm'],extra,opts.parkCheck);
  return {store, car, carUnits:()=>null, hold:()=>hold, live:()=>live,
    status:()=>({demo,raw:{},providers:'test'})};
}
const substitutes = {
  './kit/mgu': {run:o=>{start=o.start; background=o.background}}, './vehicle':{startVehicle},
  './engine': {...base,ClusterEngine:Engine}, './cluster_render_client':{ClusterRender:Client},
  './usb_themes': {...req('./usb_themes'), UsbWatcher:class {start(){}}}
};
const filename = path.join(dir, 'app.js');
const speed = v => fields[SPEED].statusCarSpeed2({speedVehicleCentreOfGravity:v});
const selector = v => fields[GEAR].DataPowerTrain2({statusGearSelectionDrive:v});
const stage = (v,g='N_OR_P') => fields[GEAR].statusGearboxDrive({statusActualStageDrive:v,statusActualGearDrive:g});
const rpm = v => fields[CDS].statusEngineSpeed2({actualValueRPMEngineCrankshaft:v});
const cc = (a=0,b=65534,c=0) => fields[KOMBI].statusMenuCCMessage({
  numberCheckControlMessage1:a, numberCheckControlMessage2:b, numberCheckControlMessage3:c
});
function off() {
  assert.equal(engine.enabled(),false);
  assert.equal(engine.shown,false);
  assert.equal(renderer.layers.size,0);
}
// Even if another sample refreshes all the stored values, each raw feed must
// remain current on its own. Drive mode changes must not swap active layers.
function liveTicks(n, kmh=0, omit=null) {
  while (n--) {
    now += 250;
    stage(kmh?'D':'P', kmh?'G1':'N_OR_P');
    selector(kmh?'_1':'P');
    if (omit !== SPEED) speed(kmh*64);
    if (omit !== CDS) rpm((kmh?3200:800)*4);
    if (omit !== KOMBI) cc();
    store.set('vehicle.speed',kmh,now);
    store.set('engine.rpm',kmh?3200:800,now);
    store.set('transmission.gear',kmh?'1':'P',now);
    store.set('drive.mode',kmh?'COMFORT':'SPORT',now);
    pause(); engine.tick();
    if (engine.shown) renderer.emit('target','panel','shown');
  }
}
async function select() {
  await refresh();
  await tap['theme-select']();
}
function active() {
  assert.ok(engine.enabled() && engine.shown && renderer.layers.size && !engine.waiting.length);
}
async function startLive() {
  liveTicks(2); off();
  await select(); liveTicks(48); active();
}
async function lockedInputs() {
  const key=data.clusterTheme, initial=engine.theme;
  await refresh();
  await clicks.BTN_THEME();
  assert.equal(typeof touch,'function');
  await touch(1,800,200); await touch(2,600,200); await touch(3,500,200);
  liveTicks(8,25);
  assert.equal(data.clusterTheme,key);
  assert.equal(engine.theme,initial);
}
async function pickerTests() {
  assert.equal(engine.theme.name,'G22');
  liveTicks(8); off(); await refresh();
  // Simulate an already rendered button whose inputs are no longer valid.
  const choose = tap['theme-select'];
  assert.equal(typeof choose,'function');
  const deny = async event => {
    liveTicks(2); event(); await choose(); liveTicks(12); off();
  };
  await deny(()=>speed(1));
  await deny(()=>{stage('D','G1'); selector('_1')}); // stationary in D
  await deny(()=>selector('R'));
  await deny(()=>{selector('NP'); stage('P'); store.set('chassis.handbrake',true,now)});
  await deny(()=>{now+=PARK_AGE; speed(0); rpm(3200); cc()});
  await deny(()=>cc(275));
  await deny(()=>{renderer.cuts=false});
  renderer.cuts=true;
  // No deferred activation when movement precedes a confirmed panel.
  liveTicks(2); await select(); assert.ok(engine.enabled());
  liveTicks(12,12); off(); await lockedInputs(); off();
  await startLive(); assert.equal(engine.theme.name,'G22');
  const seen = new Set();
  for (let i=0;i<16;i++) {
    const current=engine.theme;
    assert.equal(renderer.cutouts.size,0); // no permanent gap in the gauges
    if (i === 0) {
      stage('R','R'); selector('R'); speed(3*64); pause(); engine.tick(); active();
      speed(0); stage('N'); selector('N'); pause(); engine.tick(); active();
    }
    seen.add(current.name);
    liveTicks(48,25); active();
    if (i===0) {
      await lockedInputs(); active();
      focused=false; if (focus) focus('MAIN',false);
      visible=false; if (hide) hide('MAIN',false);
      liveTicks(480,25); active();
      visible=true; if (hide) hide('MAIN',true);
      focused=true; if (focus) focus('MAIN',true);
    }
    assert.equal(engine.theme,current);
    liveTicks(4); await refresh();
    await clicks.BTN_THEME(); liveTicks(48); active();
    assert.notEqual(engine.theme.name,current.name);
  }
  assert.equal(seen.size,16);
  assert.equal(engine.theme.name,'G22');
  assert.ok(!labels.some(s=>s.includes('undefined layers')));
  await clicks.BTN_ORIGINAL(); liveTicks(2); off();
  liveTicks(12,25); off(); liveTicks(12); off();
  assert.deepEqual(warnings.filter(s=>!s.includes('disconnected')),[]);
  console.log('One-tap selection, all 16 layouts, BMW original, parked-only changes, and 120 seconds in Drive with the app hidden passed.');
}
async function faultTests() {
  const cancel = async event => {
    await startLive(); liveTicks(4,25); active();
    event(); engine.tick(); off();
    live=true; hold=null; panic(false); settings.set('demo','off');
    links[GEAR].available=true; renderer.cuts=true; renderer.ready=true; renderer.emit('ready');
    liveTicks(12,25); off(); liveTicks(8); off();
  };
  for (const id of [SPEED,CDS,KOMBI]) {
    await cancel(()=>liveTicks(9,25,id));
    await cancel(()=>watchOpts[id].onUnavailable());
  }
  await cancel(()=>watchOpts[GEAR].onUnavailable());
  await cancel(()=>{links[GEAR].available=false});
  await cancel(()=>speed(65535));
  await cancel(()=>speed(undefined));
  await cancel(()=>rpm(65535));
  cutEvents=[];
  await cancel(()=>cc(0,65534,275));
  assert.ok(cutEvents[0].rect && cutEvents[0].active>0);
  assert.ok(!cutEvents[1].rect && cutEvents[1].active===0);
  await cancel(()=>cc(0,65535));
  await cancel(()=>fields[KOMBI].statusMenuCCMessage({numberCheckControlMessage1:0}));
  await cancel(()=>selector('N')); // inconsistent transition from Drive at speed
  await cancel(()=>selector('NP'));
  await cancel(()=>selector(null));
  await cancel(()=>selector('R'));
  await cancel(()=>stage('R','R'));
  await cancel(()=>{live=false});
  await cancel(()=>{hold='wait'});
  await cancel(()=>{now-=25000});
  await cancel(()=>settings.set('demo','on'));
  await cancel(()=>panic(true));
  await cancel(()=>{renderer.ready=false; renderer.emit('disconnected')});
  await cancel(()=>renderer.emit('layer',1,'error','simulated'));
  await cancel(()=>renderer.emit('refused','effect',1,'simulated'));
  await cancel(()=>renderer.emit('layer',1,'stalled','simulated'));
  await cancel(()=>renderer.emit('target','panel','unavailable'));
  await cancel(()=>renderer.emit('target','panel','idle'));
  await cancel(()=>{renderer.cuts=false});
  renderer.cuts=true;
  console.log('Stale or invalid inputs, warnings, inconsistent gear changes, provider loss, demo, clock, panic and renderer failures release the panel. Recovery stays off.');
}
async function startupTests() {
  const bg = {app:{},dataDir,spec,log,settings,signals:ctx.signals,onPanic:ctx.onPanic};
  const reboot = async (interactive=false) => {
    engine=null; renderer=null; change=null;
    await background(interactive ? {...bg,app:{rhmiApplication:{}}} : bg);
    if (interactive) {assert.equal(engine,null); await start(ctx)}
    await Promise.resolve();
  };
  assert.equal(data.startWithCar,'off');
  assert.equal(req('../package.json').mguAppStartType,'autostart');
  assert.ok(!clicks.BTN_SHOW && !clicks.BTN_MODE_TEST && !tap['theme-try']);
  assert.ok(!spec.settings.some(x=>x.key==='units'));
  data.units='mph-fahrenheit'; data.show='on'; // legacy profile
  await reboot(true); liveTicks(16); off(); assert.equal(data.show,'off');
  await select(); liveTicks(48); active();
  assert.equal(data._restoreLayout,data.clusterTheme);
  const key=data.clusterTheme;
  await reboot(); assert.equal(engine,null); // off must not create a headless renderer
  await reboot(true); liveTicks(18); off();
  settings.set('startWithCar','on'); liveTicks(16); off(); // preference only
  await reboot(); assert.ok(engine); off();
  liveTicks(48); active(); assert.equal(engine.theme.id,key);
  liveTicks(480,32); active();
  await reboot(); liveTicks(36,25); off(); liveTicks(24); off(); // no late activation
  await reboot(); now+=61000; liveTicks(24); off();
  await reboot(); liveTicks(10,0,KOMBI); off();
  liveTicks(48); active(); assert.equal(engine.theme.id,key);
  await reboot(true); liveTicks(48); active(); assert.equal(engine.theme.id,key);
  await clicks.BTN_ORIGINAL(); off(); assert.equal(data._restoreLayout,'');
  await reboot(); assert.equal(engine,null);
  await reboot(true); liveTicks(12); off();
  await select(); liveTicks(48); active();
  renderer.emit('disconnected'); off(); assert.equal(data._restoreLayout,'');
  await reboot(); assert.equal(engine,null);
  console.log('Fresh and upgraded profiles, both startup options, headless and normal launch, movement before activation, timeout, original and fault recovery passed.');
}
async function test() {
  Date.now = () => now;
  vm.runInNewContext(fs.readFileSync(filename,'utf8'), {...env,
    require:id=>substitutes[id]||req(id), setInterval(f,ms){if (ms===250) pause=f}
  }, {filename});
  await start(ctx);
  await Promise.resolve();
  await pickerTests();
  await faultTests();
  await startupTests();
}
test().catch(e=>{console.error(e.stack);process.exitCode=1}).finally(()=>{
  Date.now=nativeNow;
  fs.rmSync(dataDir,{recursive:true,force:true});
});
