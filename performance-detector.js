// RLS3-V2: independent bounded evidence path; RecoveryDetector stays unchanged.
import {RecoveryDetector,PROFILE_NAMES} from './recovery.js?v=RLS3V1V11';
import {periodEstimate} from './pitch-assist.js?v=RLS3V1V11';
export {PROFILE_NAMES};
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
const db=x=>10*Math.log10(Math.max(1e-18,x));
const primary=e=>e.types.some(t=>['attack','transient','weak','reattack','legato'].includes(t));
const harmonicSwap=d=>[1,Math.log2(3),2].some(x=>Math.abs(Math.abs(d)-x)<.07);
class FastEvidence{
  constructor(rate){this.rate=rate;this.hop=Math.round(rate*.005);this.dec=Math.max(1,Math.round(rate/4000));this.lr=rate/this.dec;this.ring=new Float32Array(Math.ceil(this.lr*.16));this.bandLo=Math.exp(-2*Math.PI*450/rate);this.bandHi=Math.exp(-2*Math.PI*2200/rate);this.lp=Math.exp(-2*Math.PI*Math.min(1300,this.lr*.32)/rate);this.reset();}
  reset(){this.pos=this.size=this.n=this.sum=this.f1=this.f2=this.low=this.last=0;this.nh=this.energy=this.diff=this.bass=0;this.bandL=this.bandH=this.bandEnergy=0;this.weakPending=null;this.history=[];this.anchor=null;this.obs=[];this.lastPitch=-Infinity;this.lastAttack=-Infinity;this.lastChange=-Infinity;this.motion=null;this.pitch=null;this.pending=null;this.status='待機';}
  window(ms){const n=Math.min(this.size,Math.round(this.lr*ms/1000));return Float32Array.from({length:n},(_,i)=>this.ring[(this.pos-n+i+this.ring.length)%this.ring.length]);}
  estimate(){
    // Short windows first for higher notes; longer only when necessary for low bass.
    const candidates=[[42,80,1200],[54,45,180],[82,26,100],[145,15,70]];
    for(const [ms,lo,hi] of candidates){
      if(this.size<this.lr*ms/1000-1)continue;
      if(this.pitch&&this.pitch.hz<lo*.9)continue;
      const p=periodEstimate(this.window(ms),this.lr,lo,hi);
      if(p&&p.confidence>=.87)return {...p,ms};
    }
    // Reacquire after a large change from a formerly low note.
    if(this.size>=this.lr*.078)return periodEstimate(this.window(78),this.lr,30,1000);
    return null;
  }
  push(start,a,gate,enabled,fastEnabled,known=[],weakEnabled=false){
    const out=[];const knownAt=f=>known.some(e=>primary(e)&&Math.abs(e.frame-f)<=this.rate*.023);
    for(let i=0;i<a.length;i++){
      const x=Number.isFinite(a[i])?clamp(a[i],-1,1):0;
      this.f1=this.lp*this.f1+(1-this.lp)*x;this.f2=this.lp*this.f2+(1-this.lp)*this.f1;
      this.sum+=this.f2;if(++this.n===this.dec){this.ring[this.pos]=this.sum/this.n;this.pos=(this.pos+1)%this.ring.length;this.size=Math.min(this.size+1,this.ring.length);this.n=this.sum=0;}
      this.bandL=this.bandLo*this.bandL+(1-this.bandLo)*x;this.bandH=this.bandHi*this.bandH+(1-this.bandHi)*x;this.bandEnergy+=(this.bandH-this.bandL)**2;
      this.low+=.035*(x-this.low);this.energy+=x*x;this.bass+=this.low*this.low;this.diff+=(x-this.last)**2;this.last=x;
      if(++this.nh<this.hop)continue;
      const end=start+i+1,frame=end-this.hop,f={end,p:this.energy/this.nh,b:this.bass/this.nh,d:this.diff/this.nh,m:this.bandEnergy/this.nh};
      this.nh=this.energy=this.bass=this.diff=this.bandEnergy=0;this.history.push(f);if(this.history.length>40)this.history.shift();
      const h=this.history,avg=(key,n,off=0)=>{const z=h.slice(Math.max(0,h.length-n-off),h.length-off);return z.reduce((s,v)=>s+v[key],0)/Math.max(1,z.length);};
      const now=db(avg('p',4)),prior=db(avg('p',6,4)),short=db(f.p),prev=db(avg('p',2,1));
      if(knownAt(frame)){this.lastAttack=frame;this.motion=null;this.anchor=null;this.obs=[];}
      // Short excitation is remembered until the next 15ms show a sustained envelope rise.
      // This does not require a silent gap and does not count periodic low-frequency peaks.
      if(this.pending&&end-this.pending.frame>=this.rate*(this.pending.fast ? .015 : .020)){
        const q=this.pending;this.pending=null;
        if(fastEnabled&&db(avg('p',3))>Math.max(gate+4,q.prior+(q.fast?1.6:2.2))&&q.frame-this.lastAttack>=this.rate*(q.fast ? .025 : .030)&&!knownAt(q.frame)){
          out.push({frame:q.frame,end,types:['reattack'],confidence:.73,timeBasis:'hop-estimate'});this.lastAttack=q.frame;this.anchor=null;this.obs=[];this.motion=null;
        }
      }
      // Shorten confirmation only for comparatively tonal excitation. Preserve the old
      // conservative parameters for rough transients so friction/taps are not promoted.
      const rough=f.d/Math.max(f.p,1e-18),fast=rough<.25;
      if(fastEnabled&&!this.pending&&h.length>=10&&prior>gate-5&&short>gate+5&&
         db(f.d)-db(avg('d',5,1))>(fast?8:10)&&rough>.0005&&frame-this.lastAttack>=this.rate*(fast ? .025 : .030)&&!knownAt(frame)){
        this.pending={frame,prior:db(avg('p',6,1)),fast};
      }
      // Narrower excitation band avoids broadband noise dominating the derivative.
      if(this.weakPending&&end-this.weakPending.frame>=this.rate*.020){
        const q=this.weakPending;this.weakPending=null;
        if(weakEnabled&&q.frame-this.lastAttack>=this.rate*.035&&!knownAt(q.frame)&&
           !out.some(e=>Math.abs(e.frame-q.frame)<this.rate*.022)&&
           db(avg('p',4))>Math.max(gate+2,q.prior+1.0)&&db(avg('m',2))<q.band+2){
          out.push({frame:q.frame,end,types:['reattack','weak'],confidence:.68,timeBasis:'hop-estimate'});this.lastAttack=q.frame;this.anchor=null;this.obs=[];this.motion=null;
        }
      }
      const band=db(f.m),bandRise=band-db(avg('m',5,1));
      if(weakEnabled&&!this.weakPending&&h.length>=10&&prior>gate-5&&short>gate+2&&short< -32&&
         bandRise>6&&rough<.25&&f.m/Math.max(f.p,1e-18)>.012&&frame-this.lastAttack>=this.rate*.035&&!knownAt(frame)){
        this.weakPending={frame,prior:db(avg('p',6,1)),band};
      }
      if(now<gate-5){this.anchor=null;this.obs=[];this.motion=null;this.pitch=null;this.status='入力待ち';continue;}
      if(!enabled||now<gate+1||end-this.lastPitch<this.rate*.015)continue;
      this.lastPitch=end;const p=this.estimate();
      if(!p||p.confidence<.87){this.obs=[];this.status='根拠不足';continue;}
      this.pitch=p;this.status='追跡中';const v=Math.log2(p.hz);
      this.obs.push({v,end});if(this.obs.length>2)this.obs.shift();
      if(this.anchor===null){if(this.obs.length===2&&Math.abs(this.obs[0].v-v)<.025)this.anchor=v;continue;}
      const delta=v-this.anchor;
      if(Math.abs(delta)<.035){this.motion=null;continue;}
      if(!this.motion)this.motion={start:end,last:v,steps:0};
      else{if(Math.abs(v-this.motion.last)>.018)this.motion.steps++;this.motion.last=v;}
      if(this.obs.length<2||Math.abs(this.obs[0].v-v)>.025||Math.abs(delta)<.065)continue;
      if(harmonicSwap(delta)){this.status='倍音変化・保留';this.anchor=v;this.motion=null;continue;}
      const motion=this.motion;
      if(end-this.lastAttack<this.rate*.045||end-this.lastChange<this.rate*.045){this.anchor=v;this.motion=null;continue;}
      // Settled abrupt transition vs continuous glide: count only a distinct
      // settled step. Timestamp is observation-only, never included in timing grading.
      const step=end-motion.start<=this.rate*.060&&motion.steps<=2&&Math.abs(this.obs[0].v-v)<.017;
      if(!step&&(Math.abs(delta)<.12||end-this.lastChange<this.rate*.25))continue;
      out.push({frame:end-this.hop,end,types:[step?'legato':'pitch-change'],confidence:p.confidence,timeBasis:'observation-only'});
      this.lastChange=end;this.anchor=v;this.motion=null;this.status=step?'音程変化を検出':'連続変化を検出';
    }
    return out;
  }
}
export class PerformanceDetector{
  constructor(rate,opts={}){this.rate=rate;this.stable=new RecoveryDetector(rate,opts);this.fast=new FastEvidence(rate);this.candidates=[];this.sequence=0;this.lastStable=0;this.latest=null;this.segment=0;this.gaps=0;this.fault=false;}
  configure(opts){const old=this.stable.segment;this.stable.configure(opts);if(old!==this.stable.segment){this.fast.reset();this.candidates=[];this.fault=false;}this.segment=this.stable.segment;}
  add(e){const event={...e,id:++this.sequence,segment:this.segment};this.candidates.push(event);if(this.candidates.length>64)this.candidates.shift();return event;}
  push(start,a){
    if(!this.stable.push(start,a))return false;
    if(this.segment!==this.stable.segment){this.fast.reset();this.fault=false;this.candidates=[];}
    this.segment=this.stable.segment;this.gaps=this.stable.gaps;
    const d=this.stable.latest,known=this.stable.candidates.filter(e=>e.id>this.lastStable);
    if(known.length)this.lastStable=known.at(-1).id;
    let extra=[];
    const s=this.stable,enabled=s.profile==='auto'||s.profile==='bass'||s.profile==='whistle'||s.profile==='custom'&&(s.mask&16);
    const fastEnabled=(s.profile==='auto'||s.profile==='bass'||s.profile==='custom'&&(s.mask&1));
    const weakEnabled=fastEnabled&&(s.profile!=='custom'||(s.mask&8)!==0);
    if(d&&!this.fault)try{extra=this.fast.push(start,a,d.gate,enabled,fastEnabled,this.stable.candidates.filter(e=>e.frame>=start-this.rate*.06),weakEnabled);}catch{this.fault=true;this.fast.reset();}
    // Keep base evidence. The legacy pitch-only path is fallback, not duplicate evidence.
    const combined=known.filter(e=>e.producer!=='pitch-assist'||this.fault);
    for(const x of extra){if(this.stable.candidates.some(e=>primary(e)&&Math.abs(e.frame-x.frame)<=this.rate*.022)||x.frame===undefined||d.clip)continue;
      combined.push({frame:x.frame,observedAtFrame:x.end,timeMs:1000*x.frame/this.rate,types:x.types,clipped:false,quality:'candidate',confidence:x.confidence,timeBasis:x.timeBasis,producer:'performance',session:s.session});}
    combined.sort((a,b)=>a.frame-b.frame);
    for(const e of combined){if(primary(e)&&this.candidates.some(p=>primary(p)&&(p.producer==='performance'&&p.types.includes('reattack')||e.producer==='performance'&&e.types.includes('reattack'))&&Math.abs(p.frame-e.frame)<=this.rate*.018))continue;this.add(e);}
    if(d)this.latest={...d,last:this.candidates.at(-1)??null,pitchStatus:this.fault?'補助停止・安定検出':enabled?this.fast.status:'補助なし'};
    return true;
  }
}
