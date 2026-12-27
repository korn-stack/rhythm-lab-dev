// Lab Core v0.1 — extracted from Whistle Lab R-05-02-V1 (fbfdd93).
// Pure calculations and audio-node adapters; no DOM or persistence dependencies.
const LIVE_VOLUME_RAMP=.03;
let rhythmFFTCache=null;
function outputLevelFromPercent(value){
  const p=Number.isFinite(value)?Math.max(0,Math.min(100,value)):0;
  return p<=1?p*.01:.01+(p-1)*.79/99;
}

function metroVolumeLevel(percent){
  const p=Number.isFinite(percent)?Math.max(0,Math.min(100,percent)):0;
  const knee=.65*outputLevelFromPercent(75);
  return p<=75?.65*outputLevelFromPercent(p):knee+(p-75)/25*(.8-knee);
}

function initVolumeBus(job,level){
  const bus=job.volumeBus=job.audio.createGain(),t=job.audio.currentTime;
  bus.gain.setValueAtTime(level,t);job.volumeRamp={from:level,to:level,start:t,end:t};
  bus.connect(job.audio.destination);
}

function rampVolumeBus(job,level,duration=LIVE_VOLUME_RAMP){
  if(!job?.volumeBus||job.finishing||!Number.isFinite(level)||level<0||level>.8)throw Error('音量変更できません。');
  const t=job.audio.currentTime,r=job.volumeRamp;
  const from=t>=r.end?r.to:r.from+(r.to-r.from)*Math.max(0,Math.min(1,(t-r.start)/(r.end-r.start)));
  const param=job.volumeBus.gain;
  // Re-anchor to the previous ramp's value at current audio time, including rapid slider gestures.
  param.cancelScheduledValues(t);param.setValueAtTime(from,t);param.linearRampToValueAtTime(level,t+duration);
  job.volumeRamp={from,to:level,start:t,end:t+duration};
}

function metroClickFrequency(cfg,index){
  const part=index%cfg.sub,beat=Math.floor(index/cfg.sub)%cfg.beats,strong=part===0&&cfg.accents[beat]===2;
  return cfg.sound==='clear'?(strong?2100:part===0?1450:950):cfg.sound==='wood'?(strong?1250:780):cfg.sound==='beep'?(strong?1100:740):(strong?1800:1050);
}

function metroClick(job,index,time){
  const cfg=job.config,beat=Math.floor(index/cfg.sub)%cfg.beats,part=index%cfg.sub,accent=cfg.accents[beat];
  if(!accent)return; // Keep muted clicks scheduled so restoring volume does not reset beat phase.
  const strong=part===0&&accent===2;
  const gainLevel=strong?1:part===0?.65:.4;
  const audio=job.audio,osc=audio.createOscillator(),gain=audio.createGain(),clear=cfg.sound==='clear';
  const duration=clear?Math.min(.040,cfg.step*.7):cfg.sound==='wood'?.027:cfg.sound==='beep'?.038:.025;
  const node={osc,gain};job.nodes.add(node);
  osc.type=clear||cfg.sound==='wood'?'triangle':'sine';
  const freq=metroClickFrequency(cfg,index);
  osc.frequency.setValueAtTime(freq,time);
  gain.gain.setValueAtTime(0,time);gain.gain.linearRampToValueAtTime(gainLevel,time+.002);
  if(clear)gain.gain.linearRampToValueAtTime(gainLevel*.78,time+duration*.32);
  gain.gain.linearRampToValueAtTime(0,time+duration);
  osc.connect(gain);gain.connect(job.volumeBus);
  osc.onended=()=>{job.nodes.delete(node);try{osc.disconnect();gain.disconnect();}catch{}};
  osc.start(time);osc.stop(time+duration);
}

function rhythmNewStats(){return {next:0,targets:0,hits:0,misses:0,early:0,late:0,extras:0,count:0,sum:0,max:0,matched:0,pending:new Map(),extraSlots:new Map(),ambiguous:new Set(),uncertain:0,history:[],last:null};}

function rhythmHistory(stats,item){stats.history.push(item);if(stats.history.length>48)stats.history.shift();}

function rhythmFinalizeTo(stats,cfg,elapsed){
  // Only complete nearest-slot windows are scored. An unfinished final window is not a miss.
  const last=Math.floor(elapsed/cfg.step-.5+1e-9);
  while(stats.next<=last){
    const i=stats.next++,delta=stats.pending.get(i);stats.pending.delete(i);
    const ambiguous=stats.ambiguous.delete(i),extras=stats.extraSlots.get(i)||0;stats.extraSlots.delete(i);
    if(delta===undefined&&ambiguous){stats.uncertain++;rhythmHistory(stats,{i,delta:null,kind:'uncertain'});continue;}
    stats.targets++;stats.extras+=extras;
    if(delta===undefined){stats.misses++;rhythmHistory(stats,{i,delta:null,kind:'miss'});continue;}
    stats.matched++;stats.sum+=Math.abs(delta);stats.max=Math.max(stats.max,Math.abs(delta));
    const kind=Math.abs(delta)<=cfg.tolerance?'hit':delta<0?'early':'late';
    if(kind==='hit')stats.hits++;else stats[kind]++;
    rhythmHistory(stats,{i,delta,kind});
  }
}

