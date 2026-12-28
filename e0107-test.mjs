import assert from 'node:assert/strict';
import {AudioEngine,DEFAULTS,PracticeClock} from './audio.js';
import {PracticeSession} from './practice.js';
const rate=48000;let node,now=1000,requests=0,stops=0;
const param=()=>({value:0,setValueAtTime(v){this.value=v;},linearRampToValueAtTime(v){this.value=v;},cancelScheduledValues(){}});
class Node{constructor(){node=this;this.port={postMessage(){},close(){}};}connect(){}disconnect(){}}
class AC{constructor(){this.state='running';this.currentTime=1;this.sampleRate=rate;this.audioWorklet={addModule:async()=>{}};this.destination={};}createGain(){return {gain:param(),connect(){},disconnect(){}};}createOscillator(){return {frequency:param(),connect(){},disconnect(){},start(){},stop(){}};}createAnalyser(){return {fftSize:8192,getFloatTimeDomainData:a=>a.fill(0),disconnect(){}};}createMediaStreamSource(){return {connect(){},disconnect(){}};}async close(){this.state='closed';}}
const track={stop(){stops++;},getSettings:()=>({echoCancellation:false,noiseSuppression:false,autoGainControl:false})};
const env={AudioContext:AC,AudioWorkletNode:Node,isSecureContext:true,performance:{now:()=>now,timeOrigin:1700000000000},navigator:{mediaDevices:{getUserMedia:async()=>{requests++;return {getAudioTracks:()=>[track],getTracks:()=>[track]};}}},document:{hidden:false}};
const e=new AudioEngine({env});e.setSettings({...DEFAULTS,sensitivity:25,profile:'bass'});const s=new PracticeSession(e),clock=new PracticeClock(()=>now);
assert.equal(e.resetRhythm(),false);
assert(await s.start('visual'));await new Promise(r=>setImmediate(r));clock.start();
const j=e.mic,m=e.metro,det=j.detectors,stream=j.stream,origin=j.rhythm.originMs,step=j.rhythm.stepMs,settings=e.settings,owner=e.group;
let frame=rate;
const send=(end,kind='silence')=>{while(frame<end){const n=Math.min(960,end-frame),start=frame;frame+=n;now=Math.max(now,frame/rate*1000);j.audio.currentTime=now/1000;const a=Float32Array.from({length:n},(_,i)=>kind==='tone'?.08*Math.sin(2*Math.PI*55*(start+i)/rate):0);node.port.onmessage({data:{start,buffer:a.buffer}});}};
send(rate*1.3);send(rate*1.6,'tone');send(rate*1.8);
assert.equal(j.rhythm.accepted,1);
assert.equal(e.readRhythmLive().accepted,1);
assert(j.rhythm.candidateHistory.length);
console.log('PASS actual onset before reset');
send(rate*1.82,'tone'); // pending attack near reset
now=1860;j.audio.currentTime=1.86;
const clockBefore=clock.elapsed(),beatBefore=e.beat();assert(e.resetRhythm());assert.equal(j.rhythm.accepted,0);assert.equal(e.readRhythmLive().accepted,0);assert.equal(j.rhythm.changes,0);assert.equal(j.rhythm.events.length,0);assert.equal(j.rhythm.candidateHistory.length,0);assert.equal(j.rhythm.snapshot().offset,null);assert.equal(j.rhythm.snapshot().interval,null);assert.equal(j.pending.length,0);
assert.equal(e.mic,j);assert.equal(e.metro,m);assert.equal(j.detectors,det);assert.equal(j.stream,stream);assert.equal(e.group,owner);assert.equal(j.rhythm.originMs,origin);assert.equal(j.rhythm.stepMs,step);assert.equal(j.rhythm.mode,'visual');assert.equal(e.settings,settings);assert.equal(s.phase,'running');assert.equal(clock.elapsed(),clockBefore);assert.deepEqual(e.beat(),beatBefore);assert.equal(requests,1);assert.equal(stops,0);
console.log('PASS reset clears measurement and preserves microphone, grid, session, settings and timer');
send(rate*1.86,'tone');send(rate*2.1);
assert.equal(j.rhythm.accepted,0,'old packet or held sound must not repopulate reset result');
send(rate*2.3,'tone');send(rate*2.5);
assert.equal(j.rhythm.accepted,1);assert(j.rhythm.events.every(x=>x.timeMs>=1860));assert.equal(j.rhythm.snapshot().interval,null);assert(Number.isFinite(j.rhythm.snapshot().offset));
console.log('PASS pre-reset queued packet excluded and next onset counted on original beat grid');
assert(e.resetRhythm());assert(e.resetRhythm());assert.equal(j.rhythm.accepted,0);await s.stop();assert.equal(e.lastRhythm.accepted,0);
console.log('PASS repeated reset and stop do not restore old results');
assert(e.resetRhythm());assert.equal(e.lastRhythm.accepted,0);assert.equal(e.lastRhythm.mode,'visual');assert.equal(e.mic,null);assert.equal(requests,1);
console.log('PASS stopped measurement can be reset without starting microphone');
