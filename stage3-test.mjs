import assert from 'node:assert/strict';
import {RhythmCandidates} from './detector.js';
import {AmbientGate,RhythmFusion,clickEvidence,toneFraction} from './rhythm.js';
import {InputFrames} from './capture.js';
import {AudioEngine,validateSettings,saveSettings,loadSettings} from './audio.js';
import {PracticeSession} from './practice.js';
const rate=48000;let count=0;
async function check(label,fn){await fn();count++;console.log('PASS '+label);}
const tone=(f,t,a=.08)=>a*Math.sin(2*Math.PI*f*t);
const noise=i=>(((i*16807)%1999)/999-1)*.00055;
function measure(fn,seconds=1.6,opts={},packet=960){
  const d=new RhythmCandidates(rate,{advanced:true,profile:'bass',sensitivity:25,...opts}),f=new RhythmFusion();let last=0;
  for(let i=0;i<Math.round(seconds*rate);i+=packet){d.push(i,Float32Array.from({length:Math.min(packet,Math.round(seconds*rate)-i)},(_,j)=>fn((i+j)/rate,i+j)));for(const e of d.candidates)if(e.id>last){last=e.id;f.ingest(e);}}
  return {d,f};
}
const event=(id,timeMs,types=['attack'],extra={})=>({id,timeMs,frame:Math.round(timeMs*48),observedAtFrame:Math.round(timeMs*48)+240,types,segment:0,clipped:false,...extra});
await check('ambient -70 dBFS at sensitivity 50 is not an onset after warm-up',()=>{const {d,f}=measure((t,i)=>noise(i),2,{sensitivity:50});assert.equal(f.accepted,0);assert.equal(f.changes,0);assert(Math.abs(d.latest.noiseFloor+70)<3);});
await check('quiet acoustic signal above noise remains detectable',()=>{const {f}=measure((t,i)=>noise(i)+(t>.5&&t<.9?tone(55,t,.0017):0),1.4,{sensitivity:50});assert.equal(f.accepted,1);});
await check('auto gate freezes floor during playing and manual is fixed',()=>{let g=new AmbientGate();for(let i=0;i<80;i++)g.update(-70,-65,false,true,true);const floor=g.floor;for(let i=0;i<200;i++)g.update(-42,-65,true,true,true);assert.equal(g.floor,floor);assert.equal(g.update(-40,-59,true,true,false),-59);});
await check('calibration candidates not added to final count',()=>{const f=new RhythmFusion();f.ingest(event(1,15,['attack'],{warmup:true}));f.ingest(event(2,300));assert.equal(f.accepted,1);});
await check('17 and 31 Hz sustained tones do not repeatedly trigger',()=>{for(const hz of [17,31]){let {f}=measure(t=>t<.4?0:tone(hz,t-.4),1.7);assert.equal(f.accepted,1);assert.equal(f.changes,0);}});
await check('20 separate attacks at 40ms spacing',()=>{let {f}=measure(t=>t<.4?0:(t-.4)%.04<.011?tone(90,t,.1):0,1.2);assert.equal(f.accepted,20);});
await check('one-semitone-like structural change is provisional, not precise onset',()=>{let {f}=measure(t=>t<.4?0:t<.8?tone(55,t-.4):tone(59,t-.8));assert.equal(f.accepted,1);assert(f.changes>=1);assert.equal(f.events.at(-1).kind,'change');assert.equal(f.events.at(-1).delta,null);});
await check('continuous slide not each intermediate step as an attack',()=>{let {f}=measure(t=>t<.4?0:t<.8?tone(55,t-.4):t<1.2?.08*Math.sin(2*Math.PI*(55*(t-.8)+50*(t-.8)**2)):tone(95,t-1.2),2);assert.equal(f.accepted,1);assert(f.changes>=1&&f.changes<=2);});
await check('different packet boundaries preserve fused events',()=>{const fn=t=>t<.4?0:tone(55,t);let a=measure(fn,1.6,{},960),b=measure(fn,1.6,{},311);assert.deepEqual(a.f.events,b.f.events);});
await check('fusion merges same impulse secondary evidence; retains fast independent attacks',()=>{let f=new RhythmFusion();f.ingest(event(1,100));f.ingest(event(2,105,['transient']));f.ingest(event(3,117));assert.equal(f.accepted,2);assert(f.events[0].types.includes('transient'));});
await check('time-only click coincidence does not exclude bass',()=>{const r=new InputFrames(rate);r.accept(48000,Float32Array.from({length:960},(_,i)=>tone(55,i/rate)));const e=event(1,1000);assert.equal(clickEvidence(e,r,[{ms:1000,freq:1450,audible:true}],rate).kind,'none');});
await check('audible click near scheduled time gets withheld; muted click does not',()=>{const r=new InputFrames(rate);r.accept(48000,Float32Array.from({length:960},(_,i)=>tone(1450,i/rate)));const e=event(1,1000);
  assert(toneFraction(r.range(48000,48240),rate,1450)>.95);
  assert.equal(clickEvidence(e,r,[{ms:1000,freq:1450,audible:true}],rate).kind,'click-like');
  assert.equal(clickEvidence(e,r,[{ms:1000,freq:1450,audible:false}],rate).kind,'none');
  assert.equal(clickEvidence(e,r,[{ms:500,freq:1450,audible:true}],rate).kind,'none');
  const f=new RhythmFusion({originMs:1000,stepMs:120,mode:'guided'});f.ingest(e,{kind:'click-like'});assert.equal(f.accepted,0);assert.equal(f.snapshot().samples,0);});
