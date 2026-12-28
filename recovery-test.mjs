import assert from 'node:assert/strict';
import {RhythmCandidates as Stable} from './stable-detector.js';
import {RhythmCandidates as PreviousS3} from './detector.js';
import {RecoveryDetector} from './recovery.js';
import {PitchAssist,periodEstimate} from './pitch-assist.js';
import {RhythmFusion} from './rhythm.js';
import {validateSettings,loadSettings,saveSettings,SETTINGS_KEY} from './audio.js';
import fs from 'node:fs';
const rate=48000;let count=0;
async function check(name,fn){await fn();count++;console.log('PASS '+name);}
const tone=(f,t,a=.08)=>a*Math.sin(2*Math.PI*f*t),noise=i=>((i*16807%1999)/999-1);
function stream(fn,seconds=2,opts={},packet=960,rate=48000){
 const cfg={profile:'bass',sensitivity:25,...opts};
 const d=new RecoveryDetector(rate,cfg),base=new Stable(rate,cfg),old=new PreviousS3(rate,{...cfg,advanced:true,autoSensitivity:true}),f=new RhythmFusion(),o=new RhythmFusion();
 let last=0,lastB=0,lastO=0;const stableEvents=[],newEvents=[];
 for(let i=0;i<Math.round(seconds*rate);i+=packet){const a=Float32Array.from({length:Math.min(packet,Math.round(seconds*rate)-i)},(_,j)=>fn((i+j)/rate,i+j));
  assert(d.push(i,a));assert(base.push(i,a));assert(old.push(i,a));
  for(const x of d.candidates)if(x.id>last){last=x.id;newEvents.push(x);f.ingest(x);}
  for(const x of base.candidates)if(x.id>lastB){lastB=x.id;stableEvents.push(x);}
  for(const x of old.candidates)if(x.id>lastO){lastO=x.id;o.ingest(x);}
 }
 return {d,base,old,f,o,stableEvents,newEvents};
}
const primary=x=>x.types.some(k=>['attack','transient','weak'].includes(k));
const shape=e=>({frame:e.frame,observedAtFrame:e.observedAtFrame,timeMs:e.timeMs,types:e.types,confidence:e.confidence,clipped:e.clipped,quality:e.quality,timeBasis:e.timeBasis});
const compare=x=>assert.deepEqual(x.newEvents.filter(e=>e.producer==='stable').map(shape),x.stableEvents.map(shape));
await check('exact Stage2 detector source and primary logic retained in manual recovery',()=>{assert(!fs.readFileSync('stable-detector.js','utf8').includes('AmbientGate'));for(const fn of [t=>t<.2?0:tone(17,t),t=>t<.2?0:tone(31,t),(t,i)=>noise(i)*.00055+(t>.4&&t<.7?tone(55,t,.002):0),t=>t<.2?0:(t-.2)%.04<.011?tone(90,t,.1):0])compare(stream(fn));});
await check('regression: fluctuating low ambient creates 15 false S3 candidates but none in restored bass path',()=>{const x=stream((t,i)=>noise(i)*(t>.5&&t%.17<.015?.00085:.00010),3);compare(x);assert.equal(x.f.accepted,0);assert.equal(x.f.changes,0);assert(x.o.accepted>0);console.log('  previous S3 confirmed:',x.o.accepted,'recovered:',x.f.accepted);});
await check('steady and varying -70 dBFS background including hum does not generate extra onsets in measured fixture',()=>{for(const profile of ['auto','bass']){const x=stream((t,i)=>tone(50,t,.00035)+noise(i)*.0004*(1+.5*Math.sin(t*5)),2,{profile});compare(x);assert.equal(x.f.accepted,0);assert.equal(x.f.changes,0);}});
await check('quiet bass above ambient, sensitivity 25',()=>{const x=stream((t,i)=>noise(i)*.00055+(t>.5&&t<1?tone(55,t,.002):0));compare(x);assert.equal(x.f.accepted,1);});
await check('low and high relative period estimates',()=>{for(const hz of [17,31,55,110,440]){const samples=Float32Array.from({length:720},(_,j)=>tone(hz,j/4000));const p=periodEstimate(samples,4000,15,1000);assert(p&&Math.abs(p.hz-hz)/hz<.035,`relative period ${hz}: ${p?.hz}`);}});
await check('hammer: stable small pitch step contributes one provisional change without extra scored onset',()=>{const x=stream(t=>t<.2?0:t<.8?tone(55,t-.2):tone(59,t-.8));compare(x);assert.equal(x.f.accepted,1);assert(x.newEvents.some(e=>e.types.includes('pitch-change')&&e.timeBasis==='observation-only'));assert.equal(x.f.changes,1);assert(x.f.events.filter(e=>e.kind==='change').every(e=>e.delta===null));});
await check('low B-like range hammer and pull contribute change evidence',()=>{for(const [a,b] of [[31,35],[110,98]]){const x=stream(t=>t<.2?0:t<.9?tone(a,t-.2):tone(b,t-.9));compare(x);assert.equal(x.f.accepted,1);assert(x.newEvents.some(e=>e.producer==='pitch-assist'));}});
await check('sustained low tones do not generate pitch changes or repeated primary onsets',()=>{for(const hz of [17,31,55,110]){let x=stream(t=>t<.2?0:tone(hz,t-.2));compare(x);assert.equal(x.f.accepted,1);assert(!x.newEvents.some(e=>e.producer==='pitch-assist'));}});
await check('slide response is provisional, not repeated note-on counts',()=>{const x=stream(t=>t<.2?0:t<.8?tone(55,t-.2):t<1.2?.08*Math.sin(2*Math.PI*(55*(t-.8)+50*(t-.8)**2)):tone(95,t-1.2));compare(x);assert.equal(x.f.accepted,1);assert(x.f.changes>=1&&x.f.changes<=2);});
await check('vibrato and octave/harmonic switch do not create scored pitch-only events',()=>{for(const fn of [t=>t<.2?0:.08*Math.sin(2*Math.PI*(55*(t-.2)-.12*Math.cos(2*Math.PI*5*(t-.2)))),t=>t<.2?0:t<.8?tone(55,t-.2):tone(110,t-.8)]){const x=stream(fn);compare(x);assert(x.f.accepted<=x.stableEvents.filter(primary).length);assert(x.newEvents.filter(e=>e.producer==='pitch-assist').every(e=>e.timeBasis==='observation-only'));}});
await check('fast same-note attacks and unpitched percussion remain independent of pitch',()=>{const x=stream(t=>t<.2?0:(t-.2)%.04<.011?tone(90,t,.1):0,1);compare(x);assert.equal(x.f.accepted,20);const y=stream((t,i)=>t>.2&&t<.204||t>.5&&t<.504?noise(i)*.2:0,1);compare(y);assert(y.f.accepted>=2);});
await check('optional automatic sensitivity never increases past user value and freezes on active signal',()=>{const d=new RecoveryDetector(rate,{sensitivity:25,profile:'bass',autoSensitivity:true});for(let i=0;i<rate;i+=960){d.push(i,Float32Array.from({length:960},(_,j)=>noise(i+j)*.001));assert(d.effective<=25);}let last=d.effective;for(let i=rate;i<rate*1.5;i+=960){d.push(i,Float32Array.from({length:960},(_,j)=>tone(55,(i+j)/rate)));assert(d.effective<=25);}assert(Math.abs(d.effective-last)<=1);});
await check('new primary after gap keeps IDs, discards old candidate and pitch state',()=>{const d=new RecoveryDetector(rate,{sensitivity:25});let a=Float32Array.from({length:960},(_,i)=>tone(55,i/rate));d.push(0,a);const id=d.sequence;assert(id>0);assert(!d.push(0,a));assert(d.push(9600,new Float32Array(960)));assert.equal(d.gaps,1);assert.equal(d.segment,1);assert.equal(d.candidates.length,0);d.push(10560,a);assert(d.sequence>id);});
await check('profile and mask controls, custom none and drums do not create pitch events',()=>{for(const cfg of [{profile:'custom',mask:0},{profile:'drums'}]){const x=stream(t=>t<.2?0:t<.8?tone(55,t-.2):tone(59,t-.8),2,cfg);compare(x);assert(!x.newEvents.some(e=>e.producer==='pitch-assist'));if(cfg.mask===0)assert.equal(x.f.accepted,0);}});
await check('rate and memory limits at 44.1, 96 kHz; pitch errors fall back to stable detector',()=>{for(const r of [44100,96000]){const x=stream(t=>t<.2?0:tone(55,t),1.5,{},Math.round(r*.02),r);compare(x);assert.equal(x.f.accepted,1);assert(x.d.pitch.size<=x.d.pitch.ring.length);assert(x.d.candidates.length<=48);}const d=new RecoveryDetector(rate,{sensitivity:25});d.pitch.push=()=>{throw Error('test fault');};d.push(0,Float32Array.from({length:960},(_,i)=>tone(55,i/rate)));assert(d.pitchFault);assert(d.candidates.some(primary));});
await check('migration resets prior automatic sensitivity only; explicit newer preference persists',()=>{let m=new Map(),s={getItem:k=>m.get(k),setItem:(k,v)=>m.set(k,v)};s.setItem(SETTINGS_KEY,JSON.stringify({version:1,settings:{sensitivity:25,autoSensitivity:true,offVolume:42,aec:true,profile:'bass'}}));let a=loadSettings(s);assert.equal(a.settings.sensitivity,25);assert.equal(a.settings.autoSensitivity,false);assert.equal(a.settings.offVolume,42);assert.equal(a.settings.aec,true);assert.equal(a.settings.profile,'bass');assert(a.warning.includes('復旧'));assert(saveSettings(s,{...a.settings,autoSensitivity:true}));assert.equal(loadSettings(s).settings.autoSensitivity,true);assert.equal(validateSettings({sensitivity:25}).autoSensitivity,false);});
console.log(count+' recovery tests passed');
