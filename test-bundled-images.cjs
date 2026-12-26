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
    client.connected=client.ready=true;
    client.sock={write(buf) {
      if (buf.length < 65536) return true;
      frames++;
      return false;
    }};
    const drain=()=>{client.blocked=false; client._pump()};
    const prepare = () => {
      for (let i=0;i<24 && !engine.shown && !engine.failed;i++) {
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
    prepare();
    assert(frames>1);
    while (client.blocked && frames<100) drain();
    assert(!client.blocked);
    assert(engine.shown,entry.name+' '+errors.join(' '));
    client.emit('target','panel','shown');
    session.panel('shown',false,true);
    const imgs=engine.images.filter(i=>i.ref && !i.img.visibleWhen);
    assert(imgs.length && imgs.every(i=>!i.img.sprite || i.img.opacity>0));
    for (const i of imgs) {
      assert(client.layers.get(i.asset || i.ref).have,entry.name+' pixels '+i.img.key);
      assert(session.imageEvent(engine,i.ref,'stalled',true,now),entry.name+' '+i.img.key);
    }
    assert(!session.checkPanel(engine,true,now) && !session.ready);
    now=1500;
    for(const i of imgs) session.imageEvent(engine,i.ref,'shown',true,now);
    for(let step=0;step<60 && engine.waiting.length;step++) {
      now+=400;
      engine._stage(now);
    }
    assert(!session.checkPanel(engine,true,now) && session.ready,entry.name+' did not finish');
    assert(!session.imageEvent(engine,imgs[0].ref,'stalled',true,now));
    engine.setShown(false);
    assert.equal(client.layers.size,0,entry.name+' leaked layers');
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