await check('mixed high click plus bass marked ambiguous, no grade',()=>{const r=new InputFrames(rate);r.accept(48000,Float32Array.from({length:960},(_,i)=>tone(1450,i/rate,.08)+tone(130,i/rate,.08)));const e=event(1,1000);const v=clickEvidence(e,r,[{ms:1000,freq:1450,audible:true}],rate);assert.equal(v.kind,'mixed');const f=new RhythmFusion({originMs:1000,stepMs:120,mode:'guided'});f.ingest(e,v);assert.equal(f.ambiguous,1);assert.equal(f.accepted,0);});
await check('separate fixed offset from spread, no calibrated score',()=>{const f=new RhythmFusion({originMs:1000,stepMs:500,mode:'visual'});[1030,1530,2030,2530].forEach((t,i)=>f.ingest(event(i+1,t)));const r=f.snapshot();assert.equal(r.offset,30);assert.equal(r.spread,0);assert.equal(r.interval,500);assert.equal(r.calibrated,false);});
await check('free measurement without grid; gap invalidates timing comparison',()=>{const f=new RhythmFusion();f.ingest(event(1,400));f.ingest(event(2,450));assert.equal(f.snapshot().interval,50);assert.equal(f.snapshot().offset,null);f.gap();f.ingest(event(3,850,['attack'],{segment:1}));assert.equal(f.snapshot().interval,null);assert.equal(f.gaps,1);});
await check('clipping and low structural changes are not scored',()=>{const f=new RhythmFusion({originMs:100,stepMs:200,mode:'visual'});f.ingest(event(1,100,['attack'],{clipped:true}));f.ingest(event(2,300,['low-change']));assert.equal(f.snapshot().samples,0);assert.equal(f.ambiguous,1);assert.equal(f.changes,1);});
await check('bounded histories and duplicate event IDs',()=>{const f=new RhythmFusion({originMs:100,stepMs:100,mode:'visual'});for(let i=0;i<500;i++)f.ingest(event(i+1,100+i*100));f.ingest(event(500,60000));assert.equal(f.accepted,500);assert(f.events.length<=64);assert(f.deltas.length<=48);assert(f.intervals.length<=48);});
await check('recovery default manual preserves existing user sensitivity, manual persists',()=>{let m=new Map(),s={getItem:k=>m.get(k),setItem:(k,v)=>m.set(k,v)};assert.equal(validateSettings({sensitivity:25}).autoSensitivity,false);assert.equal(validateSettings({sensitivity:25}).sensitivity,25);assert(saveSettings(s,{sensitivity:25,autoSensitivity:false}));assert.equal(loadSettings(s).settings.autoSensitivity,false);});
await check('actual audio packet integration, summary and route change stop',async()=>{
  let node,route,removed=false,stopCount=0;const param=()=>({setValueAtTime(){},cancelScheduledValues(){},linearRampToValueAtTime(){}});class Node{constructor(){node=this;this.port={postMessage(){},close(){}};}connect(){}disconnect(){}}
  class AC{constructor(){this.state='running';this.currentTime=1;this.sampleRate=rate;this.audioWorklet={addModule:async()=>{}};this.destination={};}createGain(){return {gain:param(),connect(){},disconnect(){}};}createAnalyser(){return {fftSize:8192,getFloatTimeDomainData:a=>a.fill(.001),disconnect(){}};}createMediaStreamSource(){return {connect(){},disconnect(){}};}async close(){this.state='closed';}}
  const track={stop(){stopCount++;},getSettings:()=>({echoCancellation:false,noiseSuppression:false,autoGainControl:false})};const env={AudioContext:AC,AudioWorkletNode:Node,isSecureContext:true,navigator:{mediaDevices:{getUserMedia:async()=>({getAudioTracks:()=>[track],getTracks:()=>[track]}),addEventListener:(k,v)=>route=v,removeEventListener:(k,v)=>{removed=v===route;}}},document:{hidden:false}};let s;const e=new AudioEngine({env,onChange:()=>s?.reconcile()});s=new PracticeSession(e);
  assert(await s.start('free'));await new Promise(r=>setImmediate(r));assert.equal(e.mic.captureStatus,'worklet');
  for(let i=0;i<48000;i+=960){e.mic.audio.currentTime=1+(i+960)/rate;node.port.onmessage({data:{start:48000+i,buffer:Float32Array.from({length:960},(_,j)=>(i+j)/rate>.4?tone(55,(i+j)/rate):0).buffer}});}
  assert.equal(e.readInput().rhythm.accepted,1);route();await new Promise(r=>setImmediate(r));assert.equal(e.mic,null);assert.equal(s.phase,'idle');assert.equal(e.lastRhythm.accepted,1);assert(removed);assert.equal(stopCount,1);
});
console.log(count+' stage 3 tests passed');
