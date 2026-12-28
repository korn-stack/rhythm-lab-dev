// RLS3-V1: renderable primary events use exact Stage 2 detector.
// Pitch aid is independent, bounded and only produces timing-uncertain change candidates.
import {RhythmCandidates,PROFILE_NAMES} from './stable-detector.js?v=RLS3V1V11';
import {PitchAssist} from './pitch-assist.js?v=RLS3V1V11';
export {PROFILE_NAMES};
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
const level=a=>{let sum=0;for(const x of a)sum+=Number.isFinite(x)?x*x:0;return 20*Math.log10(Math.max(1e-9,Math.sqrt(sum/Math.max(1,a.length))));};
export class RecoveryDetector{
  constructor(rate,{session=0,profile='auto',sensitivity=50,mask=31,autoSensitivity=false}={}){
    this.rate=rate;this.session=session;this.profile=profile;this.sensitivity=sensitivity;this.mask=mask;this.autoSensitivity=autoSensitivity===true;
    this.base=new RhythmCandidates(rate,{session,profile,sensitivity,mask});this.pitch=new PitchAssist(rate);
    this.sequence=0;this.segment=0;this.gaps=0;this.baseSegment=this.base.segment;this.lastBaseId=0;this.latest=null;this.last=null;this.candidates=[];
    this.quietLevels=[];this.effective=sensitivity;this.noiseEstimate=null;this.lastPrimary=-Infinity;this.lastStructure=-Infinity;this.pitchFault=false;
  }
  resetExtras(){this.pitch.reset();this.pitchFault=false;this.quietLevels=[];this.noiseEstimate=null;this.effective=this.sensitivity;this.lastPrimary=-Infinity;this.lastStructure=-Infinity;this.last=null;this.latest=null;this.candidates=[];}
  configure({profile=this.profile,sensitivity=this.sensitivity,mask=this.mask,autoSensitivity=this.autoSensitivity}={}){
    profile=Object.hasOwn(PROFILE_NAMES,profile)?profile:'auto';sensitivity=clamp(Number.isFinite(sensitivity)?sensitivity:50,0,100);mask=Number.isInteger(mask)?mask&31:31;autoSensitivity=autoSensitivity===true;
    const changed=profile!==this.profile||sensitivity!==this.sensitivity||mask!==this.mask||autoSensitivity!==this.autoSensitivity;
    this.profile=profile;this.sensitivity=sensitivity;this.mask=mask;this.autoSensitivity=autoSensitivity;
    if(changed){this.segment++;this.resetExtras();}
    this.base.configure({profile,sensitivity:this.effective,mask});this.baseSegment=this.base.segment;
  }
  adjust(a){
    if(!this.autoSensitivity){this.effective=this.sensitivity;return;}
    // Optional automatic mode can only reduce sensitivity (raise the gate), not amplify noise.
    // Estimate low stable values exclusively when primary detector is inactive; freeze in music.
    if(!this.base.active){
      const x=level(a);if(x<=-43){this.quietLevels.push(clamp(x,-110,-43));if(this.quietLevels.length>48)this.quietLevels.shift();}
      if(this.quietLevels.length>=12){
        const q=[...this.quietLevels].sort((a,b)=>a-b);this.noiseEstimate=q[Math.floor((q.length-1)*.25)];
        const profileGate=this.profile==='bass'?-3:this.profile==='drums'?2:0,manualGate=-52-.3*this.sensitivity+profileGate;
        const desired=this.sensitivity-clamp(Math.ceil((this.noiseEstimate+10-manualGate)/.3),0,Math.min(this.sensitivity,20));
        this.effective=Math.min(this.sensitivity,Math.max(0,this.effective+clamp(desired-this.effective,-1,1)));
      }
    }
  }
  add(event){const e={...event,id:++this.sequence,session:this.session,segment:this.segment};this.last=e;this.candidates.push(e);if(this.candidates.length>48)this.candidates.shift();return e;}
  push(start,a){
    if(!Number.isSafeInteger(start)||start<0||!(a instanceof Float32Array)||!a.length||a.length>Math.ceil(this.rate*.05)||this.base.next!==null&&start<this.base.next)return false;
    if(this.base.next!==null&&start!==this.base.next){this.segment++;this.gaps++;this.resetExtras();}
    this.adjust(a);this.base.configure({profile:this.profile,sensitivity:this.effective,mask:this.mask});
    if(!this.base.push(start,a))return false;this.baseSegment=this.base.segment;
    const d=this.base.latest;
    const enabled=(this.profile==='auto'||this.profile==='bass'||this.profile==='whistle'||this.profile==='custom'&&(this.mask&16)!==0)&&!this.pitchFault;
    if(enabled)try{this.pitch.push(start,a);}catch{this.pitchFault=true;this.pitch.reset();}
    for(const e of this.base.candidates)if(e.id>this.lastBaseId){
      this.lastBaseId=e.id;
      const primary=e.types.some(t=>['attack','transient','weak'].includes(t));if(primary&&!e.clipped){this.lastPrimary=e.frame;if(enabled&&!this.pitchFault)this.pitch.markPrimary(e.frame);}
      if(e.types.some(t=>t==='change'||t==='low-change'))this.lastStructure=e.frame;
      this.add({...e,producer:'stable'});
    }
    if(d&&enabled&&!this.pitchFault)try{
      const change=this.pitch.observe(d.endFrame,d.active,d.midDb,d.gate,d.clip);
      // Avoid a second change event for a delayed observation of the same primary
      // onset or an already reported spectral/periodic change. Pitch-only evidence
      // never increments the primary count or contributes a timing reference.
      if(change&&change.end-this.lastPrimary>this.rate*.18&&change.end-this.lastStructure>this.rate*.26){
        const frame=change.end-this.base.hop;
        this.lastStructure=frame;this.add({frame,observedAtFrame:change.end,timeMs:1000*frame/this.rate,types:['pitch-change'],confidence:change.confidence,clipped:false,quality:'change-candidate',timeBasis:'observation-only',producer:'pitch-assist'});
      }
    }catch{this.pitchFault=true;this.pitch.reset();}
    if(d)this.latest={...d,segment:this.segment,gaps:this.gaps,last:this.last,warmup:false,noiseFloor:this.noiseEstimate??this.base.floor,effectiveSensitivity:this.effective,pitchStatus:this.pitchFault?'補助停止':enabled?this.pitch.status:'補助なし'};
    return true;
  }
}
