// One practice coordinator; never starts two click tracks or reopens a manually stopped mic.
export const MODES=Object.freeze({metro:{mic:false,beat:true},visual:{mic:true,beat:true,silent:true},guided:{mic:true,beat:true},free:{mic:true,beat:false}});
export class PracticeSession{
  constructor(engine,{onChange=()=>{},onStatus=()=>{}}={}){this.engine=engine;this.onChange=onChange;this.onStatus=onStatus;this.phase='idle';this.run=null;}
  async start(mode){
    const e=this.engine,def=MODES[mode];if(!def||this.phase!=='idle'||e.metro||e.closing||e.fault||e.env.document?.hidden)return false;
    if(e.mic&&e.mic.phase!=='running'){this.onStatus('マイクの準備が終わってから開始してください。');return false;}
    if(def.mic&&e.settings.micMode==='manual'&&!e.mic){this.onStatus('手動設定：マイクを開始してから練習を開始してください。');return false;}
    const run=this.run={mode,def,ownedMic:null,ownedMetro:null,originMs:null,clock:null};this.phase='starting';this.onChange();
    try{
      if(def.mic&&!e.mic){const p=e.startMic();run.ownedMic=e.mic;await p;}
      if(this.run!==run||this.phase!=='starting')return false;
      if(def.mic&&e.mic?.phase!=='running')throw Error('マイクを開始できませんでした。許可・接続を確認してください。');
      run.clock=def.mic?e.mic.audio:null;
      if(def.beat){const requested=e.settings.sound;const sound=def.silent?'visual':mode==='guided'&&requested==='visual'?'clear':requested;
        const p=e.startMetro({sound,clockAudio:run.clock});run.ownedMetro=e.metro;await p;}
      if(this.run!==run||this.phase!=='starting')return false;
      if(def.beat&&e.metro?.phase!=='running')throw Error('メトロノームを開始できませんでした。');
      run.clock=e.metro?.audio||e.metro?.clockAudio||run.clock;
      run.originMs=1000*(e.metro?.origin??(run.clock?run.clock.currentTime:e.env.performance.now()/1000));
      if(def.mic)e.beginRhythm?.({mode,originMs:run.originMs,stepMs:def.beat?e.metro.config.step*1000:null});
      this.phase='running';this.onChange();this.onStatus(mode==='metro'?'メトロノーム動作中。':'検出中。拍との差は参考値（遅延未補正）。');return true;
    }catch(err){if(this.run===run){await this.stop();this.onStatus(err.message);}return false;}
  }
  timeline(){const r=this.run;if(this.phase!=='running'||!r)return null;const t=r.clock?r.clock.currentTime*1000:this.engine.env.performance.now();return {originMs:r.originMs,elapsedMs:t-r.originMs,clock:r.clock?'audio':'performance',stepMs:this.engine.metro?this.engine.metro.config.step*1000:null};}
  async stop(){
    const r=this.run;if(!r||this.phase==='stopping')return;if(this.phase==='running'&&r.def.mic)this.engine.endRhythm?.();this.phase='stopping';this.onChange();
    const e=this.engine,tasks=[];if(r.ownedMetro&&e.metro===r.ownedMetro)tasks.push(e.stopMetro());if(r.ownedMic&&e.mic===r.ownedMic)tasks.push(e.stopMic());
    await Promise.allSettled(tasks);if(this.run===r){this.run=null;this.phase='idle';this.onChange();}
  }
  async manualMicStop(){const e=this.engine;if(this.run?.def.mic)await this.stop();await e.stopMic();}
  reconcile(){const r=this.run,e=this.engine;if(this.phase==='running'&&r&&((r.def.mic&&e.mic?.phase!=='running')||(r.def.beat&&e.metro?.phase!=='running'))){void this.stop().then(()=>this.onStatus('音声状態が変化したため練習を停止しました。'));}}
}
