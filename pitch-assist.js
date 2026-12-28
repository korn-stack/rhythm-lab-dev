// Internal relative-pitch evidence only. No pitch display, scoring or technique classification.
// Bounded decimated samples; failures never alter the primary stable detector.
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
const db=x=>20*Math.log10(Math.max(1e-9,x));
export function periodEstimate(samples,rate,minHz,maxHz){
  const n=samples.length,min=Math.max(3,Math.floor(rate/maxHz)),max=Math.min(Math.floor(n/2),Math.ceil(rate/minHz));
  if(max<=min+2)return null;
  let mean=0;for(const x of samples)mean+=x;mean/=n;
  const y=new Float32Array(n);let energy=0;for(let i=0;i<n;i++){y[i]=samples[i]-mean;energy+=y[i]*y[i];}
  if(energy/n<1e-12)return null;
  const c=new Float32Array(max+1);let best=0;
  for(let l=min;l<=max;l++){let xy=0,xx=0,yy=0;for(let i=l;i<n;i+=2){const a=y[i],b=y[i-l];xy+=a*b;xx+=a*a;yy+=b*b;}c[l]=xx*yy>1e-20?xy/Math.sqrt(xx*yy):0;best=Math.max(best,c[l]);}
  // Prefer the first strong local maximum; reject weak or ambiguous correlations.
  const threshold=Math.max(.84,best*.94);let lag=0;
  for(let l=min+1;l<max;l++)if(c[l]>=threshold&&c[l]>=c[l-1]&&c[l]>c[l+1]){lag=l;break;}
  if(!lag)return null;
  const left=c[lag-1],mid=c[lag],right=c[lag+1],den=left-2*mid+right;
  const frac=Math.abs(den)>1e-7?clamp(.5*(left-right)/den,-.5,.5):0,hz=rate/(lag+frac);
  return Number.isFinite(hz)&&hz>=minHz*.98&&hz<=maxHz*1.02?{hz,confidence:mid,db:db(Math.sqrt(energy/n))}:null;
}
export class PitchAssist{
  constructor(rate){
    this.rate=rate;this.decimation=Math.max(1,Math.round(rate/4000));this.lowRate=rate/this.decimation;
    this.lp=Math.exp(-2*Math.PI*Math.min(1350,this.lowRate*.34)/rate);
    this.ring=new Float32Array(Math.ceil(this.lowRate*.21));this.reset();
  }
  reset(){
    this.pos=0;this.size=0;this.f1=0;this.f2=0;this.sum=0;this.n=0;this.next=null;this.lastAnalysis=-Infinity;
    this.anchor=null;this.observations=[];this.armed=false;this.lastPrimary=-Infinity;this.lastChange=-Infinity;this.status='待機';
  }
  push(start,a){if(this.next!==null&&this.next!==start)this.reset();for(const v of a){const x=Number.isFinite(v)?clamp(v,-1,1):0;this.f1=this.lp*this.f1+(1-this.lp)*x;this.f2=this.lp*this.f2+(1-this.lp)*this.f1;this.sum+=this.f2;if(++this.n>=this.decimation){this.ring[this.pos]=this.sum/this.n;this.pos=(this.pos+1)%this.ring.length;this.size=Math.min(this.size+1,this.ring.length);this.n=0;this.sum=0;}}this.next=start+a.length;}
  buffer(ms){const n=Math.min(this.size,Math.round(this.lowRate*ms/1000));return Float32Array.from({length:n},(_,i)=>this.ring[(this.pos-n+i+this.ring.length)%this.ring.length]);}
  markPrimary(frame){this.armed=true;this.lastPrimary=frame;this.anchor=null;this.observations=[];}
  observe(end,active,midDb,gate,clipped){
    if(!active){this.armed=false;this.anchor=null;this.observations=[];this.status='入力待ち';return null;}
    if(!this.armed||clipped||midDb<gate-2){this.observations=[];this.status='根拠不足';return null;}
    if(end-this.lastAnalysis<this.rate*.039)return null;this.lastAnalysis=end;
    const high=this.size>=this.lowRate*.065?periodEstimate(this.buffer(65),this.lowRate,95,1000):null;
    // Low estimates need at least two cycles, and extra history at the lowest frequencies.
    const low=this.size>=this.lowRate*.16?periodEstimate(this.buffer(180),this.lowRate,15,160):null;
    // A stable lower fundamental is preferred over a short-window harmonic.
    const p=low&&(!high||low.hz<high.hz*.85)?low:high??low;
    if(!p||p.confidence<.86||p.db<gate-5){this.observations=[];this.status='根拠不足';return null;}
    this.status='追跡中';
    const value=Math.log2(p.hz);
    this.observations.push({value,end,confidence:p.confidence});if(this.observations.length>3)this.observations.shift();
    if(this.observations.length<3||Math.max(...this.observations.map(o=>o.value))-Math.min(...this.observations.map(o=>o.value))>.03)return null;
    // Settled endpoints only. Reject octave or harmonic swaps absent independent attack.
    const v=this.observations[1].value;
    if(end-this.lastPrimary<this.rate*.18)return null;
    if(this.anchor===null){this.anchor=v;return null;}
    const difference=Math.abs(v-this.anchor);if(difference<.065)return null;
    const ratio=2**difference,octaveSwap=[2,3,4].some(h=>Math.abs(ratio/h-1)<.065);
    if(octaveSwap){this.status='倍音変化・保留';return null;}
    if(end-this.lastChange<this.rate*.12)return null;
    this.anchor=v;this.lastChange=end;this.status='構造変化候補';
    // Detection time is deliberately not promoted to a calibrated note-on time.
    return {end,confidence:p.confidence,kind:'pitch-change'};
  }
}