function rhythmRegister(stats,cfg,elapsed){
  if(elapsed< -cfg.step/2)return;
  const i=Math.round(elapsed/cfg.step);
  if(i<0||i<stats.next)return;
  stats.count++;
  const delta=elapsed-i*cfg.step;
  if(stats.pending.has(i)){
    stats.extraSlots.set(i,(stats.extraSlots.get(i)||0)+1);
    if(Math.abs(delta)<Math.abs(stats.pending.get(i)))stats.pending.set(i,delta);
    stats.last={delta,kind:'extra'};return;
  }
  stats.pending.set(i,delta);
  stats.last={delta,kind:Math.abs(delta)<=cfg.tolerance?'hit':delta<0?'early':'late'};
}

function rhythmMarkUncertain(stats,cfg,elapsed){
  if(elapsed< -cfg.step/2)return;
  const i=Math.round(elapsed/cfg.step);
  if(i>=stats.next){stats.ambiguous.add(i);if(!stats.pending.has(i))stats.last={delta:null,kind:'uncertain'};}
}

function rhythmSummary(stats){
  const denominator=stats.targets+stats.extras;
  return {score:denominator?100*stats.hits/denominator:null,mean:stats.matched?stats.sum/stats.matched:null,max:stats.matched?stats.max:null};
}

function rhythmFFT(rate){
  const len=Math.max(32,Math.min(2048,Math.round(rate*.012)));
  let n=1;while(n<len)n*=2;
  if(rhythmFFTCache?.len===len)return rhythmFFTCache;
  const re=new Float64Array(n),im=new Float64Array(n),win=new Float64Array(len),cos=new Float64Array(n/2),sin=new Float64Array(n/2),rev=new Uint16Array(n),power=new Float64Array(n/2+1);
  for(let i=0;i<len;i++)win[i]=.5-.5*Math.cos(2*Math.PI*i/(len-1));
  for(let i=0;i<n/2;i++){cos[i]=Math.cos(-2*Math.PI*i/n);sin[i]=Math.sin(-2*Math.PI*i/n);}
  const bits=Math.log2(n);
  for(let i=0;i<n;i++){let r=0;for(let j=0;j<bits;j++)r=(r<<1)|((i>>j)&1);rev[i]=r;}
  return rhythmFFTCache={len,n,re,im,win,cos,sin,rev,power};
}

function rhythmSignal(data,rate,minHz,maxHz,gate,releaseGate,offset=0,concentration=.40){
  const f=rhythmFFT(rate),{len,n,re,im,win,cos,sin,rev,power}=f;
  const end=data.length-Math.max(0,Math.round(offset)),start=end-len;
  if(start<0)return {db:-160,tonal:false,ratio:0,frequency:null};
  let mean=0;for(let i=start;i<end;i++)mean+=data[i];mean/=len;
  let sum=0;for(let i=start;i<end;i++){const v=data[i]-mean;sum+=v*v;}
  const db=20*Math.log10(Math.max(1e-9,Math.sqrt(sum/len)));
  const short=Math.max(1,Math.round(rate*.005));let powerShort=0;
  for(let i=Math.max(start,end-short);i<end;i++){const v=data[i]-mean;powerShort+=v*v;}
  const fastDb=20*Math.log10(Math.max(1e-9,Math.sqrt(powerShort/short)));
  if(db<Math.min(releaseGate,-88))return {db,fastDb,tonal:false,ratio:0,frequency:null};
  re.fill(0);im.fill(0);
  for(let i=0;i<len;i++)re[rev[i]]=(data[start+i]-mean)*win[i];
  for(let size=2;size<=n;size*=2){
    const half=size/2,stride=n/size;
    for(let base=0;base<n;base+=size)for(let j=0;j<half;j++){
      const a=base+j,b=a+half,k=j*stride,x=re[b]*cos[k]-im[b]*sin[k],y=re[b]*sin[k]+im[b]*cos[k];
      re[b]=re[a]-x;im[b]=im[a]-y;re[a]+=x;im[a]+=y;
    }
  }
  const binHz=rate/n,lower=Math.max(1,Math.floor(minHz/binHz)),upper=Math.min(n/2-1,Math.ceil(maxHz/binHz));
  let total=0,peak=0,index=0;
  power[0]=re[0]*re[0]+im[0]*im[0];
  for(let i=1;i<=n/2;i++){
    const p=re[i]*re[i]+im[i]*im[i];power[i]=p;total+=p;
  }
  // A falling spectral skirt from an out-of-range low tone is not an in-range peak.
  for(let i=lower;i<=upper;i++)if(power[i]>peak&&power[i]>=power[i-1]&&power[i]>=power[i+1]){peak=power[i];index=i;}
  if(!index||!total)return {db,fastDb,tonal:false,ratio:0,frequency:null};
  const l=power[index-1]||0,c=power[index],r=power[index+1]||0,den=l-2*c+r;
  const shift=den<0?Math.max(-.5,Math.min(.5,.5*(l-r)/den)):0;
  const frequency=(index+shift)*binHz;
  let band=0;for(let i=Math.max(1,index-2);i<=Math.min(n/2,index+2);i++)band+=power[i];
  const ratio=band/total,avg=(total-band)/Math.max(1,n/2-5),prominence=peak/Math.max(1e-15,avg);
  // Tolerate frequency-bin uncertainty at configured edges but never
  // accept wideband energy simply because it crosses the amplitude gate.
  const tonal=frequency>=minHz*.92&&frequency<=Math.min(maxHz,rate/2)*1.04&&ratio>=concentration&&prominence>=12;
  return {db,fastDb,tonal,ratio,frequency:tonal?frequency:null};
}

