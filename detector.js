import {AmbientGate} from './rhythm.js?v=RL02S3V12';
// RL-02 S2 — bounded, rhythm-only features. Candidate generation independent of beat/BPM.
// Sample-clock estimates are not calibrated onset times. No pitch names, chords or scoring.
export const PROFILE_NAMES=Object.freeze({auto:'自動統合',bass:'ベース',whistle:'口笛',drums:'打楽器',custom:'カスタム'});
export const FEATURE_BITS=Object.freeze({attack:1,transient:2,change:4,weak:8,low:16});
const ALL=31,clamp=(x,a,b)=>Math.min(b,Math.max(a,x)),db=x=>20*Math.log10(Math.max(1e-9,x)),rms=(s,n)=>Math.sqrt(Math.max(0,s/Math.max(1,n)));
const profileOf=(p,mask)=>p==='drums'?{mask:3,gate:2,flux:.25}:p==='whistle'?{mask:15,gate:0,flux:.19}:p==='bass'?{mask:ALL,gate:-3,flux:.18}:p==='custom'?{mask:Number.isInteger(mask)?mask&ALL:ALL,gate:0,flux:.21}:{mask:ALL,gate:0,flux:.21};
export class RhythmCandidates {
  constructor(rate,{session=0,profile='auto',sensitivity=50,mask=ALL,advanced=false,autoSensitivity=true}={}){
    if(!Number.isFinite(rate)||rate<8000||rate>192000)throw Error('入力サンプルレート非対応');
    this.rate=rate;this.session=session;this.advanced=advanced;this.autoSensitivity=autoSensitivity;this.ambient=new AmbientGate();this.hop=Math.max(1,Math.round(rate*.005));this.decimation=Math.max(1,Math.round(rate/2000));this.lowRate=rate/this.decimation;
    this.lowRing=new Float32Array(Math.ceil(this.lowRate*.23));this.coeffs=[90,250,800,2400,6000].map(f=>Math.exp(-2*Math.PI*Math.min(f,rate*.4)/rate));this.dcCoef=Math.exp(-2*Math.PI*5/rate);this.lowCoef=Math.exp(-2*Math.PI*550/rate);
    this.profile=Object.hasOwn(PROFILE_NAMES,profile)?profile:'auto';this.sensitivity=clamp(Number.isFinite(sensitivity)?sensitivity:50,0,100);this.mask=mask;this.gaps=0;this.segment=0;this.next=null;this.sequence=0;this.resetSegment();
  }
  resetSegment(){this.history=[];this.candidates=[];this.last=null;this.latest=null;this.active=false;this.quiet=0;this.floor=-85;this.prevDb=-160;this.prevMid=-160;this.prevShape=null;this.lastByKind={};this.lastLag=null;this.hops=0;this.ambient.reset();this.fluxArmed=true;this.lowStable=[];this.lowAnchor=null;this.dc=0;this.prev=0;this.filters=new Float64Array(5);this.low1=0;this.low2=0;this.lowSum=0;this.lowN=0;this.lowPos=0;this.lowSize=0;this.resetHop();}
  resetHop(){this.n=0;this.power=0;this.peak=0;this.diff=0;this.clip=0;this.band=new Float64Array(6);}
  configure({profile=this.profile,sensitivity=this.sensitivity,mask=this.mask,autoSensitivity=this.autoSensitivity}={}){profile=Object.hasOwn(PROFILE_NAMES,profile)?profile:'auto';sensitivity=clamp(Number.isFinite(sensitivity)?sensitivity:50,0,100);mask=Number.isInteger(mask)?mask&ALL:ALL;
    if(profile!==this.profile||mask!==this.mask||autoSensitivity!==this.autoSensitivity||this.advanced&&sensitivity!==this.sensitivity){this.profile=profile;this.mask=mask;this.autoSensitivity=autoSensitivity;this.segment++;this.resetSegment();}this.sensitivity=sensitivity;}
  push(start,a){
    if(!Number.isSafeInteger(start)||start<0||!(a instanceof Float32Array)||!a.length||a.length>Math.ceil(this.rate*.05))return false;
    if(this.next!==null&&start!==this.next){if(start<this.next)return false;this.gaps++;this.segment++;this.resetSegment();}
    for(let i=0;i<a.length;i++){
      const raw=Number.isFinite(a[i])?clamp(a[i],-1,1):0;if(Math.abs(raw)>=.995)this.clip++;
      this.dc=this.dcCoef*this.dc+(1-this.dcCoef)*raw;const x=raw-this.dc;
      this.power+=x*x;this.peak=Math.max(this.peak,Math.abs(x));const d=x-this.prev;this.diff+=d*d;this.prev=x;
      let previous=0;for(let k=0;k<5;k++){const v=this.filters[k]=this.coeffs[k]*this.filters[k]+(1-this.coeffs[k])*x;const y=v-previous;this.band[k]+=y*y;previous=v;}this.band[5]+=(x-previous)**2;
      this.low1=this.lowCoef*this.low1+(1-this.lowCoef)*x;this.low2=this.lowCoef*this.low2+(1-this.lowCoef)*this.low1;
      this.lowSum+=this.low2;if(++this.lowN>=this.decimation){this.lowRing[this.lowPos]=this.lowSum/this.lowN;this.lowPos=(this.lowPos+1)%this.lowRing.length;this.lowSize=Math.min(this.lowSize+1,this.lowRing.length);this.lowSum=0;this.lowN=0;}
      if(++this.n===this.hop){this.analyse(start+i+1);this.resetHop();}
    }
    this.next=start+a.length;return true;
  }
  window(count,offset=0){
    let sum=0,n=0,peak=0,band=[0,0,0,0,0,0];for(let i=Math.max(0,this.history.length-offset-count);i<this.history.length-offset;i++){const f=this.history[i];sum+=f.power;n+=f.n;peak=Math.max(peak,f.peak);for(let k=0;k<6;k++)band[k]+=f.band[k];}
    const total=band.reduce((a,b)=>a+b,0);return {db:db(rms(sum,n)),peak,shape:band.map(x=>total>1e-15?x/total:0),n};
  }
  lowPeriod(){
    // Relative period only; low-pass + averaging before decimation. Never report note or pitch.
    const n=Math.min(this.lowSize,Math.round(this.lowRate*.2)),max=Math.min(Math.round(this.lowRate/15),Math.floor(n/2)),min=Math.max(2,Math.round(this.lowRate/150));if(n<Math.round(this.lowRate*.12)||max<=min)return null;
    const at=i=>this.lowRing[(this.lowPos-n+i+this.lowRing.length)%this.lowRing.length];
    let mean=0;for(let i=0;i<n;i++)mean+=at(i);mean/=n;
    let best=0,lag=0,previous=0,before=0;
    // Prefer the earliest strong local peak rather than arbitrary multiples of period.
    for(let l=min;l<=max;l+=1){let xy=0,xx=0,yy=0;for(let i=l;i<n;i+=2){let x=at(i)-mean,y=at(i-l)-mean;xy+=x*y;xx+=x*x;yy+=y*y;}const c=xx*yy>1e-16?xy/Math.sqrt(xx*yy):0;
      if(l>min+1&&previous>=before&&previous>c&&previous>.78){lag=l-1;best=previous;break;}if(c>best){best=c;lag=l;}before=previous;previous=c;}
    return best>.72&&lag>0?{lag,confidence:clamp(best,0,1)}:null;
  }
  analyse(end){
    const p=profileOf(this.profile,this.mask),bits=p.mask,short=db(rms(this.power,this.n)),derivative=db(rms(this.diff,this.n));
    this.history.push({power:this.power,n:this.n,peak:this.peak,band:Array.from(this.band)});if(this.history.length>Math.ceil(.22*this.rate/this.hop))this.history.shift();
    const mid=this.window(4),long=this.window(40),prev=this.window(4,4),had=this.active;
    const base=-52-.30*this.sensitivity+p.gate,gate=this.advanced?this.ambient.update(short,base,had,Math.abs(short-this.prevDb)<6,this.autoSensitivity):Math.max(base,Math.min(base+23,this.floor+10));
    const above=short>=gate,prior=this.prevDb,rise=short-prior,midRise=mid.db-this.prevMid;
    if(!had&&short<gate+2)this.floor=clamp(this.floor*.98+clamp(short,-110,gate)*.02,-110,-35);
    if(above||mid.db>=gate-2){this.active=true;this.quiet=0;}else if(mid.db<gate-7){if(++this.quiet>=(this.advanced?3:5))this.active=false;}else this.quiet=0;
    const reasons=[],emit=(kind,strength,cooldown)=>{const frame=end-this.hop,prevFrame=this.lastByKind[kind]??-Infinity;if(frame-prevFrame>=this.rate*cooldown/1000){this.lastByKind[kind]=frame;reasons.push({kind,strength:clamp(strength,0,1)});}};
    if(bits&1&&above&&(!had||(rise>=(this.advanced?9:10)&&midRise>=(this.advanced?1.8:2.5)&&prior<mid.db-4)))emit('attack',.55+Math.max(0,short-gate)/65,this.advanced?15:22);
    // A short impulsive broadband rise can appear even without a sustained tone.
    if(bits&2&&above&&derivative>=gate-18&&((!had&&this.peak>=rms(this.power,this.n)*1.8)||(rise>=9&&derivative-short>-19)))emit('transient',.5+Math.max(0,rise)/70,this.advanced?15:18);
    if(bits&8&&!had&&above&&short<gate+14)emit('weak',.48+Math.max(0,short-gate)/35,25);
    // Relative coarse spectral redistribution, not pitch/chord identification.
    if(bits&4&&had&&above&&prev.n>=this.hop*4&&mid.db>=gate&&prev.db>=gate-6&&this.hops%2===0){const flux=mid.shape.reduce((s,x,k)=>s+Math.abs(x-prev.shape[k]),0)/2;
      const limit=this.advanced?p.flux*.72:p.flux;if(flux<limit*.52)this.fluxArmed=true;
      if(flux>=limit&&(!this.advanced||this.fluxArmed)&&mid.db>=prev.db-3&&Math.abs(mid.db-prev.db)<18&&short>=mid.db-4&&rise>-9){emit('change',.45+flux*.45,this.advanced?55:45);this.fluxArmed=false;}}
    let low=this.latest?.low??null;
    if(bits&16&&this.hops%8===0){const priorLow=this.lastLag;low=long.shape[0]+long.shape[1]>.40?this.lowPeriod():null;if(low&&low.confidence>.83&&long.db>=gate-5){
      if(this.advanced){
        // Stable endpoints of relative period change; never turn each intermediate slide
        // value into an onset. The slow window makes these candidates timing-uncertain.
        const ratio=Math.log2(low.lag);if(end-(this.lastByKind.attack??-Infinity)<this.rate*.12){this.lowStable=[];this.lowAnchor=null;}this.lowStable.push(ratio);if(this.lowStable.length>3)this.lowStable.shift();
        if(this.lowStable.length===3&&Math.max(...this.lowStable)-Math.min(...this.lowStable)<.035){
          const anchor=this.lowStable[1];if(this.lowAnchor===null)this.lowAnchor=anchor;else if(had&&above&&Math.abs(anchor-this.lowAnchor)>.065){emit('low-change',.45+low.confidence*.25,100);this.lowAnchor=anchor;}
        }
      }else if(priorLow&&had&&above&&Math.abs(Math.log2(low.lag/priorLow.lag))>.27)emit('low-change',.45+low.confidence*.25,80);
      this.lastLag=low;
    }else{this.lastLag=null;this.lowStable=[];if(!had)this.lowAnchor=null;}}
    if(!(bits&16))low=null;
    if(reasons.length){const frame=end-this.hop;const event={id:++this.sequence,session:this.session,segment:this.segment,frame,observedAtFrame:end,timeMs:1000*frame/this.rate,types:reasons.map(r=>r.kind),confidence:Math.max(...reasons.map(r=>r.strength)),clipped:this.clip>0,quality:this.clip>0?'clipped':'candidate',timeBasis:'hop-estimate', ...(this.advanced?{warmup:!this.ambient.ready}: {})};this.last=event;this.candidates.push(event);if(this.candidates.length>48)this.candidates.shift();}
    this.latest={endFrame:end,gate,shortDb:short,midDb:mid.db,longDb:long.db,active:this.active,clip:this.clip>0,low,profile:this.profile,gaps:this.gaps,segment:this.segment,last:this.last,windowMs:{short:5,mid:20,long:200},precision:'candidate-only',warmup:this.advanced&&!this.ambient.ready,noiseFloor:this.advanced?this.ambient.floor:null};
    this.prevDb=short;this.prevMid=mid.db;this.hops++;
  }
}
