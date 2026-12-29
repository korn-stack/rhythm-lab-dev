import assert from 'node:assert/strict';
import {PerformanceDetector} from './performance-detector.js';
import {RhythmFusion} from './rhythm.js';
import {InputFrames} from './capture.js';
import {incidentalEvidence,operationEvidence,OperationNoise} from './operation-noise.js';

const intervals=[125,100,83,60,50,35],freqs=[31,41,55,98],rate=48000,count=12,noise=i=>(((Math.imul(i+1,16807)>>>0)%1999)/999-1);
const hashNoise=i=>{let h=Math.imul(i^0x1234abcd,0x45d9f3b);h=Math.imul(h^(h>>>16),0x45d9f3b);return ((h^(h>>>16))>>>0)/2147483648-1};
const median=a=>{const s=[...a].sort((a,b)=>a-b);return s.length?s[Math.floor(s.length/2)]:null};
function run({ms,hz,kind,quiet=false,level=.12,random=false,profile='bass',sampleRate=rate}){
 const sr=sampleRate,packet=Math.round(sr*.020),p=new PerformanceDetector(sr,{profile,sensitivity:25}),f=new RhythmFusion(),frames=new InputFrames(sr),ops=new OperationNoise();
 let pending=[],last=0,id=0,phase=0,confirmed=[];
 const t0=.30,step=ms/1000,seconds=t0+count*step+.3,expected=Array.from({length:count},(_,i)=>1000*(t0+i*step));
 function signal(i){const t=i/sr,x=t-t0,k=Math.floor(x/step),y=x-k*step,scale=quiet?level:1,n=quiet?.00055*(random?hashNoise(i):noise(i)):0;
  if(kind==='ambient')return n+(x>.3&&x%.13<.007?.004*noise(i):0);
  if(kind==='weak-friction')return n+(x>0?.008*Math.sin(2*Math.PI*hz*x):0)+(x>.3&&x%.13<.007?.012*noise(i):0);
  if(kind==='weak-vibrato')return n+(x>0?.008*Math.sin(2*Math.PI*hz*x+.1*Math.sin(2*Math.PI*6*x)):0);
  if(kind==='weak-tremolo')return n+(x>0?.008*(1+.3*Math.sin(2*Math.PI*10*x))*Math.sin(2*Math.PI*hz*x):0);
  if(x<0||k>=count)return n;
  if(kind==='overlap')return n+scale*(.035*Math.sin(2*Math.PI*hz*x)+.09*Math.exp(-y/.020)*Math.sin(2*Math.PI*hz*x)+.035*Math.exp(-y/.008)*Math.sin(2*Math.PI*1200*y));
  if(kind==='detached'){if(y>step*.70)return n;const env=Math.min(1,y/.0015)*Math.exp(-y/.040);return n+scale*.09*env*(Math.sin(2*Math.PI*hz*y)+.35*Math.sin(2*Math.PI*hz*2*y)+.12*Math.sin(2*Math.PI*1200*y));}
  if(kind==='whistle'){if(y>=step*.76)return n;return n+scale*.08*Math.min(1,y/.002)*Math.sin(2*Math.PI*hz*x);}
  if(kind==='legato'){const ratio=[1,2**(2/12),1,2**(3/12),1,2**(2/12)][k%6];phase+=2*Math.PI*hz*ratio/sr;return n+scale*.08*Math.sin(phase);}
  return 0;
 }
 function flush(final=false){pending.sort((a,b)=>a.frame-b.frame||a.id-b.id);while(pending.length&&(final||frames.next>=pending[0].frame+sr*.045)){const e=pending.shift();let v=operationEvidence(e,frames,ops,sr);if(v.kind==='none')v=incidentalEvidence(e,frames,sr,profile);const before=f.accepted;const out=f.ingest({...e,id:++id},v);if(f.accepted>before)confirmed.push({t:out.timeMs,observed:e.timeBasis==='observation-only',commit:frames.next/sr*1000});}}
 for(let i=0;i<Math.ceil(seconds*sr);i+=packet){const a=Float32Array.from({length:Math.min(packet,Math.ceil(seconds*sr)-i)},(_,j)=>signal(i+j));if(!frames.accept(i,a)||!p.push(i,a))throw Error('packet rejected');for(const e of p.candidates)if(e.id>last){last=e.id;pending.push(e)}flush();}
 flush(true);
 let matched=0,used=new Set(),lags=[],errors=[];
 for(const a of confirmed){if(a.observed)continue;let best=-1,dist=Infinity;expected.forEach((t,i)=>{let d=Math.abs(t-a.t);if(!used.has(i)&&d<dist){best=i;dist=d;}});if(best>=0&&dist<=Math.min(20,ms*.4)){used.add(best);matched++;lags.push(a.commit-expected[best]);errors.push(a.t-expected[best]);}}
 return {accepted:f.accepted,changes:f.changes,untimed:f.untimed,ambiguous:f.ambiguous,matched,extras:confirmed.filter(a=>!a.observed).length-matched,lag:median(lags),lagMax:lags.length?Math.max(...lags):null,err:median(errors)};
}
function sum(rows){return {expected:count*rows.length,accepted:rows.reduce((s,r)=>s+r.accepted,0),matched:rows.reduce((s,r)=>s+r.matched,0),extras:rows.reduce((s,r)=>s+r.extras,0),untimed:rows.reduce((s,r)=>s+r.untimed,0),changes:rows.reduce((s,r)=>s+r.changes,0),medianLag:median(rows.map(r=>r.lag).filter(x=>x!==null)),maxLag:Math.max(...rows.map(r=>r.lagMax??0))}}

for(const [ms,min,maxExtra] of [[125,48,5],[100,48,3],[83,46,2],[60,48,1],[50,44,0],[35,25,0]]){
 const r=sum(freqs.map(hz=>run({ms,hz,kind:'overlap',quiet:true})));
 assert(r.matched>=min&&r.extras<=maxExtra&&r.untimed===0,JSON.stringify(r));
 console.log('weak overlap '+ms+' ms:',r.matched+'/'+r.expected,'extras',r.extras);
}
console.log('PASS weak overlapping matched onsets, no new extra counts');
for(const sampleRate of [44100,48000,96000])for(const level of [.07,.12,.25]){
 const r=sum(freqs.map(hz=>run({ms:83,hz,kind:'overlap',quiet:true,level,random:true,sampleRate})));
 assert.equal(r.matched,48);assert(r.extras<=1&&r.untimed===0);
}
console.log('PASS alternate noise and 3 levels at 44.1/48/96 kHz');
for(const [kind,baseline] of [['ambient',[11,11,11,11,11]],['weak-friction',[2,2,1,1,1]],['weak-vibrato',[1,1,1,1,1]],['weak-tremolo',[1,1,1,1,1]]]){
 for(const [i,hz] of [31,41,55,98,1100].entries()){
  const r=run({ms:125,hz,kind,quiet:true,profile:'auto'});
  assert(r.accepted<=baseline[i],JSON.stringify({kind,hz,r}));
 }
}
console.log('PASS no increase in constructed weak friction, noise, vibrato and tremolo');
console.log('3 E02-02 tests passed');