function rhythmDetector(){return {sounding:false,candidate:null,release:null,last:-Infinity,quiet:[],floor:null,nextFrame:null,flashUntil:-Infinity,uncertainUntil:-Infinity,previousDb:-160,peakDb:-160};}

function rhythmThreshold(det,sens){
  const base=-50-.30*sens,margin=12-.045*sens;
  return Math.max(base,Math.min(base+18,(det.floor??-160)+margin));
}

function rhythmObserveNoise(det,signal){
  // Only non-tonal, non-sounding frames are used; a lower-quartile
  // estimate limits the influence of breath bursts and isolated clicks.
  if(det.sounding||signal.tonal||!Number.isFinite(signal.db))return;
  det.quiet.push(Math.max(-110,signal.db));if(det.quiet.length>40)det.quiet.shift();
  if(det.quiet.length>=8){const sorted=det.quiet.slice().sort((a,b)=>a-b);det.floor=sorted[Math.floor((sorted.length-1)*.25)];}
}

function rhythmDetect(det,signal,t,gate){
  // Short RMS tracks gaps that overlap a longer spectral frame. Rising level
  // and concentrated tonal content must agree; two 5ms frames confirm onset.
  const fast=signal.fastDb??signal.db,prior=det.previousDb;det.previousDb=fast;
  const tonal=signal.tonal&&signal.db>=gate&&fast>=gate-3;
  if(det.sounding){
    if(fast<gate-7||!signal.tonal){
      if(det.release===null)det.release=t;
      if(t-det.release>=10){det.sounding=false;det.release=null;det.candidate=null;}
    }else{
      det.release=null;
      // A substantial new attack after a trough also supports connected notes.
      const attack=tonal&&fast-prior>=12&&prior<=det.peakDb-10&&t-det.last>=25;
      det.peakDb=Math.max(det.peakDb,fast);
      if(attack){det.sounding=false;det.candidate=t;det.peakDb=fast;}
      else return null;
    }
    if(det.sounding)return null;
  }
  if(!tonal){det.candidate=null;return null;}
  if(det.candidate===null){det.candidate=t;return null;}
  if(t-det.candidate>20){det.candidate=t;return null;}
  if(t-det.candidate<4)return null;
  const estimated=det.candidate-5;det.candidate=null;det.sounding=true;det.release=null;det.peakDb=fast;
  if(estimated-det.last<20)return null;
  det.last=estimated;return estimated;
}

function rhythmClickAmbiguous(job,eventTime,frequency){
  if(!job||job.config.volume===0||!Number.isFinite(frequency))return false;
  const time=eventTime/1000,step=job.config.step,base=Math.floor((time-job.origin)/step);
  for(let i=Math.max(0,base-Math.ceil(.16/step));i<=Math.min(job.next-1,base+1);i++){
    const delay=time-job.origin-i*step;if(delay<-.020||delay>.160)continue;
    const expected=metroClickFrequency(job.config,i);
    if(Math.abs(frequency-expected)<=Math.max(75,expected*.045))return true;
  }
  return false;
}

function practiceFormat(ms,hundredths=false){
  const total=hundredths?Math.floor(Math.max(0,ms)/1000):Math.ceil(Math.max(0,ms)/1000);
  const h=String(Math.floor(total/3600)).padStart(2,'0'),m=String(Math.floor(total%3600/60)).padStart(2,'0'),sec=String(total%60).padStart(2,'0');
  return h+':'+m+':'+sec+(hundredths?'.'+String(Math.floor(Math.max(0,ms)%1000/10)).padStart(2,'0'):'');
}

export { outputLevelFromPercent, metroVolumeLevel, initVolumeBus, rampVolumeBus, metroClickFrequency, metroClick, rhythmNewStats, rhythmHistory, rhythmFinalizeTo, rhythmRegister, rhythmMarkUncertain, rhythmSummary, rhythmFFT, rhythmSignal, rhythmDetector, rhythmThreshold, rhythmObserveNoise, rhythmDetect, rhythmClickAmbiguous, practiceFormat };
