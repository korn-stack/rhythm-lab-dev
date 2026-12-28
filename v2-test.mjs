import assert from 'node:assert/strict';
import {PerformanceDetector} from './performance-detector.js';
import {RecoveryDetector} from './recovery.js';
import {RhythmFusion} from './rhythm.js';
import {InputFrames} from './capture.js';
import {OperationNoise,operationEvidence,incidentalEvidence} from './operation-noise.js';
import {AudioEngine,DEFAULTS} from './audio.js';
import fs from 'node:fs';
const rate=48000,tone=(f,t,a=.08)=>a*Math.sin(2*Math.PI*f*t),noise=i=>((i*16807%1999)/999-1);
let count=0;
function check(name,fn){fn();count++;console.log('PASS '+name);}
function run(fn,{seconds=2,profile='bass',sensitivity=25,ops=[],rate=48000,packet=Math.round(rate*.02),mask=31}={}){
  const opts={profile,sensitivity,mask},d=new PerformanceDetector(rate,opts),old=new RecoveryDetector(rate,opts),f=new RhythmFusion({originMs:0,stepMs:125,mode:'guided'}),b=new RhythmFusion(),frames=new InputFrames(rate),touch=new OperationNoise();
  for(const t of ops)touch.mark(t);
  let last=0,oldLast=0,id=0,pending=[],events=[];
  function flush(final=false){pending.sort((a,b)=>a.frame-b.frame||a.id-b.id);while(pending.length&&(final||frames.next>=pending[0].frame+rate*.045)){const e=pending.shift();let v=operationEvidence(e,frames,touch,rate);if(v.kind==='none')v=incidentalEvidence(e,frames,rate,profile);f.ingest({...e,id:++id},v);events.push({e,v});}}
  for(let i=0;i<seconds*rate;i+=packet){
    const a=Float32Array.from({length:Math.min(packet,Math.round(seconds*rate)-i)},(_,j)=>fn((i+j)/rate,i+j));assert(frames.accept(i,a));assert(d.push(i,a));old.push(i,a);
    for(const e of d.candidates)if(e.id>last){last=e.id;pending.push(e);}
    for(const e of old.candidates)if(e.id>oldLast){oldLast=e.id;b.ingest(e);}
    flush();
  }
  flush(true);return {d,f,b,events};
}
function overlap(ms){return t=>{if(t<.2)return 0;const x=t-.2,step=ms/1000,k=Math.floor(x/step);if(k>=12)return 0;const y=x-k*step;return .035*Math.sin(2*Math.PI*55*x)+.09*Math.exp(-y/.020)*Math.sin(2*Math.PI*55*x)+.035*Math.exp(-y/.008)*Math.sin(2*Math.PI*1200*y);};}
check('manual ambient at 25 remains silent; both profiles',()=>{for(const profile of ['auto','bass']){const x=run((t,i)=>noise(i)*(t>.5&&t%.17<.015?.00085:.00010),{seconds:3,profile});assert.equal(x.f.accepted,0);assert.equal(x.f.changes,0);}});
check('floor-style quiet tone and surrounding noise remains detected',()=>{const x=run((t,i)=>noise(i)*.00055+(t>.5&&t<1?tone(55,t,.002):0));assert.equal(x.f.accepted,1);});
check('six sustained pure tones including extended bass and higher register',()=>{for(const hz of [17,31,55,110,330,700]){const x=run(t=>t<.2?0:tone(hz,t-.2));assert.equal(x.f.accepted,1,hz);}});
check('overlapping decaying same-note attacks 125,100,83,63ms improve or retain recovery count',()=>{for(const ms of [125,100,83,63]){const x=run(overlap(ms));console.log('  '+ms+'ms baseline/new',x.b.accepted,x.f.accepted);assert.equal(x.f.accepted,12);assert(x.f.accepted>=x.b.accepted);}});
check('RL-E02-01: faster tonal reattacks at 35ms, no loss at 50ms',()=>{
 const make=(hz,ms)=>t=>{if(t<.2)return 0;const x=t-.2,step=ms/1000,k=Math.floor(x/step),y=x-k*step;if(k>=12)return 0;return .035*Math.sin(2*Math.PI*hz*x)+.09*Math.exp(-y/.020)*Math.sin(2*Math.PI*hz*x)+.035*Math.exp(-y/.008)*Math.sin(2*Math.PI*1200*y);};
 for(const [hz,min] of [[41,7],[55,9],[82,11],[110,11]]){assert.equal(run(make(hz,50)).f.accepted,12);const x=run(make(hz,35));assert(x.f.accepted>=min&&x.f.accepted<=12);console.log('  '+hz+'Hz @35ms: '+x.f.accepted);}
});
check('RL-E02-01: rough bursts do not gain fast-path acceptance; whistle and bass steady input',()=>{
 for(const [freq,max] of [[31,3],[55,2],[110,1],[1100,1]]){const x=run((t,i)=>{const q=t-.2;if(q<0)return 0;return .08*Math.sin(2*Math.PI*freq*q)+(q>.3&&q%.13<.007?.16*noise(i):0);},{seconds:1.6,profile:'auto'});assert(x.f.accepted<=max, ''+freq+': '+x.f.accepted);}
 for(const profile of ['auto','whistle']){const x=run(t=>{const q=t-.2;if(q<0)return 0;const k=Math.floor(q/.035);return k<12&&q%.035<.0273?.08*Math.sin(2*Math.PI*1100*q):0;},{profile});assert.equal(x.f.accepted,12);}
});
check('short independent 40ms attacks stay independent',()=>{const x=run(t=>t<.2?0:(t-.2)%.04<.011?tone(90,t,.1):0,{seconds:1});assert.equal(x.f.accepted,20);});
check('hammer, pull and low step count once without false precise rhythm timestamp',()=>{for(const [a,b] of [[55,59],[110,98],[31,35]]){const x=run(t=>t<.2?0:t<.8?tone(a,t-.2):tone(b,t-.8));assert.equal(x.f.accepted,2);assert.equal(x.f.untimed,1);assert.equal(x.f.snapshot().samples,1);}});
check('phase-continuous 125ms legato sequence and faster provisional coverage',()=>{for(const ms of [125,100,83]){const freqs=[55,61.735,55,65.406,55,61.735];let phase=0;const x=run(t=>{if(t<.2)return 0;const i=Math.min(freqs.length-1,Math.floor((t-.2)/(ms/1000)));phase+=2*Math.PI*freqs[i]/rate;return .07*Math.sin(phase);},{seconds:1.8});console.log('  legato '+ms+'ms counted/provisional',x.f.accepted,x.f.changes);assert(x.f.accepted<=6&&x.f.accepted+x.f.changes>=5);if(ms===125)assert.equal(x.f.accepted,6);}});
check('slide remains one attack and at least one provisional change',()=>{const x=run(t=>t<.2?0:t<.8?tone(55,t-.2):t<1.2?.08*Math.sin(2*Math.PI*(55*(t-.8)+50*(t-.8)**2)):tone(95,t-1.2));assert.equal(x.f.accepted,1);assert(x.f.changes>=1&&x.f.changes<=3);});
check('vibrato and octave-like swap do not become repeated counted notes',()=>{for(const fn of [t=>t<.2?0:.08*Math.sin(2*Math.PI*(55*(t-.2)-.12*Math.cos(2*Math.PI*5*(t-.2)))),t=>t<.2?0:t<.8?tone(55,t-.2):tone(110,t-.8)]){const x=run(fn);assert(x.f.accepted<=x.b.accepted);}});
const tap=(t,i,at=.5)=>t>=at&&t<at+.007?.12*noise(i)*Math.exp(-(t-at)/.002):0;
check('touch-only impulse does not count; identical unmarked percussive note still counts',()=>{const a=run((t,i)=>tap(t,i),{ops:[500]});const b=run((t,i)=>tap(t,i));assert.equal(a.f.accepted,0);assert(a.f.operations+a.f.ambiguous>=1);assert.equal(b.f.accepted,1);});
check('touch plus independently sustained bass remains detected',()=>{const x=run((t,i)=>tap(t,i)+(t>=.5&&t<1?tone(55,t-.5,.08):0),{ops:[500]});assert.equal(x.f.accepted,1);});
check('multiple touches during silence; no blanket suppression of later play',()=>{const x=run((t,i)=>tap(t,i,.4)+tap(t,i,.65)+tap(t,i,.9)+(t>=1.2?tone(55,t-1.2):0),{ops:[400,650,900]});assert.equal(x.f.accepted,1);assert(x.f.operations+x.f.ambiguous>=3);});
check('secondary rough burst in existing sustain classified as uncertain',()=>{const r=new InputFrames(rate);let a=Float32Array.from({length:5760},(_,i)=>tone(55,i/rate,.025)+(i>=2400&&i<2640?.3*noise(i):0));r.accept(0,a);const q=incidentalEvidence({frame:2400,types:['transient']},r,rate);assert.equal(q.kind,'incidental-mixed');});
check('RL-E06: mixed rough burst remains a candidate; drums and separate tonal attack preserved',()=>{
 const r=new InputFrames(rate);const f=2400;
 const a=Float32Array.from({length:5760},(_,i)=>tone(55,i/rate,.025)+(i>=f&&i<f+240?.3*noise(i):0));r.accept(0,a);
 const e={frame:f,timeMs:50,types:['attack','transient']};
 assert.equal(incidentalEvidence(e,r,rate,'bass').kind,'incidental-mixed');
 assert.equal(incidentalEvidence(e,r,rate,'auto').kind,'incidental-mixed');
 assert.equal(incidentalEvidence(e,r,rate,'drums').kind,'none');
 assert.equal(incidentalEvidence({...e,types:['attack','transient','reattack']},r,rate,'bass').kind,'none');
 const o=new OperationNoise();o.mark(50);assert.equal(operationEvidence(e,r,o,rate).kind,'operation-like');
 const b=new InputFrames(rate);b.accept(0,Float32Array.from({length:5760},(_,i)=>tone(55,i/rate,.025)+(i>=f?tone(110,i/rate,.18):0)));
 assert.equal(operationEvidence(e,b,o,rate).kind,'none');assert.equal(incidentalEvidence(e,b,rate,'bass').kind,'none');
});
check('RL-E06: retained candidate reasons and timing, bounded history, no UI noise counts',()=>{
 const f=new RhythmFusion();for(let i=1;i<=80;i++)f.ingest({id:i,timeMs:30*i,types:['attack'],segment:0,producer:'stable',timeBasis:'hop-estimate'},i%2?{kind:'operation-like'}:{kind:'incidental-mixed'});
 const r=f.snapshot();assert.equal(r.accepted,0);assert.equal(r.operations,40);assert.equal(r.ambiguous,40);assert.equal(r.candidateHistory.length,64);assert.equal(r.candidateHistory[0].id,17);assert.equal(r.candidateHistory.at(-1).evidence.kind,'incidental-mixed');assert.equal(r.candidateHistory.at(-1).timeBasis,'hop-estimate');
 const app=fs.readFileSync('app.js','utf8');assert(!app.includes('r.ambiguous'));assert(!app.includes('r.operations'));assert(app.includes("const label={onset:'発音',change:'変化候補'}"));
});
check('change candidate and excluded operation do not break unrelated onset interval',()=>{const f=new RhythmFusion();for(const [id,time,types,e] of [[1,100,['attack'],{}],[2,160,['pitch-change'],{}],[3,175,['attack'],{kind:'operation-like'}],[4,225,['attack'],{}]])f.ingest({id,timeMs:time,types,segment:0},e);assert.equal(f.accepted,2);assert.equal(f.snapshot().interval,125);});
check('custom disabled, alternate rates, bounded history and recovery fallback',()=>{assert.equal(run(t=>tone(110,t),{profile:'custom',mask:0}).f.accepted,0);for(const rate of [44100,96000])assert.equal(run(t=>t<.2?0:tone(55,t),{rate}).f.accepted,1);const d=new PerformanceDetector(rate,{sensitivity:25});d.fast.push=()=>{throw Error('test');};assert(d.push(0,Float32Array.from({length:960},(_,i)=>tone(55,i/rate))));assert(d.fault);assert(d.candidates.some(e=>e.producer==='stable'));assert(d.candidates.length<=64);});
check('settings and gap reset; bounded operation timestamps',()=>{const d=new PerformanceDetector(rate,{sensitivity:25});d.push(0,new Float32Array(960));d.push(2000,new Float32Array(960));assert.equal(d.gaps,1);d.configure({sensitivity:25,autoSensitivity:false,profile:'bass'});assert.equal(d.stable.sensitivity,25);assert.equal(DEFAULTS.autoSensitivity,false);const o=new OperationNoise();for(let i=0;i<100;i++)o.mark(i);assert.equal(o.times.length,48);o.clear();assert(!o.near(90));});
check('DOM IDs unique and present; fixed layout and passive touch listeners',()=>{const html=fs.readFileSync('index.html','utf8'),app=fs.readFileSync('app.js','utf8'),css=fs.readFileSync('style.css','utf8'),ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(x=>x[1]);assert.equal(ids.length,new Set(ids).size);for(const m of app.matchAll(/\$\('([^']+)'\)/g))assert(ids.includes(m[1]),m[1]);assert(html.includes('RL-E02-01 Ver.1.0'));assert(css.includes('.inputMetrics>div'));assert(app.includes('capture:true,passive:true'));});
check('RL-E05-01 fixed mic dock reserves bottom space and keeps original toggle',()=>{
 const html=fs.readFileSync('index.html','utf8'),css=fs.readFileSync('style.css','utf8'),app=fs.readFileSync('app.js','utf8');
 assert.match(html,/<footer class="mic-dock"[^>]*>.*id="micQuick".*<\/footer>/);
 assert.equal((html.match(/id="micQuick"/g)||[]).length,1);
 assert(!html.slice(html.indexOf('<header>'),html.indexOf('</header>')).includes('micQuick'));
 assert.match(css,/\.mic-dock\{position:fixed;[^}]*bottom:0/);
 assert.match(css,/padding-bottom:calc\(40px \+ var\(--mic-dock-height\) \+ env\(safe-area-inset-bottom,0px\)\)/);
 assert.match(css,/#micQuick\{[^}]*height:52px/);
 assert(css.includes('#micQuick[data-active="true"]'));assert(html.includes('aria-pressed="false"'));
 assert(app.includes("setAttribute('aria-pressed',String(j?.phase==='running'))"));
 assert(app.includes("if(engine.mic)void session.manualMicStop().then(()=>text('status','マイクを停止しました。'));else void engine.startMic();"));
});
// Exercise the production audio integration, timestamp conversion and pending evidence.
{
 let node,now=1000;class Node{constructor(){node=this;this.port={postMessage(){},close(){}};}connect(){}disconnect(){}}
 class AC{constructor(){this.state='running';this.currentTime=1;this.sampleRate=rate;this.audioWorklet={addModule:async()=>{}};this.destination={};}createGain(){return {gain:{setValueAtTime(){}},connect(){},disconnect(){}};}createAnalyser(){return {fftSize:8192,getFloatTimeDomainData:a=>a.fill(0),disconnect(){}};}createMediaStreamSource(){return {connect(){},disconnect(){}};}async close(){this.state='closed';}}
 const track={stop(){},getSettings:()=>({echoCancellation:false,noiseSuppression:false,autoGainControl:false})};
 const env={AudioContext:AC,AudioWorkletNode:Node,isSecureContext:true,performance:{now:()=>now,timeOrigin:1700000000000},navigator:{mediaDevices:{getUserMedia:async()=>({getAudioTracks:()=>[track],getTracks:()=>[track]})}},document:{hidden:false}};
 const e=new AudioEngine({env});e.setSettings({...DEFAULTS,sensitivity:25,profile:'bass'});await e.startMic();await new Promise(r=>setImmediate(r));e.beginRhythm();
 for(let i=0;i<rate;i+=960){now=1000+i/rate*1000;e.mic.audio.currentTime=now/1000;if(i===rate*.4)e.markOperation(env.performance.timeOrigin+now);
 e.mic.audio.currentTime+=.02;node.port.onmessage({data:{start:rate+i,buffer:Float32Array.from({length:960},(_,j)=>tap((i+j)/rate,i+j,.4)+((i+j)/rate>=.7?tone(55,(i+j)/rate-.7):0)).buffer}});}
 assert.equal(e.readInput().rhythm.accepted,1);assert(e.readInput().rhythm.operations+e.readInput().rhythm.ambiguous>=1);await e.stopMic();assert.equal(e.lastRhythm.accepted,1);
 count++;console.log('PASS production touch timestamp, candidate queue, valid note and stop summary');
}
console.log(count+' V2 tests passed');
