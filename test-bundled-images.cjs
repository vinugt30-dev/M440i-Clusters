'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// Exercise the bundled client and texture uploads without connecting to the car.
const assert = require('assert');
const req = id => require('./apps/g22clusters/'+id);
const index = req('themes_index');
const {ClusterEngine,STAGE_MS} = req('engine');
const {ClusterRender} = req('cluster_render_client');
const {LiveSession} = req('live_session');
const fs = require('fs');
const path = require('path');
let count=0;
for (const entry of index.themes) {
  const pkg = req('panels').read(entry);
  const fonts = {};
  for (const fam of pkg.theme.fonts) {
    fonts[fam]={metrics:req('font_'+fam),pixels:fs.readFileSync(path.join(__dirname,'apps/g22clusters/font_'+fam+'.wad'))};
  }
  for (const colour of ['palette','red']) {
    const theme=req('options').applyOptions(pkg.theme,{colour},[]);
    const client=new ClusterRender('g22clusters');
    const session=new LiveSession(reason=>assert.fail(reason));
    const errors=[];
    let now=0;
    const engine=new ClusterEngine({client,theme,fonts,now:()=>now,stageMs:STAGE_MS,
      viewport:()=>req('viewport').create(false,true),signals:new (req('signals').SignalStore)(),
      sweep:()=>false,loadImage:img=>pkg.images[img.file],log:{info(){},warn(m){errors.push(m)}}});
    session.start(entry.id,now);
    // Model a socket where every large frame needs a drain callback.
    let frames=0;
    client.connected=client.ready=client.texts=true;
    client.sock={write(buf) {
      if (buf.length < 65536) return true;
      frames++;
      return false;
    }};
    const drain=()=>{client.blocked=false; client._pump()};
    const prepare = () => {
      for (let i=0;i<200 && !engine.shown && !engine.failed;i++) {
        now+=20;
        drain();
        engine.setShown(true);
        if (!engine.shown) {
          for (const layer of client.layers.values()) assert.equal(layer.kind,'asset');
        }
      }
    };
    engine.setShown(true);
    assert(!engine.shown && engine.preload);
    assert.equal(client.layers.size,1);
    assert(client.blocked && frames===1);
    engine.setShown(true);
    assert.equal(client.layers.size,1);
    engine.setShown(false);
    assert.equal(client.layers.size,0);
    drain();
    assert.equal(frames,1);
    const cap = colour==='red' ? 2000 : 5500;
    client._event({ev:'budget',cap_kb_per_s:cap,max_kb_per_s:5500});
    assert.equal(engine.uploadKB,cap);
    const writes=[];
    const pixels=client.pixels.bind(client);
    client.pixels=(ref,b,p)=>{
      if (client.layers.get(ref).kind==='asset') writes.push({now,bytes:p.length});
      return pixels(ref,b,p);
    };
    prepare();
    assert(writes.length>1);
    writes.slice(1).forEach((w,n)=>assert(w.now-writes[n].now>=writes[n].bytes*1000/(1024*cap)));
    assert(frames>1);
    while (client.blocked && frames<100) drain();
    assert(!client.blocked);
    assert(engine.shown,entry.name+' '+errors.join(' '));
    client._event({ev:'target',target:'panel',state:'shown',rendering:'checking'});
    session.panel('shown',false,true);
    const initial=engine.pieces.filter(p=>p.ref);
    assert(initial.length<=2 && initial.some(p=>p.piece.dynamics.some(d=>
      d.kind==='text' && d.binding.signal==='vehicle.speed')),entry.name+' speed delayed');
    const waiting=engine.waiting.length;
    assert(waiting>0);
    now+=1000;
    engine._stage(now);
    assert.equal(engine.waiting.length,waiting);
    assert.equal(engine.panelRendering,'checking');
    client._event({ev:'target',target:'panel',state:'shown',rendering:'verified'});
    let compact=0;
    for(const i of engine.images.filter(i=>i.img.sprite && i.ref)) {
      const original=pkg.images[i.img.file];
      const sent=client.layers.get(i.asset).image;
      if (i.img.sprite.frames===1) {
        assert.equal(i.img.sprite.rows,1);
        assert.equal(i.anim,0);
        assert(Buffer.concat([sent,sent]).equals(original));
        compact++;
      } else assert(sent.equals(original));
    }
    assert.equal(compact,1,entry.name+' face');
    const imgs=engine.images.filter(i=>i.ref && !i.img.visibleWhen);
    assert(imgs.length && imgs.every(i=>!i.img.sprite || i.img.opacity>0));
    for (const i of imgs) {
      assert(client.layers.get(i.asset || i.ref).have,entry.name+' pixels '+i.img.key);
      assert(session.imageEvent(engine,i.ref,'stalled',true,now),entry.name+' '+i.img.key);
    }
    assert(!session.checkPanel(engine,true,now) && !session.ready);
    now+=1500;
    for(const i of imgs) session.imageEvent(engine,i.ref,'shown',true,now);
    for(let step=0;step<60 && engine.waiting.length;step++) {
      now+=400;
      const before=engine.waiting.length;
      client.blocked=true;
      engine._stage(now);
      assert.equal(engine.waiting.length,before);
      drain();
      engine._stage(now);
      assert(before-engine.waiting.length<=2);
      while(client.blocked) drain();
    }
    for(const layer of client.layers.values()) {
      if (layer.kind!=='effect') continue;
      assert.notEqual(layer.opts.fs,theme.shaders.text,entry.name+' used custom text');
      assert.notEqual(layer.opts.fs,theme.shaders.shiftlights,entry.name+' used custom lamps');
    }
    const strip=engine.pieces.filter(p=>p.piece.stripRed);
    assert.equal(strip.length,1);
    assert(client.layers.get(strip[0].ref).have);
    assert.equal(client.layers.get(strip[0].ref).kind,'image');
    assert(engine.pieces.every(p=>p.piece.shader!=='text'||p.text));
    const gauges=engine.pieces.filter(p=>p.requiredGauge);
    for(const signal of ['vehicle.speed','engine.rpm','transmission.gear'])
      assert(gauges.some(p=>p.piece.dynamics.some(d=>d.binding && d.binding.signal===signal)),
        entry.name+' no required '+signal);
    assert(!session.checkPanel(engine,true,now) && !session.ready);
    for (const i of engine.images.filter(i=>i.ref && !i.img.visibleWhen && !imgs.includes(i))) {
      assert(client.layers.get(i.asset || i.ref).have, entry.name+' delayed pixels '+i.img.key);
      session.imageEvent(engine,i.ref,'shown',true,now);
    }
    for(const p of gauges) session.imageEvent(engine,p.ref,'shown',true,now);
    assert(!session.checkPanel(engine,true,now) && session.ready,entry.name+' did not finish');
    session.imageEvent(engine,gauges[0].ref,'waiting',true,now);
    assert.equal(session.checkPanel(engine,true,now),'Display interrupted.');
    assert(!session.imageEvent(engine,imgs[0].ref,'stalled',true,now));
    engine.setShown(false);
    assert.equal(client.layers.size,0,entry.name+' leaked layers');
    prepare();
    assert(engine.pieces.filter(p=>p.ref).length<=2);
    client.emit('target','panel','shown');
    while(client.blocked) drain();
    const original=engine.waiting[0].make;
    const pending=engine.waiting[0];
    pending.make=(piece,pal)=>{original(piece,pal); throw Error('injected stage error')};
    now+=500;
    assert.throws(()=>engine._stage(now),/injected stage error/);
    engine.setShown(false);
    assert.equal(client.layers.size,0,'partial stage leaked');

    // A failure partway through a delayed image batch must roll back that
    // allocation plus all earlier layers and any unconsumed preloaded assets.
    prepare();
    while(client.blocked) drain();
    client.emit('target','panel','shown');
    for(let n=0;n<60 && !engine.waiting[0].createImage;n++) {
      now+=300;
      engine._stage(now);
      while(client.blocked) drain();
    }
    const job=engine.waiting[0];
    assert(job.createImage && !job.image.ref);
    const create=job.createImage;
    job.createImage=()=>{create(); assert(job.image.ref); throw Error('image stage error')};
    now+=300;
    assert.throws(()=>engine._stage(now),/image stage error/);
    assert.equal(job.image.ref,0);
    engine.setShown(false);
    assert.equal(client.layers.size,0,'partial image leaked');
    assert.equal(engine.waiting.length,0);
    while(client.blocked) drain();
    client.blocked=true;
    engine.setShown(true);
    now+=5000;
    engine.setShown(true);
    assert(!engine.shown && engine.failed===theme && !engine.preload);
    assert.equal(engine.loadFault,'Texture queue timeout');
    assert.equal(client.layers.size,0);
    count++;
  }
}
assert.equal(count,32);
console.log(count+' offline theme/colour loads and releases passed');
