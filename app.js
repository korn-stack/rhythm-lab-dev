import {AudioEngine,PracticeClock,loadSettings,saveSettings,validateSettings} from './audio.js?v=RLE0201V10';
import {practiceFormat} from './core.js';
import {PracticeSession,MODES} from './practice.js?v=RLS3V2V11';
const $=id=>document.getElementById(id),text=(id,v)=>{if($(id).textContent!==String(v))$(id).textContent=v;};
let storage;try{storage=window.localStorage;}catch{}
const loaded=loadSettings(storage);let settings=loaded.settings;
const clock=new PracticeClock();let session;
const engine=new AudioEngine({onChange:()=>{render();session?.reconcile();},onError:m=>text('status',m)});
session=new PracticeSession(engine,{onChange:render,onStatus:m=>text('status',m)});
engine.settings=settings;
const featureIds={featAttack:1,featTransient:2,featChange:4,featWeak:8,featLow:16};
const causeNames={attack:'立ち上がり',transient:'打撃・短音',change:'構造変化',weak:'弱音','low-change':'低音変化','pitch-change':'音程変化（補助）',reattack:'連続発音',legato:'音程による発音'};
const modes={modeMetro:'metro',modeVisual:'visual',modeGuided:'guided',modeFree:'free'};
function volumeKey(){return settings.aec?'onVolume':'offVolume';}
function render(){
  const m=engine.metro,j=engine.mic,busy=session.phase!=='idle',locked=!!(m||j||engine.closing||engine.fault||busy);
  const micStartBlocked=busy&&!(session.phase==='running'&&session.run?.mode==='metro');
  for(const [id,mode] of Object.entries(modes)){$(id).disabled=busy||!!m;$(id).setAttribute('aria-pressed',String(settings.mode===mode));}
  $('metroControls').hidden=settings.mode==='free';
  for(const id of ['bpm','minus','plus','beats','unit','sub','sound'])$(id).disabled=busy||!!m;
  $('sound').disabled=busy||!!m||settings.mode==='visual';$('silentOption').disabled=settings.mode==='guided';
  $('aec').disabled=locked;$('micMode').disabled=locked;
  $('metroStart').disabled=busy||!!m||!!engine.closing||engine.fault||!!(j&&j.phase!=='running');
  $('metroStop').disabled=!busy||session.phase==='stopping';
  $('micStart').disabled=!!j||!!engine.closing||engine.fault||micStartBlocked;
  $('micStop').disabled=!j||j.finishing;
  $('rhythmReset').disabled=session.phase==='starting'||session.phase==='stopping'||!engine.canResetRhythm();
  $('micQuick').disabled=j?!!j.finishing:!!engine.closing||engine.fault||micStartBlocked;
  $('micQuick').dataset.active=String(j?.phase==='running');$('micQuick').setAttribute('aria-pressed',String(j?.phase==='running'));
  text('micQuick',j?.phase==='starting'?'マイク許可待ち':j?.phase==='running'?'マイク ON':j?.phase==='stopping'?'停止中':'マイク OFF');
  $('volume').disabled=m?.phase==='starting'||m?.phase==='stopping';
  $('correction').disabled=!settings.aec;
  text('aecActual',j?'要求 '+(j.aecRequested?'ON':'OFF')+' ／ 実際 '+(j.actual===true?'ON':j.actual===false?'OFF':j.actual??'未確認'):'次回マイク開始時：'+(settings.aec?'ON':'OFF'));
  text('inputState',j?.phase==='starting'?'マイク許可待ち':j?.phase==='running'?'入力確認・発音検出中':j?.phase==='stopping'?'停止処理中':'入力確認・発音検出');
  const state=x=>x===true?'ON':x===false?'OFF':'未確認';
  text('processingState',j?.phase==='running'?'ノイズ抑制 '+state(j.processing?.noiseSuppression)+' ／ 自動ゲイン '+state(j.processing?.autoGainControl):'');
  text('captureState',j?.phase==='running'?(j.captureStatus==='worklet'?'連続分析：AudioWorklet（発音統合）':'入力レベル確認：Analyser（精密測定なし）'):'未起動');
}
function sync(){for(const id of ['bpm','beats','unit','sub','sound','correction','sensitivity','micMode','profile'])$(id).value=settings[id];if(settings.mode==='guided'&&settings.sound==='visual')$('sound').value='clear';$('aec').checked=settings.aec;$('autoSensitivity').checked=settings.autoSensitivity;$('customFeatures').hidden=settings.profile!=='custom';for(const [id,bit] of Object.entries(featureIds))$(id).checked=!!(settings.detectorMask&bit);$('volume').value=settings[volumeKey()];for(const id of ['volume','correction','sensitivity'])text(id+'Value',$(id).value+'%');render();}
function update(patch){settings=validateSettings({...settings,...patch});engine.setSettings(settings);sync();text('storage',saveSettings(storage,settings)?'設定を保存しました。':'保存できません。今回のみ有効です。');}
for(const id of ['bpm','beats','unit','sub','sound'])$(id).addEventListener('change',()=>update({[id]:id==='sound'?$(id).value:Number($(id).value)}));
for(const [id,d] of [['minus',-1],['plus',1]])$(id).onclick=()=>update({bpm:Math.max(20,Math.min(300,settings.bpm+d))});
for(const [id,mode] of Object.entries(modes))$(id).onclick=()=>{if(session.phase==='idle')update({mode});};
$('metroStart').onclick=()=>{text('status','練習を準備中。');void session.start(settings.mode);};
$('metroStop').onclick=()=>void session.stop().then(()=>text('status','停止しました。'));
$('micStart').onclick=()=>void engine.startMic();$('micStop').onclick=()=>void session.manualMicStop().then(()=>text('status','マイクを停止しました。'));
$('micQuick').onclick=()=>{if(engine.mic)void session.manualMicStop().then(()=>text('status','マイクを停止しました。'));else void engine.startMic();};
$('micMode').onchange=()=>update({micMode:$('micMode').value});
$('profile').onchange=()=>update({profile:$('profile').value});
for(const [id,bit] of Object.entries(featureIds))$(id).onchange=()=>update({detectorMask:$(id).checked?settings.detectorMask|bit:settings.detectorMask&~bit});
$('autoSensitivity').onchange=()=>update({autoSensitivity:$('autoSensitivity').checked});
$('aec').onchange=()=>update({aec:$('aec').checked});
$('volume').oninput=()=>update({[volumeKey()]:Number($('volume').value)});
for(const id of ['correction','sensitivity'])$(id).oninput=()=>update({[id]:Number($(id).value)});
$('settingsToggle').onclick=()=>{const hidden=!$('settings').hidden;$('settings').hidden=hidden;$('settingsToggle').setAttribute('aria-expanded',String(!hidden));};
$('rhythmReset').onclick=()=>{if(engine.resetRhythm()){lastInput=-Infinity;lastDetail=-Infinity;}};
$('clockStart').onclick=()=>clock.start();$('clockPause').onclick=()=>clock.pause();$('clockReset').onclick=()=>clock.reset();
function stopHidden(){void session.stop();void engine.stopAll();clock.pause();}
document.addEventListener('visibilitychange',()=>{if(document.hidden)stopHidden();});window.addEventListener('pagehide',stopHidden);
// Passive capture records only timestamps; never interferes with the interaction.
let lastMove=-Infinity;
const operation=e=>engine.markOperation(e.timeStamp);
const moveOperation=e=>{if(e.type==='pointermove'&&e.pointerType==='mouse'&&!e.buttons)return;const now=performance.now();if(now-lastMove>=65){lastMove=now;operation(e);}};
for(const type of (window.PointerEvent?['pointerdown','pointerup','pointercancel']:['touchstart','touchend','touchcancel']))document.addEventListener(type,operation,{capture:true,passive:true});
document.addEventListener(window.PointerEvent?'pointermove':'touchmove',moveOperation,{capture:true,passive:true});
let lastInput=-Infinity,lastDetail=-Infinity;function frame(t){const b=engine.beat();text('beat',b?b.beat+(b.part>1?' · '+b.part:''):'—');$('beat').classList.toggle('pulse',!!b?.pulse);text('clock',practiceFormat(clock.elapsed(),true).split('.')[0]);
  // Present confirmed note counts on each available screen frame, without increasing
  // expensive meter/analysis reads or changing the timing of candidate verification.
  const live=engine.readRhythmLive(),disabled=settings.profile==='custom'&&!settings.detectorMask,active=live.active&&!disabled;
  text('detectState',!live.running?'停止中':!live.worklet?'レベルのみ':!live.fresh?'入力待ち':disabled?'検出無効':active?'● 演奏検出':'検出中');
  $('detectState').classList.toggle('active',active);
  text('onsetCount',live.accepted??'—');text('changeCount',live.changes??'—');
  if(t-lastInput>=50){lastInput=t;let input=null;try{input=engine.readInput();}catch(e){void session.manualMicStop();text('status','入力停止：'+e.message);}text('level',input?input.db.toFixed(1):'—');$('meter').value=input?Math.max(-100,input.db):-100;
    const d=input?.detect,r=input?.rhythm??(!input?engine.lastRhythm:null);
    const ms=x=>Number.isFinite(x)?Math.round(x)+' ms':'—';
    const signed=x=>Number.isFinite(x)?(x>=0?'+':'')+Math.round(x)+' ms':'—';
    text('timingLabel',r?.mode==='guided'||r?.mode==='visual'?'拍との差（参考）':'発音間隔');
    text('timingValue',r?(r.mode==='guided'||r.mode==='visual'?signed(r.offset):ms(r.interval)):'—');
    if(t-lastDetail>=250&&$('inputDetails').open){lastDetail=t;
    const candidate=r?.history?.filter(x=>x.kind==='onset'||x.kind==='change').at(-1);
    text('candidateDetail',d?('検出しきい値 '+d.gate.toFixed(1)+' dBFS ／ 環境音 '+(Number.isFinite(d.noiseFloor)?d.noiseFloor.toFixed(1)+' dBFS':'未確定')+' ／ 実効感度 '+(Number.isFinite(d.effectiveSensitivity)?Math.round(d.effectiveSensitivity)+'%':'未確認')+' ／ 音程補助 '+(d.pitchStatus??'未確認')+(candidate?' ／ 直近候補：'+candidate.types.map(k=>causeNames[k]||k).join('・'):'')+(d.clip?' ／ 入力過大':'')+(d.gaps?' ／ 入力欠損 '+d.gaps+'回':'')):'');
    text('rhythmSummary',r?'ばらつき '+ms(r.mode==='guided'||r.mode==='visual'?r.spread:r.intervalSpread)+' ／ 時刻保留 '+(r.untimed??0)+' ／ 欠損 '+r.gaps:'測定前');
    const info=engine.mic?.inputInfo;text('inputInfo',info?'入力：'+(info.label||'機器名未確認')+' ／ '+info.sampleRate+' Hz ／ 出力経路・実機遅延未確認':'');
    const label={onset:'発音',change:'変化候補'},visibleHistory=r?.history?.filter(x=>x.kind in label).slice(-8)??[];
    text('historyDetail',visibleHistory.length?'直近：'+visibleHistory.map(x=>label[x.kind]+(x.delta!==null?' '+signed(x.delta):'')).join(' ／ '):'');
    }
    if(input?.capture==='worklet')text('captureState',input.stale?'連続分析：データ待ち':d?.gaps?'連続分析：AudioWorklet・入力欠損あり':'連続分析：AudioWorklet（発音統合）');
  }
  requestAnimationFrame(frame);
}
if(loaded.warning?.startsWith('安定性復旧'))saveSettings(storage,settings);
sync();text('storage',loaded.warning||'設定はこのブラウザに保存します。');requestAnimationFrame(frame);
// One attempt on load only when explicitly opted in. No automatic retry on foreground.
if(settings.micMode==='startup'&&!document.hidden)void engine.startMic().then(()=>{if(!engine.mic)text('status','自動起動できません。画面下部のマイクボタンから開始してください。');});
