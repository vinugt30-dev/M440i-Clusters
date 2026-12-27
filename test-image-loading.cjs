'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
const assert = require('assert');
const { LiveSession } = require('./apps/g22clusters/live_session');
const source = require('fs').readFileSync('apps/g22clusters/main.js','utf8');
function extract(start,end) {
  const i=source.indexOf(start), j=source.indexOf(end,i+1);
  assert(i>=0 && j>i);
  return source.slice(i,j);
}
const bind = new Function('client','session','engine','parkCheck','rendererFault','Date','liveIssue','remember','endDisplay',
  "const current={key:'apex',theme:{name:'Apex'}}, cutOpen=true, restoreKey='apex';\n" +
  extract('function permitted()', 'engine = new ClusterEngine(') +
  extract("client.on('refused', () => rendererFault", '// cluster-render 0.9.0') +
  "return {tick:permitted,report:()=>lastFault};");
function setup() {
  const client = new (require('events').EventEmitter)();
  const engine={theme:{},shown:true,targetState:'shown',subscriptionReady:()=>true,waiting:[],pieces:[],fontRefs:{},
    images:[11,12].map(ref=>({ref,visible:true,img:{key:'img'+ref}}))};
  const session=new LiveSession(()=>session.reset());
  const clock={time:0,park:true,issue:'',now:()=>clock.time};
  const stop=()=>session.reset();
  const api=bind(client,session,engine,{ready:()=>clock.park},stop,clock,()=>clock.issue,()=>{},stop);
  session.start('apex',0);
  const emit=(id,state)=>client.emit('layer',id,state,'test');
  return {api,session,clock,emit,client,engine};
}
{
  const {emit,session,api,clock,engine}=setup();
  engine.images[0].img.sprite={}; engine.images[0].asset=10;
  session.panel('shown',false,true); api.tick(); assert(!session.ready);
  emit(11,'stalled'); emit(12,'stalled');
  session.panel('shown',false,true);
  clock.time=1200; emit(11,'shown'); emit(12,'waiting'); api.tick();
  assert(!session.ready && session.active());
  emit(12,'shown'); api.tick(); assert(session.ready && !api.report().length);
  emit(11,'stalled'); assert(!session.active());
}
for(const fault of ['timeout','late','unknown','error','refusal','departure','stale','again','sprite','rewind']) {
  const {api,session,clock,emit,client,engine}=setup();
  if(fault==='sprite') engine.images[0].img.sprite={};
  if(fault==='again') emit(11,'shown');
  emit(11,'stalled');
  if(fault==='timeout'||fault==='late'){
    clock.time=4999; emit(11,'stalled'); assert(session.active());
    clock.time=5000;
    if(fault==='late') emit(11,'shown'); else api.tick();
    assert(api.report().join(' ').includes('img11'));
  }
  if(fault==='unknown') emit(99,'stalled');
  if(fault==='error') emit(11,'error');
  if(fault==='refusal') client.emit('refused','image',11,'failed');
  if(fault==='departure') clock.park=false;
  if(fault==='stale') clock.issue='stale';
  if(fault==='rewind') clock.time=-1;
  api.tick(); assert(!session.active(),fault);
  emit(11,'shown'); assert(!session.active() && !session.uploads.size);
}
{
  const {api,session,emit,engine}=setup();
  engine.subscriptionReady=()=>false;
  session.panel('shown',false,true);
  emit(11,'shown'); emit(12,'shown'); api.tick();
  assert(session.active() && !session.ready);
  emit(12,'waiting'); engine.subscriptionReady=()=>true;
  api.tick(); assert(!session.ready); // an earlier shown event is no longer valid
  emit(12,'shown'); api.tick(); assert(session.ready);
  emit(12,'hidden'); assert(!session.active());
}
{
  const {api,session,emit,clock,engine}=setup();
  engine.subscriptionReady=()=>false;
  session.panel('shown',false,true);
  emit(11,'shown'); emit(12,'shown');
  clock.time=29999; api.tick(); assert(session.active() && !session.ready);
  clock.time=30000; api.tick(); assert(!session.active());
}
console.log('13 startup and shutdown simulations passed');