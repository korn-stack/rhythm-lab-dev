import {AudioEngine,PracticeClock,loadSettings,saveSettings,validateSettings} from './audio.js';
import {practiceFormat} from './core.js';
const $=id=>document.getElementById(id),text=(id,v)=>{if($(id).textContent!==String(v))$(id).textContent=v;};
let storage;try{storage=window.localStorage;}catch{}
const loaded=loadSettings(storage);let settings=loaded.settings;
const clock=new PracticeClock(), engine=new AudioEngine({onChange:render,onError:m=>text('status',m)});
engine.settings=settings;
function volumeKey(){return settings.aec?'onVolume':'offVolume';}
function render(){
  const m=engine.metro,j=engine.mic,locked=!!(m||j||engine.closing||engine.fault);
  for(const id of ['bpm','minus','plus','beats','unit','sub','sound'])$(id).disabled=!!m;
  $('aec').disabled=locked;$('metroStart').disabled=!!m||!!engine.closing||engine.fault;$('metroStop').disabled=!m||m.finishing;
  $('micStart').disabled=!!j||!!engine.closing||engine.fault;$('micStop').disabled=!j||j.finishing;
  $('volume').disabled=m?.phase==='starting'||m?.phase==='stopping';
  $('correction').disabled=!settings.aec;
  text('aecActual',j?'要求 '+(j.aecRequested?'ON':'OFF')+' ／ 実際 '+(j.actual===true?'ON':j.actual===false?'OFF':j.actual??'未確認'):'次回マイク開始時：'+(settings.aec?'ON':'OFF'));
  text('inputState',j?.phase==='starting'?'マイク許可待ち':j?.phase==='running'?'入力確認中・採点なし':j?.phase==='stopping'?'停止処理中':'入力確認のみ・採点なし');
}
function sync(){for(const id of ['bpm','beats','unit','sub','sound','correction','sensitivity'])$(id).value=settings[id];$('aec').checked=settings.aec;$('volume').value=settings[volumeKey()];for(const id of ['volume','correction','sensitivity'])text(id+'Value',$(id).value+'%');render();}
function update(patch){settings=validateSettings({...settings,...patch});engine.setSettings(settings);sync();text('storage',saveSettings(storage,settings)?'設定を保存しました。':'保存できません。今回のみ有効です。');}
for(const id of ['bpm','beats','unit','sub','sound'])$(id).addEventListener('change',()=>update({[id]:id==='sound'?$(id).value:Number($(id).value)}));
for(const [id,d] of [['minus',-1],['plus',1]])$(id).onclick=()=>update({bpm:Math.max(20,Math.min(300,settings.bpm+d))});
$('metroStart').onclick=()=>{text('status','メトロノームを準備中。');void engine.startMetro().then(()=>{if(engine.metro?.phase==='running')text('status','メトロノーム動作中。');});};
$('metroStop').onclick=()=>void engine.stopMetro().then(()=>text('status','メトロノーム停止。'));
$('micStart').onclick=()=>void engine.startMic();$('micStop').onclick=()=>void engine.stopMic();
$('aec').onchange=()=>update({aec:$('aec').checked});
$('volume').oninput=()=>update({[volumeKey()]:Number($('volume').value)});
for(const id of ['correction','sensitivity'])$(id).oninput=()=>update({[id]:Number($(id).value)});
$('settingsToggle').onclick=()=>{const hidden=!$('settings').hidden;$('settings').hidden=hidden;$('settingsToggle').setAttribute('aria-expanded',String(!hidden));};
$('clockStart').onclick=()=>clock.start();$('clockPause').onclick=()=>clock.pause();$('clockReset').onclick=()=>clock.reset();
function stopHidden(){void engine.stopAll();clock.pause();}
document.addEventListener('visibilitychange',()=>{if(document.hidden)stopHidden();});window.addEventListener('pagehide',stopHidden);
let lastInput=-Infinity;function frame(t){const b=engine.beat();text('beat',b?b.beat+(b.part>1?' · '+b.part:''):'—');$('beat').classList.toggle('pulse',!!b?.pulse);text('clock',practiceFormat(clock.elapsed(),true).split('.')[0]);
  if(t-lastInput>=100){lastInput=t;let input=null;try{input=engine.readInput();}catch(e){void engine.stopMic();text('status','入力停止：'+e.message);}text('level',input?input.db.toFixed(1):'—');$('meter').value=input?Math.max(-100,input.db):-100;}
  requestAnimationFrame(frame);
}
sync();text('storage',loaded.warning||'設定はこのブラウザに保存します。');requestAnimationFrame(frame);
