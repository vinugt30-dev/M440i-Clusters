// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Compare two checked-out source trees without a network request or a running
// display. Verify the server fields before replaying them through our client.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {ClusterRender}=require('./apps/g22clusters/cluster_render_client');
const bench=require('./apps/g22clusters/bench_panel');
const roots=process.argv.slice(2);
assert.equal(roots.length,2,'supply the two cluster-render source directories, 0.11.3 then 0.11.4');
function wire(ev) {
  const b=Buffer.from(JSON.stringify(ev)), h=Buffer.alloc(5);
  h.writeUInt32LE(b.length+1); h[4]=0x4a;
  return Buffer.concat([h,b]);
}
function fields(server,name) {
  const start=server.indexOf('send(c, cr::json_object({{"ev", cr::json_quote("'+name+'")}');
  assert(start>=0,name);
  const end=server.indexOf('}));',start);
  assert(end>start);
  return server.slice(start,end);
}
const contracts=roots.map((root,i)=>{
  const source=file=>fs.readFileSync(path.join(root,file),'utf8');
  const version=JSON.parse(source('component.json')).version;
  assert.equal(version,['0.11.3','0.11.4'][i]);
  const server=source('src/server.cpp'), slots=source('src/slots.cpp');
  const hello=fields(server,'hello'), target=fields(server,'target');
  const config=source('cluster-render.conf');
  const dcsm=source('src/dcsm2_port.cpp');
  assert.match(config,/^panel_size = 1920x720$/m);
  assert.match(source('src/slots.h'),/int64_t retry_ms = -1;/);
  assert.match(target,/std::max<int64_t>\(0, s.retry_ms - now_ms\)\s*: -1/);
  assert.match(target,/\{"guide_disabled", "0"\}/);
  assert.match(target,/\{"disabled", "0"\}/);
  assert.match(hello,/\{"text", comp_->texts\(\)/);
  assert.match(hello,/\{"cutout", comp_->cutouts\(\)/);
  assert.match(slots,/case Holder::Us: return "us";/);
  assert.match(slots,/case Rendering::Verified: return "verified";/);
  assert.match(slots,/case Rendering::Unobservable: return "unobservable";/);
  assert.match(dcsm,/up_ \? "available" : "not available"/);
  assert.match(dcsm,/last slot table %lld s ago/);
  const fmt=server.match(/"target %s: slot 0x%llx scene 0x%llx %ux%u: (?:%s)+\\n"/)[0];
  const state=slots.match(/const char \*target_state_name[^]*?default: return "(\w+)"/)[1];
  const slot=Number(config.match(/^panel_slot = (\S+)$/m)[1]).toString(16);
  const scene=Number(config.match(/^panel_scene_id = (\S+)$/m)[1]).toString(16);
  function statusLine(shown) {
    const values=['panel',slot,scene,1920,720,shown?'shown':state,shown?' (':'',
      shown?'us':'',shown?')':'','','','; ',shown?'rendered':'scene published'];
    const result=JSON.parse(fmt).replace(/%(llx|[su])/g,()=>values.shift());
    assert.equal(values.length,0); return result;
  }
  const client=new ClusterRender('mock');
  const events=[];
  client.on('target',(...args)=>events.push(args));
  client.on('status',s=>events.push(s));
  const keys=Array.from(target.matchAll(/\{"([a-z_]+)",/g),m=>m[1]);
  assert.deepEqual(keys,['ev','target','state','holder','reason','retry_in_ms','rendering','guide_disabled','disabled']);
  const fromWire=(...v)=>Object.fromEntries(keys.map((k,j)=>[k,v[j]]));
  const service='dcsm: Dcsm2 available for 5 s; subscription: the eventgroup accepted\n'+
    'dcsm: since start: 0 fetch, 0 map, 1 slot, 0 undecoded events, 1 replies; last slot table 1 s ago\n';
  const buf=Buffer.concat([
    wire({ev:'hello',backend:'id7',proto:1,targets:'panel:1920x720',text:1,cutout:1}),
    wire(fromWire('target','panel',state,'none','',-1,'none',0,0)),
    wire({ev:'status',text:statusLine(false)+service}),
    wire(fromWire('target','panel','shown','us','',-1,'verified',0,0)),
    wire({ev:'status',text:statusLine(true)+service}),
    wire(fromWire('target','panel','unavailable','none','display service not available',-1,'none',0,0)),
    wire({ev:'status',text:statusLine(false)+service.replace('available for','not available for')})
  ]);
  for(let pos=0;pos<buf.length;pos+=17) client._data(buf.subarray(pos,pos+17));
  assert(client.ready && client.texts && client.cuts);
  assert.equal(events.length,6);
  const e=events[0];
  assert(bench.idleEvent(e[1],e[2],e[3],e[6],e[7],e[8]));
  assert(bench.readReport(events[1],'mock',false,false,false).idle);
  assert.equal(events[2][6],'verified');
  assert.equal(bench.readReport(events[3],'mock',true,true,true).issue,'');
  assert.equal(events[4][1],'unavailable');
  assert(bench.readReport(events[5],'mock',false,false,false).loss);
  console.log(version,'server fields and fragmented message replay passed');
  return {hello,target,fmt,events};
});
assert.deepEqual(contracts[0],contracts[1]);
