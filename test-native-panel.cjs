// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Bench only. Use the packaged client without a renderer socket.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const req = k => require('./apps/g22clusters/'+k);
const panel = req('panel_native');
const {ClusterEngine,STAGE_MS} = req('engine');
const {ClusterRender} = req('cluster_render_client');
const {SignalStore} = req('signals');
const {LiveSession} = req('live_session');
const prefs = Object.fromEntries(req('app.json').settings.map(s=>[s.key,s.default]));
const settings = {get:k=>prefs[k]};
const read = k => fs.readFileSync(path.join(__dirname,'apps/g22clusters/'+k+'.wad'));
let checks=0, peak=0, pairs=0;
// Feed split wire frames to the actual client. All outbound writes stay in memory.
function event(client, ev) {
  const json=Buffer.from(JSON.stringify(ev));
  const header=Buffer.alloc(5);
  header.writeUInt32LE(json.length+1,0); header[4]=0x4a;
  client._data(header.slice(0,3)); client._data(header.slice(3)); client._data(json);
}
const baseTarget={ev:'target',target:'panel',holder:'none',reason:'',
  disabled:0,guide_disabled:0,retry_in_ms:-1};
let control=0, frames=0, scenes=0;
let peakStep=0, savedBands=0, partialBytes=0, partialFull=0;
const expectedSkips={Heritage:3,Monza:5,Weissach:8,Alpina:4};

