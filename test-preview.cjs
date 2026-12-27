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
let touch, tabChanged, sampleSport;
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
const windowRect = {x:740, y:570, w:580, h:150};
const cutEvents = [], uncovered = [];
const hasWindow = client => {
  const cut = client.cutouts.get('panel 1');
  return cut && cut.target==='panel' && cut.id===1 &&
    Object.entries(windowRect).every(([k,v])=>cut[k]===v);
};
class Client extends req('./cluster_render_client').ClusterRender {
  cutout(panel, rect, id) {
    cutEvents.push({panel,rect,id,active:this.layers.size});
    if (!rect && this.layers.size) uncovered.push('window removed before layers');
    return super.cutout(panel,rect,id);
  }
  _add(kind, opts) {
    if (opts.target === 'panel' && !hasWindow(this)) uncovered.push(kind);
    return super._add(kind, opts);
  }
  connect() {
    renderer = this;
    this._event({ev:'hello',proto:1,backend:'id7',cutout:1,text:1,host_layers:1,
      targets:'map:1088x480,panel:1920x720,hud:800x480'});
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
  onTouch(f) {touch = f}, onPanic(f) {panic = f}, onTab(f) {tabChanged=f}, loop(k,hz,f) {refresh = f},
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
  assert.equal(renderer.cutouts.size,0);
}
// Even if another sample refreshes all the stored values, each raw feed must
// remain current on its own. Drive mode changes must not swap active layers.
let delayImages=false, observedStalls=0, stallTrim=false;
const uploadStarts=new WeakMap();
const layerState=new WeakMap();
function layerEvent(layer,state) {
  if (layerState.get(layer)===state) return;
  layerState.set(layer,state);
  renderer._event({ev:'layer',ref:layer.ref,state});
}
let subscription='verified';
function liveTicks(n, kmh=0, omit=null, mode=kmh?'COMFORT':'SPORT') {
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
    store.set('drive.mode',mode,now);
    pause(); engine.tick();
    if (engine.shown) {
      // Target events arrive only on changes, including across layout swaps.
      if (engine.targetState.indexOf('shown')!==0 || engine.panelRendering!==(subscription||''))
        renderer._event({ev:'target',target:'panel',state:'shown',rendering:subscription,
          holder:'us',reason:'',retry_in_ms:-1,guide_disabled:0,disabled:0});
      for (const p of engine.pieces) if (p.ref && p.visible) layerEvent(p,'shown');
      for (const i of engine.images) if (i.ref && i.visible) {
        if (!uploadStarts.has(i)) uploadStarts.set(i,now);
        const slow=(stallTrim && i.img.key==='edge 0') ||
          (delayImages && !i.img.visibleWhen && now-uploadStarts.get(i)<1250);
        if (slow) observedStalls++;
        layerEvent(i,slow?'stalled':'shown');
      }
    }
  }
}
async function select() {
  await refresh();
  await tap['theme-select']();
}
function active() {
  assert.ok(engine.enabled() && engine.shown && renderer.layers.size && !engine.waiting.length);
  assert.ok(data._restoreLayout,'Session did not confirm Live');
  assert.ok(hasWindow(renderer),'The native warning area must stay open');
  assert.deepEqual(uncovered,[]);
  assert.equal(renderer.cutouts.size,1);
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
async function sportTests() {
  liveTicks(2); off();
  const tabs = req('./page').MODERN_TABS;
  const sport = tabs.indexOf('Sport');
  assert.ok(sport>0);
  const original = {...data};
  settings.set('units','metric');
  assert.deepEqual([data.temperature,data.pressure,data.power],['celsius','bar','kw']);
  settings.set('units','canada');
  assert.deepEqual([data.temperature,data.pressure,data.power],['celsius','psi','hp']);
  const prefs = {
    temperature:'fahrenheit', pressure:'psi', power:'hp', clock:'12h',
    readout1:'power', readout2:'oil', readout3:'boost', showBoost:'on', tempWhenNeeded:'off',
    timeZone:'toronto', fuelTank:65, badge:'g22',
  };
  for (const [key,val] of Object.entries(prefs)) {
    assert.ok(settings.item(key),key);
    settings.set(key,val);
  }
  store.set('engine.power',100,now);
  store.set('engine.oil.temp',100,now);
  store.set('engine.boost',1,now);
  liveTicks(1);
  labels.length=0;
  sampleSport();
  tabChanged(sport); await refresh();
  for (const label of ['G-METER','G22','134 hp','212°F','14.5 psi','PERSONAL ALERTS']) {
    assert.ok(labels.includes(label),'Sport tab missing '+label+' / '+labels.join(' '));
  }
  assert.ok(labels.some(s=>/\d+:\d\d (AM|PM)/.test(s)));
  assert.equal(data.units,'custom');
  store.set('engine.coolant.temp',80,now);
  store.set('fuel.volume',35,now);
  store.set('vehicle.range',400,now);
  labels.length=0;
  tabChanged(tabs.indexOf('Data')); await refresh();
  for (const label of ['km/h','212°F','176°F','35 L','400 km']) {
    assert.ok(labels.includes(label),'Data tab missing '+label+' / '+labels.join(' '));
  }
  tabChanged(0); await refresh();
  for (const key of Object.keys(prefs)) settings.set(key,original[key]);
  liveTicks(2); off();
  console.log('Sport tab, badge, seven readout settings, alternate units and 12-hour clock passed.');
}
async function geometryTests() {
  let slowest = 0;
  const view = req('./viewport');
  const original = {...data};
  let count=0;
  for (const driverCamera of ['on','off']) for (const keepStrip of ['on','off']) {
    liveTicks(2); off();
    const v=view.create(driverCamera==='on',keepStrip==='on');
    const expected=view.margins(v);
    // Compare the complete rectangle union against the previous mask.
    const cover=new Uint8Array(1920*720);
    for (const r of expected) {
      assert(r.x>=0 && r.y>=v.top && r.x+r.w<=1920 && r.y+r.h<=v.top+v.h);
      for(let y=r.y;y<r.y+r.h;y++) for(let x=r.x;x<r.x+r.w;x++) cover[y*1920+x]++;
    }
    for(let y=0;y<720;y++) for(let x=0;x<1920;x++) {
      const opaque=y>=v.top && y<v.top+v.h &&
        !(x>=v.inner[0] && x<v.inner[1] && y<564) &&
        !(x>=740 && x<1320 && y>=570) && !(x>=1196 && x<1424 && y>=658);
      if (cover[y*1920+x]!==Number(opaque)) assert.fail('margin at '+x+','+y);
    }
    const prefs = {
      driverCamera, keepStrip,
      temperature: driverCamera==='on'?'fahrenheit':'celsius',
      power: keepStrip==='on'?'hp':'kw',
      pressure: driverCamera==='on'?'psi':'bar',
    };
    for (const [k,v] of Object.entries(prefs)) {
      assert.ok(settings.item(k),k);
      settings.set(k,v);
    }
    const seen=new Set();
    for (let i=0;i<16;i++) {
      liveTicks(2); cc(0,65535);
      delayImages=true;
      const before=observedStalls;
      await clicks.BTN_THEME();
      // The mock stalls each new image for 1.25 s. Count successive stages,
      // including trim and artwork. Keep the production deadline at 30 s.
      let ticks=0;
      do {
        liveTicks(1,0,KOMBI);
        ticks++;
      } while (ticks<80 && !(engine.shown && !engine.waiting.length && data._restoreLayout));
      active();
      slowest=Math.max(slowest,ticks*250);
      assert(observedStalls>before,engine.theme.name+' did not exercise delayed upload');
      delayImages=false;
      const name=engine.theme.name;
      assert(engine.pieces.some(p => p.text && p.requiredGauge));
      assert(engine.pieces.every(p => p.piece.shader !== 'text' || p.text));
      seen.add(name);
      const supportsMap = ['Atlas','RS Dynamic'].includes(name);
      assert.equal(renderer.layerHosts.has('map'),supportsMap,name+' map host');
      if (supportsMap) {
        const host=renderer.layerHosts.get('map');
        assert.equal(host.into,'panel');
        assert.equal(host.msg.y+host.msg.h<=windowRect.y,true);
        assert.deepEqual({...engine.view.project(JSON.parse(engine.mapHost))},
          Object.fromEntries(Object.entries(host.msg).filter(([k])=>k!=='op'&&k!=='into'&&k!=='shown')));
        renderer.emit('hosting','map',{state:'live'});
        assert.ok(engine.mapStatus().includes('drawn'));
        settings.set('map','off'); liveTicks(31,0,KOMBI); active();
        assert.equal(renderer.layerHosts.size,0);
        settings.set('map','on'); liveTicks(31,0,KOMBI); active();
        assert.ok(renderer.layerHosts.has('map'));
      }
      let margins=0, projected=0;
      const top=driverCamera==='on'?112:56;
      for (const layer of renderer.layers.values()) {
        const o=layer.opts;
        if (o.target!=='panel' || layer.kind==='asset' || layer.kind==='font') continue;
        if (o.z===0) {
          assert.equal(layer.kind,'image');
          assert.equal(o.iw,8); assert.equal(o.ih,8);
          assert(layer.image.every((b,j)=>b===(j%4===3?255:0)));
          assert.deepEqual({x:o.x,y:o.y,w:o.w,h:o.h},expected[margins++]);
          continue;
        }
        assert.ok(o.z>0 && o.w>0 && o.h>0,name+' '+[layer.kind,o.z,o.x,o.y,o.w,o.h].join(' '));
        assert.ok(o.y>=top,name+' inside driver camera area at '+o.y);
        assert.ok(o.y+o.h<=windowRect.y,name+' below warning boundary at '+(o.y+o.h));
        assert.ok(o.x>=0 && o.x+o.w<=1920,name+' outside panel');
        projected++;
      }
      assert.equal(margins,expected.length,name+' missing native margins');
      assert(margins+projected<=64,name+' exceeded layer budget');
      assert.ok(projected>0,name+' has no projected content');
      count++;
    }
    assert.equal(seen.size,16);
    await clicks.BTN_ORIGINAL(); liveTicks(2); off();
    for (const k of Object.keys(prefs)) settings.set(k,original[k]);
  }
  assert.equal(count,64);
  console.log('Worst simulated load with delayed images',slowest,'ms');
  console.log('64 layout and camera/strip combinations keep panel content above the native warning area.');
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
  const targets=renderer.targets;
  await deny(()=>{renderer.targets='panel:1280x480'});
  renderer.targets=targets;
  await deny(()=>{renderer.cuts=false});
  renderer.cuts=true;
  await deny(()=>{renderer.texts=false});
  renderer.texts=true;
  // No deferred activation when movement precedes a confirmed panel.
  liveTicks(2); await select(); assert.ok(engine.enabled());
  liveTicks(12,12); off(); await lockedInputs(); off();
  await sportTests();
  liveTicks(2); cc(275); await select(); liveTicks(48,0,KOMBI); active();
  assert.equal(engine.theme.name,'G22');
  const seen = new Set();
  for (let i=0;i<16;i++) {
    const current=engine.theme;
    const before=cutEvents.length;
    const layerIds=Array.from(renderer.layers.keys());
    cc(0,65534,275); engine.tick(); active();
    cc(0,65535); engine.tick(); active();
    fields[KOMBI].statusMenuCCMessage(null); engine.tick(); active();
    fields[KOMBI].statusMenuCCMessage({numberCheckControlMessage1:0});
    liveTicks(12,0,KOMBI); active();
    links[KOMBI].available=false;
    if (watchOpts[KOMBI] && watchOpts[KOMBI].onUnavailable) watchOpts[KOMBI].onUnavailable();
    liveTicks(12,0,KOMBI); active();
    links[KOMBI].available=true;
    cc(); engine.tick(); active();
    assert.equal(cutEvents.length,before,'Warning changes must not close or reopen the window');
    assert.deepEqual(Array.from(renderer.layers.keys()),layerIds,'No layout restart for a warning');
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
    cc(275);
    await clicks.BTN_THEME(); liveTicks(48,0,KOMBI); active();
    assert.notEqual(engine.theme.name,current.name);
  }
  assert.equal(seen.size,16);
  assert.equal(engine.theme.name,'G22');
  assert.ok(!labels.some(s=>s.includes('undefined layers')));
  await clicks.BTN_ORIGINAL(); liveTicks(2); off();
  liveTicks(12,25); off(); liveTicks(12); off();
  assert.deepEqual(warnings.filter(s=>!s.includes('disconnected')),[]);
  console.log('One tap, 16 layouts, permanent native window through active and missing alerts, BMW original, parked-only changes and 120 seconds hidden in Drive passed.');
}
async function modeTests() {
  const original={...data};
  const prefs={byMode:'on',modeThemeSport:'g22-mlite',modeThemeComfort:'g22-carbon',modeThemeEcoPro:'factory'};
  liveTicks(88); off();
  for (const [key,value] of Object.entries(prefs)) settings.set(key,value);
  await startLive();
  assert.equal(engine.theme.id,'g22-mlite');
  assert.equal(data._restoreLayout,original.clusterTheme);
  // A stable mode change while moving may only take effect once parked.
  const current=engine.theme;
  cc(275); liveTicks(104,25,KOMBI,'COMFORT'); active();
  assert.equal(engine.theme,current);
  liveTicks(52,0,null,'COMFORT'); active();
  assert.equal(engine.theme.id,'g22-carbon');
  liveTicks(116,0,null,'ECO_PRO'); off();
  await select(); liveTicks(8,0,null,'ECO_PRO'); off();
  await clicks.BTN_ORIGINAL(); off();
  for (const k of Object.keys(prefs)) settings.set(k,original[k]);
  liveTicks(100); off();
  console.log('Drive-mode assignments, deferred swap until Park and BMW original in Eco Pro passed.');
}
async function faultTests() {
  const cancel = async event => {
    await startLive(); liveTicks(4,25); active();
    event(); engine.tick(); off();
    live=true; hold=null; panic(false); settings.set('demo','off');
    links[GEAR].available=true; renderer.cuts=true; renderer.ready=true; renderer.emit('ready');
    liveTicks(12,25); off(); liveTicks(8); off();
  };
  for (const id of [SPEED,CDS]) {
    await cancel(()=>liveTicks(9,25,id));
    await cancel(()=>watchOpts[id].onUnavailable());
  }
  await cancel(()=>watchOpts[GEAR].onUnavailable());
  await cancel(()=>{links[GEAR].available=false});
  await cancel(()=>speed(65535));
  await cancel(()=>speed(undefined));
  await cancel(()=>rpm(65535));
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
  await cancel(()=>renderer.emit('refused','cutout',1,'simulated'));
  await cancel(()=>renderer.emit('layer',1,'stalled','simulated'));

  for (const state of ['waiting','hidden','suspended','unknown']) {
    await cancel(()=>{
      const p=engine.pieces.find(p=>p.requiredGauge);
      layerEvent(p,state); off();
    });
  }
  await cancel(()=>renderer._event({ev:'target',target:'panel',state:'shown',rendering:'checking'}));
  await cancel(()=>renderer.emit('target','panel','idle'));
  await cancel(()=>{renderer.cuts=false});
  renderer.cuts=true;
  await cancel(()=>{renderer.texts=false});
  renderer.texts=true;
  console.log('Stale or invalid motion inputs, inconsistent gear changes, required provider loss, demo, clock, panic and renderer failures release the panel. Recovery stays off.');
}
async function nativeFailures() {
  // A local allocation or message rejection must leave no effect fallback.
  for (const key of ['font','text','setText','textStyle','pixels']) {
    const original=renderer[key];
    let refused=0;
    renderer[key]=function(...args) {
      if (key==='pixels' && args[2].length!==16384) return original.apply(this,args);
      refused++;
      return false;
    };
    await select(); liveTicks(48); off();
    renderer[key]=original;
    assert.equal(refused,1,key+' did not stop at first refusal');
    assert.equal(data._restoreLayout,'');
    assert.deepEqual(engine.fontRefs,{});
    liveTicks(10); off();
  }
  for (const op of ['setText','textStyle','pixels']) {
    await startLive();
    const saved=renderer[op];
    let rejected=0;
    renderer[op]=()=>{rejected++;return false};
    if(op==='setText') liveTicks(2,10);
    if(op==='textStyle') settings.set('palette',data.palette);
    if(op==='pixels') {
      store.set('engine.rpm',6500,now);
      engine.tick();engine.tick();
    }
    renderer[op]=saved;
    off();assert.equal(rejected,1,op+' must abort the first rejected update');
    assert.equal(data._restoreLayout,'');
    liveTicks(16); off();
  }
  for (const op of ['text','font']) {
    await startLive();
    const ref=op==='font'?Object.values(engine.fontRefs)[0]:engine.pieces.find(p=>p.text).ref;
    renderer.emit('refused',op,ref,'simulated');
    off();liveTicks(32);off();
    assert.equal(data._restoreLayout,'');
  }
  await startLive();
  settings.set('shiftStyle','off');
  liveTicks(48);active();
  assert(!engine.pieces.some(p=>p.piece.shader==='shiftlights'));
  settings.set('shiftStyle','fixed');
  liveTicks(48);active();
  const strip=engine.pieces.find(p=>p.piece.stripRed);
  assert(strip && strip.ref);
  layerEvent(strip,'stalled'); off(); liveTicks(16); off();
  assert.equal(data._restoreLayout,'');
  console.log('Native text and strip refusal, parked changes and live strip loss passed.');
}
async function rendererTests() {
  liveTicks(8); off();
  renderer._event({ev:'status',text:'dcsm: Dcsm2 not available yet; subscription: no answer yet'});
  await select(); liveTicks(16); off();
  renderer._event({ev:'status',text:'dcsm: Dcsm2 available for 9 s; subscription: ok'});
  liveTicks(4);
  subscription='checking';
  await select();
  for(let i=0;i<40 && !engine.shown;i++) liveTicks(1);
  assert(engine.shown && engine.waiting.length);
  const left=engine.waiting.length;
  liveTicks(4);
  assert.equal(engine.waiting.length,left);
  assert.equal(data._restoreLayout,'');
  renderer._event({ev:'target',target:'panel',state:'waiting',holder:'stock',
    rendering:'none',reason:'slot withdrawn',retry_in_ms:750});
  off();
  subscription='verified';
  liveTicks(12); off();
  assert.equal(data._restoreLayout,'');
  await select(); liveTicks(48); active();
  const old=engine.images.find(i=>i.img.sprite);
  const ref=old.asset;
  let writes=0;
  const push=renderer.pixels;
  renderer.pixels=(...a)=>{writes++;return push.apply(renderer,a)};
  renderer._event({ev:'error',op:'asset',ref,reason:'etc2rgba refused'});
  off(); assert.equal(writes,0); renderer.pixels=push;
  renderer._event({ev:'target',target:'panel',state:'idle',rendering:'none'});
  subscription='checking';
  await select(); liveTicks(13);
  assert(engine.shown && engine.waiting.length);
  assert.equal(data._restoreLayout,'');
  subscription='verified'; liveTicks(48); active();
  assert(data._restoreLayout);
  await clicks.BTN_ORIGINAL(); off();
  for (const mode of ['unobservable',undefined]) {
    renderer._event({ev:'target',target:'panel',state:'idle',rendering:'none'});
    subscription=mode;
    await select(); liveTicks(48); active();
    await clicks.BTN_ORIGINAL(); off();
  }
  subscription='verified';
  renderer._event({ev:'target',target:'panel',state:'idle',rendering:'none'});
  await select(); liveTicks(48); active();
  await clicks.BTN_ORIGINAL(); off();
  // A delayed trim upload is part of the load. Keep all pending work
  // stopped, enforce the original five-second limit and never auto-resume.
  stallTrim=true;
  await select();
  const stalledEdge=()=>engine.images.find(i=>i.ref && i.img.key==='edge 0');
  for (let n=0;n<60 && !stalledEdge();n++) liveTicks(1);
  assert(stalledEdge() && engine.waiting.length);
  const countBefore=engine.waiting.length;
  liveTicks(19);
  assert.equal(engine.waiting.length,countBefore);
  assert.equal(data._restoreLayout,'');
  assert.ok(hasWindow(renderer));
  liveTicks(1); off();
  stallTrim=false;
  liveTicks(32); off();
  console.log('Panel checking, withdrawal, verification, service availability, refused texture and trim timeout passed.');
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
  for (const n of Array.from({length:7},(_,i)=>i+1)) assert.ok(settings.item('readout'+n));
  assert.equal(req('../package.json').mguAppStartType,'autostart');
  assert.ok(!clicks.BTN_SHOW && !clicks.BTN_MODE_TEST && !tap['theme-try']);
  assert.ok(settings.item('units').options.every(([,name])=>name.includes('km/h') && name.includes('L')));
  data.units='mph-fahrenheit'; data.show='on'; // legacy profile
  data._panel184=1;
  delete data._panel185;
  data.startWithCar='on'; data._restoreLayout=data.clusterTheme;
  await reboot(); liveTicks(48); off();
  assert.equal(data.startWithCar,'off'); assert.equal(data._restoreLayout,'');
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
  await reboot(); links[KOMBI].available=false;
  liveTicks(48,0,KOMBI); active(); assert.equal(engine.theme.id,key);
  links[KOMBI].available=true;
  await reboot(); cc(275); liveTicks(48,0,KOMBI); active(); assert.equal(engine.theme.id,key);
  await reboot(true); liveTicks(48); active(); assert.equal(engine.theme.id,key);
  await clicks.BTN_ORIGINAL(); off(); assert.equal(data._restoreLayout,'');
  await reboot(); assert.equal(engine,null);
  await reboot(true); liveTicks(12); off();
  await select(); liveTicks(48); active();
  renderer.emit('disconnected'); off(); assert.equal(data._restoreLayout,'');
  await reboot(); assert.equal(engine,null);
  await reboot(true); liveTicks(12); off();
  await select(); liveTicks(48); active();
  settings.set('startWithCar','on');
  renderer.emit('target','hud','unavailable');
  active();
  // A panel-only loss while the HUD has no new event, one second after mapping.
  await clicks.BTN_ORIGINAL(); off();
  renderer._event({ev:'target',target:'panel',state:'idle',rendering:'none'});
  await select();
  for (let i=0;i<32 && !engine.shown;i++) liveTicks(1);
  assert(engine.shown);
  const mappedAt=now;
  liveTicks(4);
  assert.equal(now-mappedAt,1000);
  assert(engine.shown);
  for(const l of renderer.layers.values()) assert.notEqual(l.opts.target,'hud');
  renderer._event({ev:'target',target:'panel',state:'unavailable',reason:'test panel loss'});
  off();
  const trip = data._displayGuard;
  assert(trip && JSON.parse(trip).theme);
  assert.equal(JSON.parse(trip).detail,'test panel loss');
  assert.equal(data.startWithCar,'off');
  assert.equal(data._restoreLayout,'');
  await clicks.BTN_ORIGINAL(); await clicks.BTN_THEME(); liveTicks(48); off();
  assert.equal(data._displayGuard,trip);
  await reboot(true); liveTicks(48); await select(); liveTicks(48); off();
  assert.equal(data._displayGuard,trip);
  settings.set('startWithCar','on'); assert.equal(data.startWithCar,'off');
  renderer._event({ev:'quarantine',reason:'second incident'});
  assert.equal(data._displayGuard,trip);
  // Independent simulated installation, quarantined before its first layer.
  ctx.dataDir = bg.dataDir = path.join(dataDir,'quarantine');
  fs.mkdirSync(ctx.dataDir,{recursive:true});
  Object.assign(data,{_displayGuard:'',startWithCar:'on',_restoreLayout:key});
  await reboot();
  renderer._event({ev:'quarantine',reason:'boot quarantine'});
  const blocked=data._displayGuard;
  assert.equal(JSON.parse(blocked).detail,'boot quarantine');
  assert.equal(data.startWithCar,'off'); assert.equal(data._restoreLayout,'');
  liveTicks(48); off();
  await reboot(true); liveTicks(48); await select(); liveTicks(48); off();
  assert.equal(data._displayGuard,blocked);
  // Retain an existing pre-1.8.4 guard record even without renderer detail.
  ctx.dataDir = bg.dataDir = path.join(dataDir,'legacy');
  fs.mkdirSync(ctx.dataDir,{recursive:true});
  const legacy=JSON.stringify({theme:'Stealth',ms:950,at:now-1000});
  Object.assign(data,{_panel184:1,_panel185:0,_displayGuard:legacy,startWithCar:'on',_restoreLayout:key});
  await reboot(true); liveTicks(48); await select(); liveTicks(12); off();
  assert.equal(data._displayGuard,legacy);
  assert.equal(data.startWithCar,'off'); assert.equal(data._restoreLayout,'');
  const history = () => JSON.parse(fs.readFileSync(path.join(ctx.dataDir,'display-fault.json'),'utf8'));
  const originalCase = history().caseId;
  // Simulate a preferences rollback which predates the fault.
  Object.assign(data,{_displayGuard:'',startWithCar:'on',_restoreLayout:key});
  await reboot(true); liveTicks(12); off();
  assert.equal(history().caseId,originalCase);
  assert.equal(data._displayGuard,legacy);
  assert.equal(data.startWithCar,'off');
  assert.equal(data._restoreLayout,'');
  const rendererTab = req('./page').MODERN_TABS.indexOf('Renderer');
  // Use the fields and formatting from 0.11.3 and 0.11.4 server.cpp,
  // slots.cpp and dcsm2_port.cpp. The status text and event are different.
  const normalIdle = {ev:'target',target:'panel',state:'idle',rendering:'none',
    holder:'none',reason:'',guide_disabled:0,disabled:0,retry_in_ms:-1};
  const normalService = 'dcsm: Dcsm2 available for 12 s; subscription: '+
    'event 0x8007 accepted, event 0x8008 accepted, event 0x8009 accepted\n'+
    'dcsm: since start: 2 fetch, 2 map, 3 slot, 0 undecoded events, 1 replies; last slot table 1 s ago\n';
  const panelLine = 'target panel: slot 0x203 scene 0x10004f8 1920x720: ';
  const idleText = panelLine+'idle; scene published\n'+normalService;
  function idle(fields={},text=idleText) {
    renderer._event({...normalIdle,...fields});
    renderer._event({ev:'status',text});
  }
  const reportShown = () => renderer._event({ev:'status',text:panelLine+
    'shown (us); rendered: renderer mock subscribed for 2 s\n'+normalService+
    'layer 1 text of g22clusters on panel, content z 1: shown\n'});
  const reviewTab = async () => {
    labels.length=0;
    for(let i=0;i<3;i++) delete tap['recovery-'+i];
    tabChanged(rendererTab); await refresh();
  };
  assert.equal(spec.config.reviewedRecovery,undefined);
  idle(); await reviewTab();
  assert(labels.some(l=>l.includes('Matching hardware review required')));
  assert(labels.some(l=>l.includes(originalCase)));
  assert(!tap['recovery-0']); off();
  // These fixtures exist only in this mock UI. No approval in the shipped spec.
  const review = () => {
    spec.config.reviewedRecovery={caseId:history().caseId,version:spec.version,
      backend:'id7',panel:'1920x720',layout:key,reviewedAt:now,expiresAt:now+120000,
      renderer:'mock',mguFirmware:'mock',panelFirmware:'mock',report:'offline-test',
      equipmentMatch:true,stableDisplay:true,warningsVisible:true,
      gaugesAccurate:true,releaseVerified:true};
  };
  const press = async i => {
    assert.equal(typeof tap['recovery-'+i],'function','missing confirmation '+i+' / '+labels.slice(-14));
    await tap['recovery-'+i]();
  };
  const startCheck = async () => {
    idle(); liveTicks(2); await reviewTab();
    await press(0); off(); await press(1); off();
    assert.equal(history().used,false);
    await press(2);
    assert.equal(history().used,true);
    for(let i=0;i<48;i++) {
      if(i%12===0 && engine.shown) reportShown();
      liveTicks(1);
    }
    assert(engine.shown && engine.enabled() && renderer.layers.size && hasWindow(renderer));
    assert.equal(data._restoreLayout,''); assert.equal(data.startWithCar,'off');
  };
  review();
  for(const fields of [{retry_in_ms:0},{retry_in_ms:350},{retry_in_ms:undefined},
    {retry_in_ms:null},{retry_in_ms:-2},{holder:'foreign'},{holder:undefined},{reason:'refused'},
    {guide_disabled:1},{disabled:1},{disabled:undefined},{rendering:undefined}]) {
    idle(fields); liveTicks(2); await reviewTab();
    assert(!tap['recovery-0']); off();
  }
  for(const text of [panelLine+'idle',idleText.replace(normalService,''),
    idleText.replace('available for','not available for'),
    idleText.replace('event 0x8007 accepted','event 0x8007 refused (code 0x01)'),
    idleText.replace('last slot table 1 s ago','no slot table since Dcsm2 came up'),
    idleText.replace('1920x720','1280x480'),idleText+panelLine+'idle\n',idleText+normalService,
    idleText+'layer 88 image of another_app on panel, content z 1: shown\n',
    idleText+'scene 42 of other on panel: example and 0 resource files\n']) {
    idle({},text); liveTicks(2); await reviewTab();
    assert(!tap['recovery-0']); off();
  }
  idle(); liveTicks(2); await reviewTab();
  assert.equal(history().used,false);
  const firstPress=tap['recovery-0'];
  await press(0); await firstPress(); off();
  assert(!tap['recovery-2']);
  await press(1); const stale=tap['recovery-2'];
  focused=false; focus('MAIN',false); focused=true; focus('MAIN',true);
  await stale(); off(); assert.equal(history().used,false);
  await press(0); await press(1);
  selector('_1'); liveTicks(1); await press(2);
  off(); assert.equal(history().used,false);
  await press(0); await press(1);
  renderer.emit('disconnected'); renderer.connect(); idle();
  await press(2); off(); assert.equal(history().used,false);
  await press(0); await press(1);
  watchOpts[CDS].onUnavailable(); liveTicks(1);
  await press(2); off(); assert.equal(history().used,false);
  await startCheck();
  stage('D','G1'); off();
  assert.equal(history().used,true);
  await reboot(true); liveTicks(12); idle(); await reviewTab();
  assert(!tap['recovery-0']); assert(labels.some(l=>l.includes('already used')));
  off();
  // An independently reviewed mock installation loses the panel after loading.
  ctx.dataDir = bg.dataDir = path.join(dataDir,'test-late-loss');
  fs.mkdirSync(ctx.dataDir,{recursive:true});
  await reboot(true); liveTicks(12);
  review(); const before = history().caseId;
  await startCheck();
  renderer._event({ev:'target',target:'panel',state:'unavailable',reason:'panel lost again'});
  off(); assert.notEqual(history().caseId,before);
  assert.equal(history().latest.detail,'panel lost again');
  assert.deepEqual(history().first,JSON.parse(legacy));
  await reboot(true); liveTicks(12); idle(); await reviewTab();
  assert(!tap['recovery-0']); off();
  // Separate mock cases for user cancellation, verified subscription and time limit.
  for (const fault of ['original','unverified','timeout','noStatus','panic','hidden','service','conflict']) {
    ctx.dataDir = bg.dataDir = path.join(dataDir,'mock-'+fault);
    fs.mkdirSync(ctx.dataDir,{recursive:true});
    await reboot(true); liveTicks(12); review(); await startCheck();
    if (fault==='conflict') renderer._event({ev:'status',text:panelLine+
      'shown (us); rendered\n'+normalService+'layer 2 image of other on panel, content z 2: shown\n'});
    if (fault==='service') renderer._event({ev:'status',text:idleText.replace('available for','not available for')});
    if (fault==='original') await clicks.BTN_ORIGINAL();
    if (fault==='unverified')
      renderer._event({ev:'target',target:'panel',state:'shown',rendering:'unobservable'});
    if (fault==='timeout') {
      for(let n=0;n<16;n++) {reportShown();liveTicks(12);}
    }
    if (fault==='noStatus') liveTicks(31);
    if (fault==='panic') panic(true);
    if (fault==='hidden') hide('MAIN',false);
    off();
    if (fault==='service') assert.notEqual(history().caseId,spec.config.reviewedRecovery.caseId);
    else assert(history().used);
    assert.equal(data.startWithCar,'off'); assert.equal(data._restoreLayout,'');
  }
  for (const fault of ['pendingService','pendingPanel','earlyUnverified','checking','staleIdle']) {
    ctx.dataDir = bg.dataDir = path.join(dataDir,'mock-'+fault);
    fs.mkdirSync(ctx.dataDir,{recursive:true});
    await reboot(true); liveTicks(12); review(); idle(); await reviewTab();
    const original=history().caseId;
    await press(0); await press(1); off();
    const finish=tap['recovery-2'];
    if (fault==='pendingService' || fault==='pendingPanel') {
      if(fault==='pendingService')
        renderer._event({ev:'status',text:idleText.replace('available for','not available for')});
      else renderer._event({...normalIdle,state:'unavailable',reason:'display service not available'});
      idle(); await finish(); off();
      assert.notEqual(history().caseId,original);
      assert.deepEqual(history().first,JSON.parse(legacy));
      liveTicks(2); await reviewTab(); assert(!tap['recovery-0']);
      continue;
    }
    subscription=fault==='earlyUnverified'?'unobservable':'checking';
    await finish();
    if(fault==='earlyUnverified') {
      liveTicks(20); off();
    } else {
      for(let i=0;i<24 && !engine.shown;i++) liveTicks(1);
      assert(engine.shown && engine.waiting.length);
      const before=engine.waiting.length;
      if(fault==='staleIdle') {
        // A previously shown target returning to idle must release immediately.
        renderer._event(normalIdle);
      } else {
        liveTicks(6); assert.equal(engine.waiting.length,before);
        await clicks.BTN_ORIGINAL();
      }
      off();
    }
    assert(history().used);
    subscription='verified';
  }
  console.log('Realistic status, retries, competing content, pending loss and early verification passed.');
  // Synthetic service withdrawal timings, measured from the last staged change.
  // No additional stage is permitted while the renderer is checking.
  for (const delay of [1799,2032]) {
    ctx.dataDir=bg.dataDir=path.join(dataDir,'mock-loss-'+delay);
    fs.mkdirSync(ctx.dataDir,{recursive:true});
    await reboot(true); liveTicks(12); review(); idle(); await reviewTab();
    const prev=history().caseId;
    subscription='checking';
    await press(0); await press(1); await press(2);
    for(let i=0;i<24 && !engine.shown;i++) liveTicks(1);
    assert(engine.shown && engine.waiting.length);
    const changed=engine.changedAt;
    liveTicks(Math.floor(delay/250));
    assert.equal(engine.changedAt,changed);
    now=changed+delay;
    renderer._event({...normalIdle,state:'unavailable',reason:'display service not available'});
    off();
    assert.equal(history().latest.ms,delay);
    assert.notEqual(history().caseId,prev);
    assert.deepEqual(history().first,JSON.parse(legacy));
    subscription='verified';
    idle(); liveTicks(24); off();
    await reboot(true); liveTicks(12); idle(); await reviewTab();
    assert(!tap['recovery-0']); off();
  }
  console.log('Synthetic losses at 1799 ms and 2032 ms stayed off after reconnect and reboot.');
  delete spec.config.reviewedRecovery;
  console.log('Mock review, repeated and stale taps, focus, Park, disconnect, one use, rollback and recurrent loss passed.');
  console.log('Panel-only loss and early quarantine remain blocked across selection and restart.');
  console.log('Fresh and upgraded profiles, both startup options, headless and normal launch, movement before activation, timeout, original and fault recovery passed.');
}
async function test() {
  Date.now = () => now;
  vm.runInNewContext(fs.readFileSync(filename,'utf8'), {...env,
    require:id=>substitutes[id]||req(id), setInterval(f,ms){
      if (ms===250) pause=f;
      if (ms===100 && !sampleSport) sampleSport=f;
    }
  }, {filename});
  await start(ctx);
  await Promise.resolve();
  await pickerTests();
  await geometryTests();
  await modeTests();
  await faultTests();
  await rendererTests();
  await nativeFailures();
  await startupTests();
  assert.deepEqual(uncovered,[]);
  assert.ok(cutEvents.some(e=>e.rect && e.active===0));
  for (const e of cutEvents) {
    assert.equal(e.panel,'panel');
    assert.equal(e.id,1);
    if (e.rect) assert.deepEqual({...e.rect},windowRect);
  }
}
test().catch(e=>{console.error(e.stack);process.exitCode=1}).finally(()=>{
  Date.now=nativeNow;
  fs.rmSync(dataDir,{recursive:true,force:true});
});
