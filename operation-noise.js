// Short, local-only touch timestamps, no persistence. Evidence is conservative:
// touch timing alone must never veto a sustained independently excited note.
const db=p=>10*Math.log10(Math.max(1e-18,p));
const stats=a=>{if(!a?.length)return null;let p=0,d=0,last=a[0];for(const x of a){p+=x*x;d+=(x-last)**2;last=x;}return {db:db(p/a.length),rough:d/Math.max(p,1e-18)};};
export class OperationNoise{
  constructor(){this.times=[];}
  mark(ms){if(!Number.isFinite(ms))return;this.times.push(ms);if(this.times.length>48)this.times.shift();}
  near(ms){return this.times.some(t=>ms>=t-50&&ms<=t+135);}
  clear(){this.times=[];}
}
export function operationEvidence(event,frames,ops,rate){
  if(!frames||!ops?.near(event.timeMs)||event.timeBasis==='observation-only')return {kind:'none'};
  const f=event.frame,n=ms=>Math.round(rate*ms/1000);
  const on=stats(frames.range(f,f+n(10))),pre=stats(frames.range(Math.max(0,f-n(20)),f)),post=stats(frames.range(f+n(20),f+n(40)));
  if(!on||!post)return {kind:'operation-mixed'};
  // A new sustained signal is not rejected merely because a touch occurred.
  if(post.db>Math.max(-85,(pre?.db??-120)+5)&&post.db>=on.db-22&&post.rough<.15)return {kind:'none'};
  // A marked, rough impact over unchanged sustain can be excluded without breaking note intervals.
  if(pre&&pre.db>-55&&on.rough>.65&&on.db>pre.db+10&&on.db>post.db+10&&Math.abs(pre.db-post.db)<3)return {kind:'operation-like'};
  if(post.db<on.db-15&&(!pre||post.db<=pre.db+6))return {kind:'operation-like'};
  return {kind:'operation-mixed'};
}
export function incidentalEvidence(event,frames,rate,profile='auto'){
  if(!frames||event.timeBasis==='observation-only'||!event.types.includes('transient'))return {kind:'none'};
  const attack=event.types.includes('attack');
  if(attack&&(!['auto','bass'].includes(profile)||event.types.some(t=>['weak','reattack','legato'].includes(t))))return {kind:'none'};
  const f=event.frame,n=ms=>Math.round(rate*ms/1000);
  const on=stats(frames.range(f,f+n(8))),pre=stats(frames.range(Math.max(0,f-n(20)),f)),post=stats(frames.range(f+n(15),f+n(35)));
  // Mark only a rough, brief secondary burst over an already loud sustain.
  // An intentional ghost note atop a sustain can be ambiguous, not silently discarded.
  if(on&&pre&&post&&pre.db>-55&&on.db>pre.db+(attack?12:7)&&on.rough>(attack ? .65 : .3)&&Math.abs(pre.db-post.db)<(attack?2.5:4)&&(!attack||post.db<on.db-12))return {kind:'incidental-mixed'};
  return {kind:'none'};
}