for (const entry of req('themes_index').themes) {
  const pkg = req('panels').read(entry);
  const original = JSON.stringify(pkg.theme.pieces);
  const fonts = {};
  for (const fam of pkg.theme.fonts)
    fonts[fam]={metrics:req('font_'+fam),pixels:read('font_'+fam)};
  for (const choice of pkg.theme.options.find(o=>o.id==='shift-lights').values) {
    const picked=req('options').applyOptions(pkg.theme,{'shift-lights':choice.id},[]);
    for(const style of ['off','theme','fixed','progressive','countin']) {
      prefs.shiftStyle=style;
      const lamps=panel.plan(picked.pieces,settings).filter(p=>p.shader==='shiftlights');
      assert.equal(lamps.length,choice.id==='off'||style==='off'?0:1);
      if(lamps.length) assert(lamps[0].stripRed);
      pairs++;
    }
  }
  for (const style of ['fixed','off']) {
    prefs.shiftStyle=style;
    let now=10000, uploads=0, firstChange=0;
    const progress=new LiveSession(reason=>assert.fail(reason));
    const client=new ClusterRender('g22clusters');
    client.connected=true;
    const sent=[];
    client.sock={write(buf){
      assert.equal(buf.readUInt32LE(0),buf.length-4);
      if(buf[4]===0x4a) {
        const m=JSON.parse(buf.subarray(5).toString('utf8'));
        sent.push(m.op);
        if(m.op==='scene') scenes++;
        assert.notEqual(m.target,'hud');
        control++;
      } else {
        assert.equal(buf[4],0x46);
        frames++;
      }
      return true;
    }};
    event(client,{ev:'hello',backend:'id7',proto:1,targets:'map:1088x480,panel:1920x720,hud:800x480',
      host_layers:1,text:1,cutout:1});
    assert(client.ready && client.cuts && client.texts);
    client.cutout('panel',req('check_control').WINDOW,1);
    const put=client.pixels.bind(client);
    client.pixels=(ref,rects,bytes)=>{
      const l=client.layers.get(ref);
      if (l.kind==='image' && l.iw===panel.IW && l.ih===panel.IH) {
        uploads++;
        if (uploads===2) firstChange=bytes.length;
        if (rects) {
          assert(rects.length && rects.length<=2);
          assert(bytes.length+8*rects.length<l.image.length);
          partialBytes+=bytes.length;
          partialFull+=l.image.length;
        }
      }
      return put(ref,rects,bytes);
    };
    const store=new SignalStore();
    const set=(rpm,oil=90)=>{
      for (const [k,v] of Object.entries({'vehicle.speed':0,'transmission.gear':'P',
        'vehicle.range':341,'engine.oil.temp':oil,'engine.rpm':rpm,'drive.mode':'SPORT'}))
        store.set(k,v,now);
    };
    const theme=req('extras').apply(req('units').applyUnits(pkg.theme,
      req('units').unitGroups(settings)),settings,store,-300);
    const planned=panel.plan(theme.pieces,settings,theme.shaders);
    const missing=theme.pieces.filter(p=>p.shader==='arc-band'&&!planned.includes(p));
    assert.equal(missing.length,expectedSkips[entry.name]||0,entry.name);
    if(style==='fixed') savedBands+=missing.length;
    for(const p of missing) {
      const needle=planned.find(n=>n.shader==='needle'&&n.componentId===p.componentId);
      assert(needle && theme.pieces.includes(needle));
      const keep=(p,s=theme.shaders)=>assert(panel.plan([p,needle],settings,s).includes(p));
      keep(p,{'arc-band':'custom'});
      keep({...p,animations:[{}]});
      keep({...p,dynamics:[{kind:'norm',uniform:'u_geo'}]});
      for(const [key,pos] of [['u_geo',1],['u_geo',2],['u_red',3]]) {
        const next=p.statics[key].slice();
        next[pos]=1;
        keep({...p,statics:{...p.statics,[key]:next}});
      }
      assert(panel.plan([p],settings,theme.shaders).includes(p));
    }
    const engine=new ClusterEngine({client,theme,fonts,now:()=>now,stageMs:STAGE_MS,
      verifiedStages:()=>true,stageReady:e=>progress.stageReady(e),
      viewport:()=>req('viewport').create(false,true),signals:store,shiftSettings:settings,
      sweep:()=>false,loadImage:img=>pkg.images[img.file],log:{info(){},warn(m){throw Error(m)}}});
    for(let i=0;i<12 && !engine.shown;i++) {now+=20;set(800);engine.setShown(true)}
    assert(engine.shown);
    const drawn=()=>Array.from(client.layers.values()).filter(l=>['image','text','effect'].includes(l.kind)).length;
    assert.equal(drawn(),2,entry.name+' first batch');
    const face=engine.images.find(i=>i.ref);
    const speed=engine.pieces.find(p=>p.ref);
    assert(face && face.img.sprite && speed.requiredGauge && speed.text);
    assert(speed.piece.dynamics.some(d=>d.binding.signal==='vehicle.speed'));
    const left=engine.waiting.length;
    assert(left>0);
    for (const [state,rendering] of [['idle','none'],['acquiring','none'],['shown','checking'],
         ['shown','unobservable'],['shown',undefined]]) {
      event(client,{...baseTarget,state,rendering,holder:state==='shown'?'us':'none'});
      now+=4000; engine._stage(now);
      assert.equal(engine.waiting.length,left,'no new stages before a verified subscription');
    }
    event(client,{...baseTarget,state:'shown',holder:'us',rendering:'verified'});
    progress.start(entry.id,now);
    progress.panel('shown',false,true);
    now+=300; engine._stage(now);
    assert.equal(engine.waiting.length,left);
    progress.imageEvent(engine,speed.ref,'shown',true,now);
    assert(progress.imageEvent(engine,face.ref,'stalled',true,now));
    now+=300; engine._stage(now);
    assert.equal(engine.waiting.length,left,'wait for face even on verified panel');
    progress.imageEvent(engine,face.ref,'shown',true,now);
    const confirm=()=>{
      for(const p of [...engine.pieces,...engine.images])
        if(p.ref && p.visible) progress.imageEvent(engine,p.ref,'shown',true,now);
    };
    for(let i=0;i<48 && engine.waiting.length;i++) {
      const before=drawn();
      // Simulate a socket that stops accepting writes after the first trim image.
      const pending=engine.waiting[0];
      const interrupt=pending.createImage && pending.image.img.key==='edge 0';
      if(interrupt) {
        const fn=pending.createImage;
        pending.createImage=()=>{fn(); client.blocked=true};
      }
      now+=260;set(800);engine._stage(now);engine._update(false);
      if(interrupt) {
        assert.equal(drawn(),before+1);
        assert.equal(engine.waiting[0].image.img.key,'edge 1');
        client.blocked=false;
        client._pump();
      }
      peakStep=Math.max(peakStep,drawn()-before);
      assert(drawn()-before<=2,entry.name+' stage too large');
      if(!progress.stageReady(engine)) {
        const n=engine.waiting.length;
        now+=260;set(800);engine._stage(now);
        assert.equal(engine.waiting.length,n,'await required layers');
      }
      confirm();
    }
    assert(!progress.checkPanel(engine,true,now) && progress.ready);
    assert.equal(engine.waiting.length,0);
    const all=Array.from(client.layers.values());
    const texts=engine.pieces.filter(p=>p.text);
    const effects=all.filter(l=>l.kind==='effect');
    assert(!effects.some(l=>[theme.shaders.text,theme.shaders.shiftlights].includes(l.opts.fs)));
    assert(!all.some(l=>l.opts.target==='hud'));
    const layers=all.filter(l=>['image','text','effect'].includes(l.kind)).length;
    peak=Math.max(peak,layers);
    assert(layers<=64);
    if (entry.name==='Stealth' || entry.name==='Alpina') {
      assert.equal(texts.length,entry.name==='Stealth'?8:9);
      assert.equal(effects.length,entry.name==='Stealth'?3:7);
      const strings=texts.map(p=>client.layers.get(p.ref).text);
      for(const str of ['0','P','800','341','km','90','°C']) assert(strings.includes(str),str);
      console.log(entry.name,style,'effects',effects.length,'native runs',texts.length,'total',layers);
    }
    const strip=engine.pieces.find(p=>p.piece.stripRed);
    assert.equal(!!strip,style!=='off');
    assert.equal(uploads,strip?1:0);
    const tick=(rpm,oil,dt=125)=>{now+=dt;set(rpm,oil);engine._update(false)};
    if(strip) {
      const image=client.layers.get(strip.ref);
      assert.equal(image.kind,'image');
      assert.equal(image.image.length,16384);
      const idle=Buffer.from(image.image);
      tick(4200); tick(4500); assert.equal(uploads,1);
      tick(4501); assert.equal(strip.lastStep,1); assert(!idle.equals(image.image));
      assert(firstChange>0 && firstChange<idle.length);
      assert(image.image.equals(strip.frames[1]));
      tick(4590); assert.equal(uploads,2);
      tick(5999); assert.equal(strip.lastStep,8);
      tick(6000,90,10); assert.equal(strip.lastStep,9);
      const solid=Buffer.from(image.image);
      const middle=4*(8*panel.IW+120);
      assert.deepEqual([...solid.slice(middle,middle+4)],[255,20,38,255]);
      tick(6001); assert.equal(uploads,4);
      tick(4499,30,10); assert.equal(strip.lastStep,8);
      tick(4500,30,10); assert(solid.equals(image.image));
      store.invalidate('engine.rpm'); engine._update(false);
      assert.equal(strip.lastStep,0); assert(idle.equals(image.image));
      tick(4500); store.invalidate('engine.oil.temp');engine._update(false);
      assert.equal(strip.lastStep,9);
      tick(800); assert(idle.equals(image.image));
      for(const n of [1,2,3,4,5,6,7,8,9,8,7,6,5,4,3,2,1,0]) {
        tick(n===9?6000:n===0?800:4501+Math.floor((n-1)*187.5),90);
        assert.equal(strip.lastStep,n);
        assert(image.image.equals(strip.frames[n]),entry.name+' lamp pixels '+n);
      }
      assert.equal(panel.changes(idle,idle),null);
    } else {
      tick(6100);assert.equal(uploads,0);
    }
    for (const n of [0,9,10,99,100,3000,8999]) {
      now+=170; set(n);
      store.set('vehicle.speed',Math.min(330,n),now);
      store.set('vehicle.range',Math.min(2000,n),now);
      engine._update(false);
      for(const p of texts) {
        const o=client.layers.get(p.ref).opts;
        const b=p.box;
        assert(o.x>=b.x && o.x+o.w<=b.x+b.w && o.w>=1);
        assert(o.y>=b.y && o.y+o.h<=b.y+b.h && o.h>=1);
        if(p.piece.run==='unit'){
          const main=texts.find(l=>l.piece.key+':unit'===p.piece.key);
          const value=client.layers.get(main.ref);
          assert(o.size<=value.opts.size);
          assert.equal(o.y+o.h,value.opts.y+value.opts.h);
        }
      }
    }
    const session=new LiveSession(reason=>assert.fail(reason));
    session.start(entry.id,now);session.panel('shown',false,true);
    for (const i of engine.images) session.imageEvent(engine,i.ref,'shown',true,now);
    const needed=engine.pieces.filter(p=>p.requiredGauge);
    const last=strip || needed.find(p=>p.text);
    for(const p of needed) if(p!==last) session.imageEvent(engine,p.ref,'shown',true,now);
    assert(session.imageEvent(engine,last.ref,'stalled',true,now));
    assert(!session.checkPanel(engine,true,now) && !session.ready);
    assert(session.imageEvent(engine,last.ref,'stalled',true,now+4100));
    assert.equal(session.expiredUpload(now+5000),last.ref);
    session.reset();
    engine.setShown(false);
    assert.equal(client.layers.size,0);
    client.cutout('panel',null,1);
    assert.equal(sent[0],'cutout'); assert.equal(sent[sent.length-1],'cutout');
    assert(sent.includes('layer') && sent.includes('drop'));
    assert.equal(scenes,0);
    assert.equal(original,JSON.stringify(pkg.theme.pieces));
    checks++;
  }
}
assert.equal(savedBands,20);
assert(partialBytes>0 && partialBytes<partialFull);
console.log('Drawing layers per batch',peakStep,'empty bands omitted',savedBands,
  'partial lamp bytes',partialBytes,'equivalent full bytes',partialFull);
console.log('Captured control messages',control,'binary frames',frames,'scene operations',scenes);
console.log(checks+' native panel cycles, '+pairs+' lamp combinations, peak '+peak+' panel layers');
