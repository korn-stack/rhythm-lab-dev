import assert from 'node:assert/strict';
import {AudioEngine,PracticeClock,validateSettings,loadSettings,saveSettings,SETTINGS_KEY} from './audio.js';
import {metroVolumeLevel,rhythmNewStats,rhythmRegister,rhythmMarkUncertain,rhythmFinalizeTo,rhythmSummary,rhythmSignal,rhythmDetector,rhythmDetect} from './core.js';
let pass=0;function check(name,fn){return Promise.resolve().then(fn).then(()=>{console.log('PASS '+name);pass++;});}
let contexts=[],tracks=[],pending=null,deny=false,now=0;
const param=()=>({value:0,setValueAtTime(v){this.value=v;},linearRampToValueAtTime(v){this.value=v;},cancelScheduledValues(){}});
class AC{
 constructor(){this.state='running';this.currentTime=0;this.sampleRate=48000;this.destination={};contexts.push(this);}
 createGain(){return {gain:param(),connect(){},disconnect(){}};}
 createOscillator(){return {frequency:param(),connect(){},disconnect(){},start(){},stop(){}};}
 createAnalyser(){return {fftSize:8192,connect(){},disconnect(){},getFloatTimeDomainData(a){a.fill(.001);}};}
 createMediaStreamSource(){return {connect(){},disconnect(){}};}
 async close(){this.state='closed';} async resume(){this.state='running';}
}
function stream(aec=false){const t={stopped:false,stop(){this.stopped=true;},addEventListener(){},getSettings(){return {echoCancellation:aec};}};tracks.push(t);return {getTracks:()=>[t],getAudioTracks:()=>[t]};}
const env={AudioContext:AC,isSecureContext:true,performance:{now:()=>now},document:{hidden:false},navigator:{audioSession:{type:'auto'},mediaDevices:{getUserMedia:async ({audio})=>{if(deny)throw Error('denied');if(pending)return pending;return stream(audio.echoCancellation);}}}};
const e=new AudioEngine({env});
await check('settings validate bounds and defaults',()=>{let s=validateSettings({bpm:999,beats:0,onVolume:100,offVolume:-5,aec:true});assert.equal(s.bpm,120);assert.equal(s.beats,4);assert.equal(s.onVolume,100);assert.equal(s.offVolume,1);assert.equal(s.aec,true);});
await check('settings namespace and independent profiles',()=>{const map=new Map([['whistle-lab-dev','untouched']]);const st={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};assert(saveSettings(st,{onVolume:82,offVolume:22}));assert.equal(loadSettings(st).settings.onVolume,82);assert.equal(loadSettings(st).settings.offVolume,22);assert.equal(map.get('whistle-lab-dev'),'untouched');assert(map.has(SETTINGS_KEY));});
await check('storage exceptions safe',()=>{const st={getItem(){throw Error();},setItem(){throw Error();}};assert.equal(loadSettings(st).settings.offVolume,1);assert.equal(saveSettings(st,{}),false);});
await check('volume curve bounded monotonic',()=>{assert.equal(metroVolumeLevel(0),0);assert.equal(metroVolumeLevel(100),.8);for(let i=1;i<=100;i++)assert(metroVolumeLevel(i)>=metroVolumeLevel(i-1));});
await check('metronome starts without microphone',async()=>{await e.startMetro();assert.equal(e.metro.phase,'running');assert.equal(e.mic,null);assert.equal(env.navigator.audioSession.type,'play-and-record');});
await check('shared context microphone starts and meter works',async()=>{await e.startMic();assert.equal(e.mic.phase,'running');assert.equal(e.mic.audio,e.metro.audio);assert.equal(contexts.length,1);assert(Math.abs(e.readInput().db+60)<.01);});
await check('live volume mute/restore leaves clock unchanged',()=>{let j=e.metro,origin=j.origin;e.setSettings({...e.settings,offVolume:0});assert.equal(j.volumeRamp.to,0);e.setSettings({...e.settings,offVolume:80});assert(j.volumeRamp.to>0);assert.equal(j.origin,origin);});
await check('stop metro preserves mic and context',async()=>{let c=e.mic.audio;await e.stopMetro();assert.equal(e.metro,null);assert.equal(c.state,'running');assert.equal(e.mic.phase,'running');});
await check('stop last owner closes context, stops track',async()=>{let c=e.mic.audio;await e.stopMic();assert.equal(c.state,'closed');assert(tracks.at(-1).stopped);assert.equal(env.navigator.audioSession.type,'auto');});
await check('AEC true with attenuation and separate profile',async()=>{e.setSettings({...e.settings,aec:true,onVolume:80,offVolume:20,correction:50});await e.startMetro();let j=e.metro;assert.equal(j.volumeRamp.to,metroVolumeLevel(80));await e.startMic();assert.equal(e.mic.actual,true);assert.equal(j.volumeRamp.to,metroVolumeLevel(80)*.5);await e.stopMic();assert.equal(j.volumeRamp.to,metroVolumeLevel(80));await e.stopMetro();});
await check('cancel during permission request cleans late stream',async()=>{let resolve;pending=new Promise(r=>resolve=r);const p=e.startMic();await Promise.resolve();await Promise.resolve();await e.stopMic();const s=stream();resolve(s);await p;pending=null;assert.equal(e.mic,null);assert(s.getTracks()[0].stopped);});
await check('denied microphone leaves no context',async()=>{deny=true;await e.startMic();deny=false;assert.equal(e.mic,null);assert.equal(e.group,null);});
await check('visual mode no audio context',async()=>{e.setSettings({...e.settings,sound:'visual',bpm:120});let count=contexts.length;await e.startMetro();assert.equal(contexts.length,count);now=500;assert.equal(e.beat().beat,2);await e.stopAll();assert.equal(e.metro,null);});
await check('simultaneous stop closes context and tracks',async()=>{e.setSettings({...e.settings,sound:'clear'});await e.startMic();await e.startMetro();await e.stopAll();assert.equal(e.mic,null);assert.equal(e.metro,null);assert.equal(e.group,null);});
await check('timer pause/resume/reset',()=>{now=0;const c=new PracticeClock(()=>now);c.start();now=500;c.pause();now=1000;assert.equal(c.elapsed(),500);c.start();now=1500;assert.equal(c.elapsed(),1000);c.reset();assert.equal(c.elapsed(),0);});
await check('original score keeps ambiguous slot unscored',()=>{const s=rhythmNewStats(),cfg={step:500,tolerance:50};rhythmRegister(s,cfg,5);rhythmMarkUncertain(s,cfg,500);rhythmFinalizeTo(s,cfg,800);assert.equal(s.hits,1);assert.equal(s.uncertain,1);assert.equal(s.targets,1);assert.equal(rhythmSummary(s).score,100);});
await check('original tonal detector synthetic 1kHz vs silence',()=>{const w=new Float32Array(8192);for(let i=0;i<w.length;i++)w[i]=.1*Math.sin(2*Math.PI*1000*i/48000);const s=rhythmSignal(w,48000,200,12000,-65,-72);assert(s.tonal);assert(Math.abs(s.frequency-1000)<100);const det=rhythmDetector();assert.equal(rhythmDetect(det,s,0,-65),null);assert.notEqual(rhythmDetect(det,s,5,-65),null);w.fill(0);assert(!rhythmSignal(w,48000,200,12000,-65,-72).tonal);});
console.log(pass+' tests passed');
