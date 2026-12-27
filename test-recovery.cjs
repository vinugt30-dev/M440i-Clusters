// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Temporary test directories and synthetic review records only. No live interface.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const {DisplayGuard,KEY} = require('./apps/g22clusters/display_guard');
const root = fs.mkdtempSync(path.join(os.tmpdir(),'mock-display-'));
let serial = 0;
const first = {theme:'Stealth',at:1000,ms:2032};
function setup(value=JSON.stringify(first), files={}) {
  const dir = path.join(root,String(++serial));
  fs.mkdirSync(dir);
  for (const k of Object.keys(files)) fs.writeFileSync(path.join(dir,k),files[k]);
  const prefs = {[KEY]:value};
  const settings = {get:k=>prefs[k],set:(k,v)=>{prefs[k]=v}};
  const boot = () => new DisplayGuard(settings,dir);
  const guard = boot();
  const r = {version:'mock',caseId:guard.entry && guard.entry.caseId,layout:'test',
    report:'fixture',renderer:'mock',mguFirmware:'mock',panelFirmware:'mock',
    backend:'id7',panel:'1920x720',reviewedAt:2000,expiresAt:100000,
    equipmentMatch:true,stableDisplay:true,warningsVisible:true,
    gaugesAccurate:true,releaseVerified:true};
  return {guard,boot,prefs,settings,spec:{version:'mock',config:{reviewedRecovery:r}},r};
}
function confirm(g,s) {
  assert.equal(g.advance(s,3000,true,null),false);
  const prior=g.pending;
  assert.equal(prior.phase,'review');
  assert.equal(g.advance(s,3100,true,prior),false);
  assert.equal(g.pending.phase,'confirmed');
  assert(!g.running && !g.entry.used);
}
function activate(g,s) {
  confirm(g,s);
  assert.equal(g.advance(s,3200,true,g.pending),true);
  assert(g.trip() && g.entry.used && g.running);
}
try {
  const clean=setup('');
  assert(!clean.guard.trip());
  assert(!clean.guard.lost(10001,false,'mock',10,'late'));
  assert(!clean.guard.lost(20,true,'mock',20,'hold'));
  assert(clean.guard.lost(2032,false,'mock',30,'lost'));
  assert.deepEqual(clean.boot().trip(),clean.guard.trip());
  for (const raw of ['null','{}','{','[]','0','{"theme":"test"}',
    '{"theme":"test","at":1,"ms":-4}']) assert(setup(raw).guard.problem);
  for (const f of ['settings.json','display-fault.json','display-fault.json.new']) {
    const {guard:g,spec:s}=setup('',{[f]:'{'});
    assert(g.trip() && g.problem && !g.review(s,3000));
  }
  // Exercise the actual kit writer through two simulated cold starts.
  const kit = fs.readFileSync('kit/runtime/mgu.js','utf8');
  const app = fs.readFileSync('apps/g22clusters/main.js','utf8');
  const migrate = new Function('settings','ctx','DisplayGuard',
    app.slice(app.indexOf('const guard = new DisplayGuard('),app.indexOf('const boot = Date.now();')) +
    '\nreturn guard;');
  for (const bad of ['{', '{"_displayGuard":"broken"}']) {
    const dir=path.join(root,String(++serial));
    fs.mkdirSync(dir);
    const filename=path.join(dir,'settings.json');
    const Settings = new Function('fs','path','DATA_DIR','log',
      kit.slice(kit.indexOf('class Settings {'),kit.indexOf('class Ui {'))+'\nreturn Settings;'
    )(fs,path,dir,{warn(){},error(){}});
    fs.writeFileSync(filename,bad);
    for (let n=0;n<2;n++) {
      const prefs = new Settings([{key:'units',default:'canada'}]);
      const guard = migrate(prefs,{dataDir:dir},DisplayGuard);
      assert(guard.trip() && guard.problem && prefs.memoryOnly);
      prefs.set('startWithCar','on');
      assert.equal(fs.readFileSync(filename,'utf8'),bad);
    }
    // Even a separate repair of preferences cannot remove the recorded uncertainty.
    fs.writeFileSync(filename,'{}');
    const prefs=new Settings([]);
    assert(migrate(prefs,{dataDir:dir},DisplayGuard).trip());
  }
  const mem=setup(''); mem.settings.memoryOnly=true;
  assert(mem.boot().trip());
  const {guard:g,spec:s,r}=setup();
  assert.deepEqual(g.trip(),first);
  for (const k of Object.keys(r)) {
    const copy={...r}; delete copy[k];
    assert.equal(g.review({version:s.version,config:{reviewedRecovery:copy}},4000),null,k);
  }
  for (const change of [{version:'old'},{caseId:'other'},{backend:'id8'},{panel:'800x480'},
    {stableDisplay:false},{equipmentMatch:false},{reviewedAt:1000},{expiresAt:86402001},
    {layout:'../other'},{report:''},{warningsVisible:false},{releaseVerified:false}])
    assert.equal(g.review({version:s.version,config:{reviewedRecovery:{...r,...change}}},4000),null);
  for (const now of [NaN,1999,100000]) assert(!g.review(s,now));
  for (const [now,ready] of [[3099,true],[33000,true],[3200,false]]) {
    confirm(g,s);
    const prior=g.pending;
    assert(!g.advance(s,now,ready,prior));
    assert(!g.pending && !g.running && !g.entry.used);
    assert(!g.advance(s,34000,true,prior));
  }
  const once=setup();
  const second=once.boot();
  confirm(second,once.spec);
  activate(once.guard,once.spec);
  assert(!second.advance(once.spec,3300,true,second.pending));
  assert(second.problem && !second.running && once.boot().entry.used);
  assert(!once.guard.activeFor('other',3300));
  assert(once.guard.activeFor('test',3300));
  assert(!once.guard.activeFor('test',3299));
  assert(!once.guard.activeFor('test',63200));
  once.guard.cancel();
  assert(!once.boot().review(once.spec,3400));
  const loss=setup();
  activate(loss.guard,loss.spec);
  assert(loss.guard.lost(16000,true,'another',20000,'service lost'));
  assert.deepEqual(loss.guard.trip(),first);
  assert(!loss.guard.running && !loss.boot().review(loss.spec,21000));
  const usedCase=loss.guard.entry.caseId;
  loss.guard.quarantined('another',22000,'blocked');
  assert.notEqual(loss.boot().entry.caseId,usedCase);
  assert.deepEqual(loss.boot().trip(),first);
  for (const op of ['openSync','writeFileSync','fsyncSync','renameSync']) {
    const x=setup(); confirm(x.guard,x.spec);
    const saved=fs[op];
    try {
      fs[op]=()=>{throw Error('mock storage failure')};
      assert(!x.guard.advance(x.spec,3200,true,x.guard.pending));
      assert(x.guard.problem && x.guard.trip() && !x.guard.running);
    } finally { fs[op]=saved; }
    assert(x.boot().trip());
  }
  console.log('Fault migration, storage failures, concurrent consumption, expiry, repeat loss and quarantine passed.');
} finally { fs.rmSync(root,{recursive:true,force:true}); }
