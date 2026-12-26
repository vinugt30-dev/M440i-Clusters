// SPDX-License-Identifier: GPL-3.0-or-later
// Additional read-only instrumentation. No new panel layers, providers or vehicle commands.
'use strict';

const units = require('./units');
const { STALE_MS } = require('./conditions');
const metrics = {
  power: ['Power', 'engine.power', 'power'],
  torque: ['Torque', 'engine.torque', 'Nm'],
  boost: ['Boost', 'engine.boost', 'pressure'],
  oil: ['Oil', 'engine.oil.temp', 'temperature'],
  coolant: ['Coolant', 'engine.coolant.temp', 'temperature'],
  gearbox: ['Transmission', 'transmission.oil.temp', 'temperature'],
  intake: ['Intake', 'engine.intake.temp', 'temperature'],
  speed: ['Speed', 'vehicle.speed', 'km/h'],
  rpm: ['Engine speed', 'engine.rpm', 'rpm'],
  fuel: ['Fuel', 'fuel.volume', 'L'],
  range: ['Range', 'vehicle.range', 'km'],
  trip: ['Trip', 'vehicle.trip.distance', 'km'],
};
const badges = { m440i: 'M440i', xdrive: 'M440i xDrive', sport: 'M Sport', g22: 'G22', none: 'None' };
const holidayColours = {
  christmas: ['#6ce1b6','#ff6776'], thanksgiving: ['#ffb651','#ba773c'],
  newyear: ['#ffe291','#9eb2f0'], july4: ['#70a9ff','#e94965'],
};
const options = (map) => Object.keys(map).map((k) => [k, Array.isArray(map[k]) ? map[k][0] : map[k]]);
const choice = (key,label,value,list) => ({key,label,type:'choice',default:value,options:list});
const toggle = (key,label,on) => choice(key,label,on ? 'on' : 'off',[['on','On'],['off','Off']]);
const numbered = (values,unit) => values.map((n) => [String(n),n+' '+unit]);
const threshold = (values,unit) => [['0','Off']].concat(numbered(values,unit));
const settings = [
  toggle('showBoost','Show boost',true),
  toggle('tempWhenNeeded','Temperatures only when cold or at alert level',false),
  choice('nightColours','Night colours','auto',[['auto','Auto · dim with low beams'],['on','Dim'],['off','Off']]),
  choice('holiday','Holiday editions','off',[['off','Off'],['auto','Auto · calendar'],['christmas','Christmas'],['thanksgiving','Thanksgiving'],['newyear','New Year'],['july4','July 4']]),
  choice('badge','Sport badge','m440i',options(badges)),
  toggle('badgeBMW','Include BMW in Sport badge',true),
].concat(['power','torque','boost','fuel','range','trip','speed'].map((key,i) => choice('readout'+(i+1),'Sport readout '+(i+1),key,options(metrics))), [
  toggle('alerts','Personal readout alerts',true),
  choice('warnOil','Oil alert','120',threshold([90,95,100,105,110,115,120,125,130,135,140,145,150],'°C')),
  choice('warnCoolant','Coolant alert','110',threshold([85,90,95,100,105,110,115,120,125,130],'°C')),
  choice('warnBoost','Boost alert','1.5',threshold([0.5,0.6,0.7,0.8,0.9,1,1.1,1.2,1.3,1.4,1.5,1.6,1.7,1.8,1.9,2,2.2,2.4,2.6,2.8,3],'bar')),
  choice('gRange','G-meter range','1.2',numbered([0.5,0.8,1,1.2,1.5,2],'g')),
  choice('gTrail','G-meter trail','2',[['0','Off']].concat(numbered([1,2,3,4,5,10],'s'))),
  toggle('gFlipLat','G-meter · reverse lateral axis',false),
  toggle('gFlipLong','G-meter · reverse longitudinal axis',false),
]);
const layoutKeys = ['showBoost','tempWhenNeeded','alerts','warnOil','warnCoolant','warnBoost','holiday','nightColours'];
const limits = {oil:'warnOil',coolant:'warnCoolant',boost:'warnBoost'};
const defaults = {};
settings.forEach((s) => { defaults[s.key]=s.default; });
function value(s,key) {
  const v = s.get(key);
  return v === undefined || v === null ? defaults[key] : v;
}
function tempLimit(s,key) {
  return Number(value(s,limits[key])) || Number(defaults[limits[key]]);
}
function holiday(s, now, offset) {
  const mode = value(s,'holiday');
  if (mode !== 'auto') return mode;
  const d = new Date(now + (offset || 0) * 60000);
  const m = d.getUTCMonth()+1, day = d.getUTCDate();
  if (m===12 && day>=24 && day<=26) return 'christmas';
  if ((m===12 && day===31) || (m===1 && day===1)) return 'newyear';
  // Canadian and US Thanksgiving.
  if ((m===10 && d.getUTCDay()===1 && day>=8 && day<=14) ||
      (m===11 && d.getUTCDay()===4 && day>=22 && day<=28)) return 'thanksgiving';
  return m===7 && day===4 ? 'july4' : 'off';
}
function dark(s,store) {
  const mode = value(s,'nightColours');
  const light = store.get('light.low.beam');
  return mode==='on' || (mode==='auto' && light && light.valid && !!light.value);
}
function paletteId(base,s,store) {
  return dark(s,store) ? base+'-night' : base;
}
function dim(c) {
  return /^#[0-9a-f]{6}$/i.test(c)
    ? c.replace(/[0-9A-Fa-f]{2}/g, (part) => ('0'+Math.round(parseInt(part,16)*0.76).toString(16)).slice(-2))
    : c;
}
// Match the public renderer convention. Zone bounds use display units, whereas
// visibility rules compare raw car values. Never change panel warnings.
function enhance(p,s) {
  if (p.alert || !(p.dynamics && p.dynamics.length)) return p;
  if (value(s,'showBoost')==='off' &&
      p.dynamics.some((d)=>d.binding && d.binding.signal==='engine.boost')) return null;
  let visible = p.visibleWhen;
  const dynamics = p.dynamics.map((d)=>{
    const b = d.binding;
    if (!b || d.kind!=='text') return d;
    const key = Object.keys(limits).find((k)=>metrics[k][1]===b.signal);
    if (!key) return d;
    const limit = Number(value(s,limits[key]));
    if (key!=='boost' && value(s,'tempWhenNeeded')==='on') {
      // Reduce text at a steady temperature. The original gauges and
      // unavailable-data dashes remain. These are user display thresholds.
      const show = {not:{signal:b.signal,op:'between',value:70,value2:tempLimit(s,key)-0.001}};
      const rule = {any:[show,{signal:b.signal,op:'stale'}]};
      visible = visible ? {all:[visible,rule]} : rule;
    }
    if (!limit || value(s,'alerts')==='off') return d;
    const display = units.convert(limit,b.catalogUnit,b.unit || b.catalogUnit);
    const from = display*(b.scale===undefined?1:b.scale)+(b.offset || 0);
    const zones = [{from,to:1e6,color:'$warning'}].concat(d.zones||[]);
    return Object.assign({},d,{zones});
  });
  const next = Object.assign({},p,{dynamics});
  if (visible) next.visibleWhen=visible;
  return next;
}
function apply(theme,s,store,offset) {
  const palettes={};
  const season = holidayColours[holiday(s,Date.now(),offset)];
  Object.keys(theme.palettes).forEach((id)=>{
    const pal=theme.palettes[id], colors=Object.assign({},pal.colors);
    if (season) {
      colors.accent=season[0]; colors.low=season[1]; colors.high=season[0];
      if (colors.needle) colors.needle=season[0];
    }
    palettes[id]=Object.assign({},pal,{colors});
    const night=Object.assign({},colors);
    ['text','text-muted','silver','bright','accent','low','high','light','beam','needle']
      .forEach((key)=>{if (night[key]) night[key]=dim(night[key]);});
    palettes[id+'-night']=Object.assign({},pal,{colors:night});
  });
  const pieces=theme.pieces.map((p)=>enhance(p,s)).filter(Boolean);
  const signals=value(s,'showBoost')==='off'?theme.signals.filter((id)=>id!=='engine.boost'):theme.signals;
  return Object.assign({},theme,{pieces,palettes,signals,layers:pieces.length+(theme.images||[]).length});
}
module.exports={settings,layoutKeys,apply,paletteId,holiday};

