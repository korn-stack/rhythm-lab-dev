import {metroVolumeLevel, initVolumeBus, rampVolumeBus, metroClick, metroClickFrequency} from './core.js';
import {InputFrames} from './capture.js?v=RLS3V1V11';
import {PerformanceDetector,PROFILE_NAMES} from './performance-detector.js?v=RLE0202V10';
import {OperationNoise,operationEvidence,incidentalEvidence} from './operation-noise.js?v=RLE06V10';
import {RhythmFusion,clickEvidence} from './rhythm.js?v=RLE06V10';
export const SETTINGS_KEY='rhythm-lab-dev:settings:v1';
export const DEFAULTS=Object.freeze({bpm:120,beats:4,unit:4,sub:1,sound:'clear',offVolume:1,onVolume:1,correction:100,aec:false,sensitivity:50,micMode:'needed',mode:'metro',profile:'auto',detectorMask:31,autoSensitivity:false,recoveryRevision:1});
const integer=(v,a,b)=>Number.isInteger(v)&&v>=a&&v<=b;
export function validateSettings(raw){
  const d={...DEFAULTS};
  if(!raw||typeof raw!=='object')return d;
  for(const [k,a,b] of [['bpm',20,300],['beats',1,12],['offVolume',0,100],['onVolume',0,100],['correction',25,100],['sensitivity',0,100],['detectorMask',0,31]])if(integer(raw[k],a,b))d[k]=raw[k];
  if([2,4,8].includes(raw.unit))d.unit=raw.unit;
  if([1,2,3,4].includes(raw.sub))d.sub=raw.sub;
  if(['click','wood','beep','clear','visual'].includes(raw.sound))d.sound=raw.sound;
  if(Object.hasOwn(PROFILE_NAMES,raw.profile))d.profile=raw.profile;
  if(typeof raw.aec==='boolean')d.aec=raw.aec;
  if(typeof raw.autoSensitivity==='boolean')d.autoSensitivity=raw.autoSensitivity;
  if(['needed','startup','manual'].includes(raw.micMode))d.micMode=raw.micMode;
  if(['metro','visual','guided','free'].includes(raw.mode))d.mode=raw.mode;
  return d;
}
export function loadSettings(storage){try{const raw=JSON.parse(storage.getItem(SETTINGS_KEY));const settings=validateSettings(raw?.version===1?raw.settings:null);const migrate=raw?.version===1&&raw.settings?.recoveryRevision!==1;if(migrate)settings.autoSensitivity=false;return {settings,warning:raw&&raw.version!==1?'設定形式が不明。初期値を使用。':migrate?'安定性復旧のため自動感度をOFFにしました。感度の値は維持しています。':''};}catch{return {settings:{...DEFAULTS},warning:'設定を読み込めません。初期値を使用。'};}}
export function saveSettings(storage,settings){try{storage.setItem(SETTINGS_KEY,JSON.stringify({version:1,settings:validateSettings(settings)}));return true;}catch{return false;}}
const timeout=(promise,ms=5000)=>{let timer;return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('音声処理タイムアウト')),ms);})]).finally(()=>clearTimeout(timer));};
export class AudioEngine{
  constructor({env=globalThis,onChange=()=>{},onError=()=>{}}={}){
    this.env=env;this.onChange=onChange;this.onError=onError;this.group=null;this.mic=null;this.metro=null;this.closing=null;this.fault=false;this.settings={...DEFAULTS};this.captureModules=new WeakMap();this.captureSequence=0;this.lastRhythm=null;
  }
  notify(){this.onChange();}
  route(type){try{if(this.env.navigator.audioSession)this.env.navigator.audioSession.type=type;}catch{}}
  acquire(job){
    if(this.closing||this.fault)throw Error('音声終了処理中または異常状態です。');
    if(!this.group){
      const AC=this.env.AudioContext||this.env.webkitAudioContext;if(!AC)throw Error('Web Audio非対応');
      // Preserve explicit duplex routing verified by Whistle Lab.
      this.route('play-and-record');
      let c;try{c=new AC();}catch(e){this.route('auto');throw e;}
      const g=this.group={c,owners:new Set(),ready:null};
      g.onRoute=()=>{if(this.group===g&&[this.mic,this.metro].some(j=>j?.phase==='running')){void this.stopAll();this.onError('音声接続が変化したため停止しました。再開してください。');}};
      try{this.env.navigator.mediaDevices?.addEventListener?.('devicechange',g.onRoute);}catch{}
      g.onInterrupt=()=>{if(this.group===g&&this.env.navigator.audioSession?.state==='interrupted'){void this.stopAll();this.onError('音声が中断されました。再開してください。');}};
      try{this.env.navigator.audioSession?.addEventListener?.('statechange',g.onInterrupt);}catch{}
      g.ready=c.state==='running'?Promise.resolve():timeout(c.resume());
      c.addEventListener?.('statechange',()=>{if(this.group===g&&['interrupted','closed','suspended'].includes(c.state)&&[this.mic,this.metro].some(j=>j?.phase==='running'&&j.audio===c)){void this.stopAll();this.onError('音声処理が中断されました。');}});
    }
    const g=this.group;g.owners.add(job);job.group=g;job.audio=g.c;return g.ready;
  }
  async release(job){
    const g=job.group;if(!g)return;job.group=null;g.owners.delete(job);
    if(g!==this.group||g.owners.size)return;
    this.group=null;
    try{this.env.navigator.mediaDevices?.removeEventListener?.('devicechange',g.onRoute);}catch{}
    try{this.env.navigator.audioSession?.removeEventListener?.('statechange',g.onInterrupt);}catch{}
    this.closing=(async()=>{try{if(g.c.state!=='closed')await timeout(g.c.close());}catch{this.fault=true;this.onError('音声終了エラー。ページを再読み込みしてください。');}finally{this.route('auto');}})();
    await this.closing;this.closing=null;this.notify();
  }
  level(){const s=this.settings;return metroVolumeLevel(s.aec?s.onVolume:s.offVolume)*(s.aec&&this.mic?.aecRequested?s.correction/100:1);}
  setSettings(next){this.settings=validateSettings(next);const priorSegment=this.mic?.detectors?.segment;this.mic?.detectors?.configure({profile:this.settings.profile,sensitivity:this.settings.sensitivity,mask:this.settings.detectorMask,autoSensitivity:this.settings.autoSensitivity});if(this.mic?.detectors&&this.mic.detectors.segment!==priorSegment){this.mic.pending=[];this.mic.rhythm.gap();}const j=this.metro;if(j?.phase==='running'&&j.volumeBus)try{rampVolumeBus(j,this.level());j.config.volume=this.settings.aec?this.settings.onVolume:this.settings.offVolume;for(const c of j.clicks??[])if(c.ms>=j.audio.currentTime*1000)c.audible=this.level()>0||(j.volumeRamp?.from>0&&c.ms<j.volumeRamp.end*1000);}catch(e){void this.stopMetro();this.onError(e.message);}this.notify();}
  async startMic(){
    if(this.mic||this.closing||this.fault||this.env.document?.hidden)return;
    const job=this.mic={phase:'starting',aecRequested:this.settings.aec,actual:null,stream:null,source:null,an:null,rhythm:new RhythmFusion(),lastCandidateId:0,resetFrame:null};this.lastRhythm=null;this.setSettings(this.settings);
    try{
      if(!this.env.isSecureContext||!this.env.navigator.mediaDevices?.getUserMedia)throw Error('マイクにはHTTPSが必要です。');
      await this.acquire(job);if(this.mic!==job||job.finishing)return;
      const stream=await this.env.navigator.mediaDevices.getUserMedia({audio:{echoCancellation:job.aecRequested,noiseSuppression:false,autoGainControl:false,channelCount:1},video:false});
      if(this.mic!==job||job.finishing||this.env.document?.hidden){stream.getTracks().forEach(t=>t.stop());if(this.mic===job)await this.stopMic();return;}
      job.stream=stream;if(job.audio.state!=='running')await timeout(job.audio.resume());
      if(this.mic!==job||job.finishing)return;
      if(job.audio.state!=='running')throw Error('音声処理が中断されています。');
      job.an=job.audio.createAnalyser();job.an.fftSize=8192;job.source=job.audio.createMediaStreamSource(stream);job.source.connect(job.an);
      job.wave=new Float32Array(job.an.fftSize);
      try{const actual=stream.getAudioTracks()[0]?.getSettings?.()??{};job.actual=actual.echoCancellation??null;job.inputInfo={sampleRate:actual.sampleRate??job.audio.sampleRate,channelCount:actual.channelCount??null,label:stream.getAudioTracks()[0]?.label||null};job.processing={noiseSuppression:typeof actual.noiseSuppression==='boolean'?actual.noiseSuppression:null,autoGainControl:typeof actual.autoGainControl==='boolean'?actual.autoGainControl:null};}catch{}
      stream.getAudioTracks().forEach(t=>{t.addEventListener?.('ended',()=>{if(this.mic===job)void this.stopMic();});t.addEventListener?.('mute',()=>{if(this.mic===job&&job.phase==='running'){job.rhythm?.gap();void this.stopMic();this.onError('マイク入力が中断されました。再開してください。');}});});
      job.phase='running';job.captureStatus='analyser';this.setSettings(this.settings);void this.attachCapture(job);
    }catch(e){if(this.mic===job){await this.stopMic();this.onError('マイク開始不可：'+e.message);}}
  }
  async attachCapture(job){
    const c=job.audio,Node=this.env.AudioWorkletNode;if(!Node||!c.audioWorklet?.addModule)return;
    try{
      let loading=this.captureModules.get(c);if(!loading){loading=timeout(c.audioWorklet.addModule(new URL('./capture-worklet.js?v=RL02S1V12',import.meta.url)));this.captureModules.set(c,loading);}
      await loading;if(this.mic!==job||job.finishing)return;
      const node=new Node(c,'lab-capture-v1',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]});
      job.capture=node;job.operations=new OperationNoise();job.pending=[];job.fusionId=0;job.frames=new InputFrames(c.sampleRate);job.detectors=new PerformanceDetector(c.sampleRate,{session:++this.captureSequence,profile:this.settings.profile,sensitivity:this.settings.sensitivity,mask:this.settings.detectorMask,autoSensitivity:this.settings.autoSensitivity});
      node.port.onmessage=e=>{const b=e.data?.buffer;if(!(b instanceof ArrayBuffer))return;if(this.mic!==job||job.finishing||job.capture!==node)return;
        try{const a=new Float32Array(b);if(job.frames.accept(e.data.start,a)){const priorGaps=job.detectors.gaps;job.detectors.push(e.data.start,a);
          if(job.detectors.gaps!==priorGaps){job.pending=[];job.operations.clear();job.rhythm.gap();}
          for(const event of job.detectors.candidates)if(event.id>job.lastCandidateId){job.lastCandidateId=event.id;if(job.resetFrame===null||event.frame>=job.resetFrame)job.pending.push(event);}
          job.pending.sort((a,b)=>a.frame-b.frame||a.id-b.id);this.flushCandidates(job);
        }}catch{this.detachCapture(job);this.notify();}finally{try{node.port.postMessage({recycle:b},[b]);}catch{}}};
      node.onprocessorerror=()=>{if(this.mic===job&&!job.finishing){this.detachCapture(job);this.notify();}};
      job.sink=c.createGain();job.sink.gain.setValueAtTime(0,c.currentTime);job.source.connect(node);node.connect(job.sink);job.sink.connect(c.destination);job.captureStatus='worklet';this.notify();
    }catch{if(this.mic===job&&!job.finishing){this.detachCapture(job);this.notify();}}
  }
  markOperation(timeStamp){
    const j=this.mic;if(j?.phase!=='running'||!j.operations)return;
    const perf=this.env.performance,now=perf?.now?.();
    let stamp=Number(timeStamp);if(stamp>1e12&&Number.isFinite(perf?.timeOrigin))stamp-=perf.timeOrigin;
    const correction=Number.isFinite(now)&&Number.isFinite(stamp)&&Math.abs(now-stamp)<250?stamp-now:0;
    j.operations.mark(j.audio.currentTime*1000+correction);
  }
  flushCandidates(j,final=false){
    if(!j.pending||!j.frames||!j.detectors)return;
    const rate=j.audio.sampleRate,limit=j.frames.next;
    while(j.pending.length){
      const event=j.pending[0];if(!final&&limit<event.frame+Math.ceil(rate*.045)&&j.pending.length<64)break;
      j.pending.shift();
      if(j.resetFrame!=null&&event.frame<j.resetFrame)continue;
      const clicks=this.metro?.audio===j.audio?this.metro.clicks:null;
      let e=clickEvidence(event,j.frames,clicks,rate);
      if(e.kind==='none')e=operationEvidence(event,j.frames,j.operations,rate);
      if(e.kind==='none')e=incidentalEvidence(event,j.frames,rate,this.settings.profile);
      j.rhythm.ingest({...event,id:++j.fusionId},e);
    }
  }
  detachCapture(job){const node=job.capture;if(node){try{node.port.postMessage({stop:true});node.port.onmessage=null;node.port.close?.();}catch{}try{job.source?.disconnect(node);}catch{}try{node.disconnect();}catch{}}
    try{job.sink?.disconnect();}catch{}job.capture=null;job.sink=null;job.frames=null;job.detectors=null;job.captureStatus='analyser';
  }
  async stopMic(){
    const j=this.mic;if(!j||j.finishing)return;j.finishing=true;j.phase='stopping';this.notify();
    this.flushCandidates(j,true);const result=j.rhythm?.snapshot();if(result&&(result.accepted||result.changes||result.ambiguous||result.clicks||result.operations||!this.lastRhythm))this.lastRhythm=result;this.detachCapture(j);j.stream?.getTracks().forEach(t=>t.stop());try{j.source?.disconnect();j.an?.disconnect();}catch{}
    await this.release(j);if(this.mic===j)this.mic=null;this.setSettings(this.settings);
  }
  // Cheap confirmed-result view: no analyser read, snapshot sorting or history copy.
  readRhythmLive(){
    const j=this.mic,running=j?.phase==='running',worklet=running&&j.captureStatus==='worklet';
    const r=worklet?j.rhythm:running?null:this.lastRhythm;
    const d=worklet?j.detectors?.latest:null,fresh=!!(d&&j.audio.currentTime-d.endFrame/j.audio.sampleRate<=.3);
    const events=worklet?r?.events:r?.history;
    let last=null;for(let i=(events?.length??0)-1;i>=0;i--)if(events[i].kind==='onset'){last=events[i];break;}
    const age=last&&running?j.audio.currentTime*1000-last.timeMs:Infinity;
    return {running,worklet,fresh,accepted:r?.accepted??null,changes:r?.changes??null,active:fresh&&age>=-50&&age<240};
  }
  readInput(){const j=this.mic;if(j?.phase!=='running')return null;j.an.getFloatTimeDomainData(j.wave);
    let sum=0;for(const x of j.wave)sum+=x*x;
    const db=20*Math.log10(Math.max(1e-9,Math.sqrt(sum/j.wave.length)));
    const latest=j.detectors?.latest;const fresh=latest&&j.audio.currentTime-latest.endFrame/j.audio.sampleRate<=.3;
    if(j.captureStatus==='worklet')return {db,gate:latest?.gate??null,frame:j.frames?.latest??null,capture:j.captureStatus,detect:fresh?latest:null,stale:!fresh,audioMs:j.audio.currentTime*1000,rhythm:j.rhythm?.snapshot()??null};
    return {db,gate:null,frame:null,capture:j.captureStatus,detect:null,stale:true};}
  canResetRhythm(){const j=this.mic;return j?j.phase==='running'&&j.captureStatus==='worklet'&&!j.finishing:!!this.lastRhythm;}
  resetRhythm(){
    if(!this.canResetRhythm())return false;
    const j=this.mic;
    if(j){
      const {mode,originMs,stepMs}=j.rhythm;
      // Only reset measurement aggregation. Keep audio, detector continuity, grid and touch evidence.
      // Exclude pre-reset packets/candidates still travelling from the Worklet.
      j.resetFrame=Math.max(j.frames?.next??0,Math.ceil(j.audio.currentTime*j.audio.sampleRate));
      j.pending=[];j.lastCandidateId=j.detectors?.sequence??0;
      j.rhythm=new RhythmFusion({mode,originMs,stepMs});this.lastRhythm=null;
    }else{
      this.lastRhythm=new RhythmFusion({mode:this.lastRhythm.mode}).snapshot();
    }
    this.notify();return true;
  }
  beginRhythm({mode='free',originMs=null,stepMs=null}={}){
    const j=this.mic;if(!j)return;
    j.pending=[];j.rhythm=new RhythmFusion({mode,originMs,stepMs});j.lastCandidateId=j.detectors?.sequence??0;this.lastRhythm=null;
  }
  endRhythm(){const j=this.mic;if(!j)return;this.flushCandidates(j,true);this.lastRhythm=j.rhythm?.snapshot()??this.lastRhythm;j.pending=[];j.rhythm=new RhythmFusion();j.lastCandidateId=j.detectors?.sequence??0;}
  async startMetro({sound=null,clockAudio=null}={}){
    if(this.metro||this.closing||this.fault||this.env.document?.hidden)return;
    const s=this.settings,job=this.metro={phase:'starting',config:{...s,sound:sound??s.sound,step:60/s.bpm/s.sub,volume:s.aec?s.onVolume:s.offVolume,accents:Array.from({length:s.beats},(_,i)=>i===0?2:1)},nodes:new Set(),clicks:[],next:0,finishing:false,timer:null};this.notify();
    try{
      if(job.config.sound==='visual'){job.clockAudio=clockAudio;job.origin=clockAudio?clockAudio.currentTime+.12:this.env.performance.now()/1000;job.phase='running';this.notify();return;}
      await this.acquire(job);if(this.metro!==job||job.finishing)return;
      if(job.audio.state!=='running')throw Error('音声処理が中断されています。');
      initVolumeBus(job,this.level());job.origin=job.audio.currentTime+.12;job.phase='running';this.notify();this.pump(job);
    }catch(e){if(this.metro===job){await this.stopMetro();this.onError('クリック開始不可：'+e.message);}}
  }
  pump(job){
    if(this.metro!==job||job.finishing||job.phase!=='running')return;
    try{const now=job.audio.currentTime,step=job.config.step;
      if(job.audio.state!=='running'||job.origin+job.next*step<now+.004)throw Error('クリック同期中断。再開してください。');
      let n=0;while(job.origin+job.next*step<=now+.12&&n++<16){const when=job.origin+job.next*step;
        metroClick(job,job.next,when);job.clicks.push({ms:when*1000,freq:metroClickFrequency(job.config,job.next),audible:this.level()>0||job.volumeRamp?.from>0&&when<job.volumeRamp.end});if(job.clicks.length>64)job.clicks.shift();job.next++;}
      job.timer=setTimeout(()=>this.pump(job),25);
    }catch(e){void this.stopMetro();this.onError(e.message);}
  }
  beat(){const j=this.metro;if(j?.phase!=='running')return null;const now=(j.audio||j.clockAudio)?(j.audio||j.clockAudio).currentTime:this.env.performance.now()/1000,elapsed=now-j.origin;if(elapsed<0)return null;let i=Math.floor(elapsed/j.config.step);return {beat:Math.floor(i/j.config.sub)%j.config.beats+1,part:i%j.config.sub+1,pulse:elapsed-i*j.config.step<Math.min(.09,j.config.step/2)};}
  async stopMetro(){const j=this.metro;if(!j||j.finishing)return;j.finishing=true;j.phase='stopping';clearTimeout(j.timer);this.notify();
    for(const node of j.nodes){try{node.osc.onended=null;node.osc.stop();}catch{}try{node.osc.disconnect();node.gain.disconnect();}catch{}}
    j.nodes.clear();try{j.volumeBus?.disconnect();}catch{}await this.release(j);if(this.metro===j)this.metro=null;this.notify();
  }
  async stopAll(){await Promise.allSettled([this.stopMetro(),this.stopMic()]);}
}
// Standalone monotonic timer state, independent of UI/audio.
export class PracticeClock{
  constructor(now=()=>performance.now()){this.now=now;this.total=0;this.started=null;}
  start(){if(this.started===null)this.started=this.now();}
  pause(){if(this.started!==null){this.total+=Math.max(0,this.now()-this.started);this.started=null;}}
  reset(){this.total=0;this.started=null;}
  elapsed(){return this.total+(this.started===null?0:Math.max(0,this.now()-this.started));}
}
