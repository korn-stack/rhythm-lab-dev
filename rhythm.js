// RL-02 S3: bounded onset fusion, click evidence, uncalibrated rhythm references.
// Does not identify playing technique or infer pitch accuracy. No recording or network.
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
const median=xs=>{const a=[...xs].sort((x,y)=>x-y);return a.length?(a[(a.length-1)>>1]+a[a.length>>1])/2:null;};
export class AmbientGate{
  constructor(){this.reset();}
  reset(){this.values=[];this.frames=0;this.floor=null;this.ready=false;this.gate=null;}
  update(short,base,active,stable,enabled){
    if(!enabled){this.ready=true;this.gate=base;return base;}
    this.frames++;
    // First ~250ms is a marked warm-up, not a scored silence. A robust lower percentile
    // and an upper ceiling avoid learning loud playing as the floor.
    if((!this.ready||(!active&&stable))&&short<=-43){
      this.values.push(clamp(short,-110,-43));if(this.values.length>100)this.values.shift();
      if(this.values.length>=12&&this.frames%5===0){
        const sorted=[...this.values].sort((a,b)=>a-b);
        const q=sorted[Math.floor((sorted.length-1)*.25)];
        this.floor=this.floor===null?q:this.floor+clamp(q-this.floor,-1,.65);
      }
    }
    if(this.frames>=50)this.ready=true;
    // A persisted manual sensitivity is the anchor. Automatic mode may raise the gate
    // for noise or lower it modestly in quiet rooms; never chase the active instrument.
    const target=this.floor===null?base:clamp(this.floor+10,base-6,Math.min(base+20,-32));
    this.gate=this.gate===null?target:this.gate+clamp(target-this.gate,-.4,.7);
    return this.gate;
  }
}
// Energy explained by a specific synthesized click's fundamental, not a time-only gate.
// Fit a sine/cosine pair after mean removal. Short windows are intentionally conservative.
export function toneFraction(samples,rate,freq){
  if(!samples||samples.length<Math.ceil(rate*.003)||!Number.isFinite(freq)||freq<=0||freq>=rate/2)return 0;
  let mean=0;for(const x of samples)mean+=x;mean/=samples.length;
  const theta=2*Math.PI*freq/rate,cs=Math.cos(theta),ss=Math.sin(theta);
  let c=1,s=0,xx=0,cc=0,sc=0,dd=0,xc=0,xs=0;
  for(const v of samples){const x=v-mean;xx+=x*x;cc+=c*c;dd+=s*s;sc+=c*s;xc+=x*c;xs+=x*s;const nc=c*cs-s*ss;s=s*cs+c*ss;c=nc;}
  const det=cc*dd-sc*sc;if(xx<1e-13||det<1e-9)return 0;
  return clamp((dd*xc*xc-2*sc*xc*xs+cc*xs*xs)/(det*xx),0,1);
}
export function clickEvidence(event,frames,clicks,rate){
  if(!frames||!clicks?.length)return {kind:'none',fraction:0};
  const near=clicks.filter(c=>c.audible&&event.timeMs>=c.ms-10&&event.timeMs<=c.ms+250);
  if(!near.length)return {kind:'none',fraction:0};
  const samples=frames.range(event.frame,Math.min(event.observedAtFrame,frames.next));
  let best=0;for(const c of near)best=Math.max(best,toneFraction(samples,rate,c.freq));
  return {kind:best>=.78?'click-like':best>=.30?'mixed':'none',fraction:best};
}
const primary=e=>e.types.some(t=>['attack','transient','weak','reattack','legato'].includes(t));
export class RhythmFusion{
  constructor({originMs=null,stepMs=null,mode='free'}={}){
    this.originMs=Number.isFinite(originMs)?originMs:null;this.stepMs=Number.isFinite(stepMs)&&stepMs>0?stepMs:null;this.mode=mode;
    this.events=[];this.candidateHistory=[];this.intervals=[];this.deltas=[];this.accepted=0;this.changes=0;this.ambiguous=0;this.clicks=0;this.operations=0;this.untimed=0;this.gaps=0;this.lastPrimary=null;this.segment=null;this.lastId=0;this.discontinuity=false;
  }
  gap(){this.gaps++;this.lastPrimary=null;this.intervals=[];this.deltas=[];this.discontinuity=true;}
  ingest(event,evidence={kind:'none'}){
    if(!event||!Number.isFinite(event.timeMs)||event.id<=this.lastId)return null;this.lastId=event.id;
    if(this.segment!==null&&event.segment!==this.segment&&!this.discontinuity)this.gap();this.segment=event.segment;this.discontinuity=false;
    if(event.warmup)return null;
    if(this.originMs!==null&&event.timeMs<this.originMs-15)return null;
    const isPrimary=primary(event),kind=event.clipped?'uncertain':evidence.kind==='click-like'?'click-like':evidence.kind==='operation-like'?'operation':(['mixed','operation-mixed','incidental-mixed'].includes(evidence.kind))?'uncertain':isPrimary?'onset':'change';
    // Keep bounded candidate metadata separately from fused rhythm results, even when merged.
    this.candidateHistory.push({id:event.id,timeMs:event.timeMs,types:[...event.types],segment:event.segment,producer:event.producer??null,timeBasis:event.timeBasis??null,clipped:!!event.clipped,kind,evidence:{...evidence}});
    if(this.candidateHistory.length>64)this.candidateHistory.shift();
    const previous=this.events.at(-1),dt=previous&&previous.segment===event.segment?event.timeMs-previous.timeMs:Infinity;
    // Only close candidates with corroborating context are merged. Distinct primary attacks
    // are never collapsed merely because they fall in the same beat or timing grid.
    if(previous&&kind===previous.kind&&dt>=0&&dt<=(event.producer==='stable'&&!event.types.includes('attack')?22:12)&&(!isPrimary||!previous.primary||event.types.includes('transient')&&!event.types.includes('attack')||event.producer==='stable'&&event.types.includes('weak')&&!event.types.includes('attack'))){
      previous.types=[...new Set([...previous.types,...event.types])];return previous;
    }
    if(previous?.kind==='onset'&&kind==='change'&&dt>=0&&dt<=32){
      previous.types=[...new Set([...previous.types,...event.types])];return previous;
    }
    const result={id:event.id,timeMs:event.timeMs,types:[...event.types],segment:event.segment,kind,primary:isPrimary,delta:null};
    if(kind==='onset'){
      this.accepted++;
      const timed=event.timeBasis!=='observation-only';
      if(!timed){this.untimed++;this.lastPrimary=null;}
      else{
      if(this.lastPrimary&&this.lastPrimary.segment===event.segment){const interval=event.timeMs-this.lastPrimary.timeMs;if(interval>0&&interval<=10000){this.intervals.push(interval);if(this.intervals.length>48)this.intervals.shift();}}
      this.lastPrimary=result;
      if(this.originMs!==null&&this.stepMs){
        const slot=Math.max(0,Math.round((event.timeMs-this.originMs)/this.stepMs));
        result.delta=event.timeMs-(this.originMs+slot*this.stepMs);
        this.deltas.push(result.delta);if(this.deltas.length>48)this.deltas.shift();
      }}
    }else{if(kind==='change')this.changes++;else if(kind==='click-like')this.clicks++;else if(kind==='operation')this.operations++;else{this.ambiguous++;this.lastPrimary=null;}}
    this.events.push(result);if(this.events.length>64)this.events.shift();return result;
  }
  snapshot(){
    // Offset-aware spread on a circular beat grid. It is still an uncalibrated reference,
    // not a player score. No misses or extra-note penalties on ambiguous intervals.
    const d=this.deltas,step=this.stepMs;let offset=null,spread=null;
    if(d.length&&step){const sin=d.reduce((a,x)=>a+Math.sin(2*Math.PI*x/step),0),cos=d.reduce((a,x)=>a+Math.cos(2*Math.PI*x/step),0);
      if(Math.hypot(sin,cos)/d.length>=.4){const anchor=Math.atan2(sin,cos)*step/(2*Math.PI),unwrap=x=>x-step*Math.round((x-anchor)/step),values=d.map(unwrap);offset=median(values);if(d.length>=3)spread=median(values.map(x=>Math.abs(x-offset)));}}
    const interval=median(this.intervals),intervalSpread=this.intervals.length>=3?median(this.intervals.map(x=>Math.abs(x-interval))):null;
    return {mode:this.mode,accepted:this.accepted,changes:this.changes,ambiguous:this.ambiguous,clicks:this.clicks,operations:this.operations,untimed:this.untimed,gaps:this.gaps,offset,spread,interval,intervalSpread,samples:d.length,last:this.events.at(-1)??null,history:this.events.slice(-16),candidateHistory:this.candidateHistory.slice(),calibrated:false};
  }
}