// A dedicated instrument page on the central display. The badge and seven
// configurable tiles never cover instrument needles or compete for panel space.
class Sport {
  constructor(prefs,store,offset) {
    this.prefs=prefs;
    this.store=store;
    this.offset=offset || (()=>0);
    this.live=false;
    this.points=[];
  }
  get(key) { return value(this.prefs,key); }
  reading(id,now) {
    const v=this.store.get(id);
    if (!this.live || !v || !v.valid || !Number.isFinite(v.value) ||
        now < v.at || now-v.at > STALE_MS) return null;
    return v.value;
  }
  sample(now,live) {
    this.live=!!live;
    const lat=this.reading('chassis.accel.lat',now);
    const lon=this.reading('chassis.accel.lon',now);
    if (lat===null || lon===null) { this.points=[]; return; }
    const last=this.points[this.points.length-1];
    if (last && (last.at>now || now-last.at>STALE_MS)) this.points=[];
    else if (last && last.at===now) this.points.pop();
    this.points.push({at:now,lat,lon});
    const duration=Number(this.get('gTrail'))*1000;
    while (this.points.length>1 && (this.points.length>101 || this.points[0].at<now-duration)) this.points.shift();
  }
  alert(key,v) {
    const limit=limits[key] && Number(this.get(limits[key]));
    return v!==null && !!limit && this.get('alerts')==='on' && v>=limit;
  }
  text(key,v) {
    if (v===null) return '--';
    const kind=metrics[key][2];
    if (kind==='power'||kind==='pressure'||kind==='temperature') return units.readout(v,kind,this.prefs);
    return (kind==='L' || key==='trip' ? +v.toFixed(1) : Math.round(v))+' '+kind;
  }
  draw(cv,t,now) {
    const badge=this.get('badge'), tz=this.offset();
    const edition=holidayColours[holiday(this.prefs,now,tz)];
    const muted=dark(this.prefs,this.store);
    const ink=muted?dim(t.text):t.text;
    const accent=edition?edition[0]:t.cold;
    const text=(s,x,y,h,c,align)=>cv.text(s,x,y,h,c,{align:align||'left',font:'bold',literal:true});
    const tile=(x,y,w,h)=>{
      cv.roundRect(x,y,w,h,14,t.panelBottom);
      cv.strokeRoundRect(x,y,w,h,14,1,t.panelEdge);
    };
    tile(40,63,508,433);
    text('G-METER',66,101,24,ink);
    const range=Number(this.get('gRange'));
    text(range+' g   /   '+this.get('gTrail')+' s',520,101,19,t.dim,'right');
    const cx=294,cy=279,r=139;
    [0.5,1].forEach((f)=>cv.arc(cx,cy,r*f-2,r*f,0,360,t.tick));
    cv.line(cx-r-10,cy,cx+r+10,cy,1.5,t.tick);
    cv.line(cx,cy-r-10,cx,cy+r+10,1.5,t.tick);
    for (let i=0;i<24;i++) {
      const a=i*Math.PI/12, x=Math.cos(a),y=Math.sin(a),rr=i%3===0?r-12:r-6;
      cv.line(cx+x*r,cy+y*r,cx+x*rr,cy+y*rr,2,t.tick);
    }
    const points=this.points.filter((p)=>now>=p.at && now-p.at<=Number(this.get('gTrail'))*1000+200);
    const latSign=this.get('gFlipLat')==='on'?-1:1;
    const lonSign=this.get('gFlipLong')==='on'?-1:1;
    let tail=null;
    if (points.length && now-points[points.length-1].at<500) {
      points.forEach((p,i)=>{
        const s=r/Math.max(range,Math.hypot(p.lat,p.lon));
        const cur=[cx+latSign*p.lat*s,cy-lonSign*p.lon*s];
        if (tail) cv.line(tail[0],tail[1],cur[0],cur[1],3,i<points.length*0.6?t.tick:accent);
        tail=cur;
      });
      cv.circle(tail[0],tail[1],10,accent);
      cv.circle(tail[0],tail[1],4,t.bg);
    }
    const p=points[points.length-1];
    text('LAT   '+(tail?(p.lat*latSign).toFixed(2):'--')+' g',66,469,23,ink);
    text('LONG   '+(tail?(p.lon*lonSign).toFixed(2):'--')+' g',520,469,23,ink,'right');
    if (badge!=='none') {
      const stripes=edition?[edition[0],ink,edition[1]]:['#66c0ff','#2457bd','#ec2548'];
      stripes.forEach((c,i)=>cv.line(577+i*12,97,590+i*12,70,9,c));
      const make=this.get('badgeBMW')==='on' && badge!=='g22' ? 'BMW ' : '';
      text(make+(badges[badge] || ''),635,97,32,ink);
    }
    text(this.live?'LIVE DATA':'NO LIVE DATA',1552,95,19,this.live?accent:t.dim,'right');
    const boost=this.get('showBoost')==='on';
    const showTemps=this.get('tempWhenNeeded')!=='on';
    for (let i=0;i<7;i++) {
      const compact=i>=3;
      const x=568+(compact?252*(i-3):336*i);
      let k=this.get('readout'+(i+1));
      if (!metrics[k]) k='range';
      if (k==='boost' && !boost) k='rpm';
      let v=this.reading(metrics[k][1],now);
      if (!showTemps && (k==='oil'||k==='coolant') && v>=70 && v<tempLimit(this.prefs,k)) {
        k='range'; v=this.reading(metrics[k][1],now);
      }
      tile(x,compact?249:113,compact?236:320,compact?99:122);
      const active=this.alert(k,v);
      if (!compact) cv.fillRect(x+20,133,24,4,active?t.warn:accent);
      text(metrics[k][0].toUpperCase(),x+(compact?18:56),compact?281:142,18,t.dim);
      const label=this.text(k,v);
      const size=compact?32:48;
      const w=cv.textWidth(label,size,{font:'bold',literal:true});
      text(label,x+(compact?18:20),compact?327:211,Math.floor(size*Math.min(1,(compact?200:280)/Math.max(w,1))),active?t.warn:ink);
    }
    tile(568,362,992,134);
    text('PERSONAL ALERTS',590,391,18,t.dim);
    text(this.get('alerts')==='on'?'Reading / threshold':'Off',1538,391,18,t.dim,'right');
    ['oil','coolant','boost'].forEach((k,i)=>{
      if (k==='boost' && !boost) return;
      const x=590+336*i;
      const v=this.reading(metrics[k][1],now);
      const limit=Number(this.get(limits[k]));
      const active=this.alert(k,v);
      text(metrics[k][0].toUpperCase(),x,430,17,active?t.warn:t.dim);
      const current=k!=='boost' && !showTemps && v>=70 && v<tempLimit(this.prefs,k) ? '--' : this.text(k,v);
      const str=this.get('alerts')==='on'?current+' / '+(limit?this.text(k,limit):'Off'):current;
      text(str,x,465,str.length>19?20:24,active?t.warn:ink);
    });
  }
}
module.exports.Sport=Sport;
