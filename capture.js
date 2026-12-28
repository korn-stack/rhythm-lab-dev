// Bounded, timestamped input data; no recording, storage or network.
export class InputFrames {
  constructor(rate,capacity=Math.max(8192,Math.min(48000,Math.ceil(rate*.25)))){this.rate=rate;this.ring=new Float32Array(capacity);this.reset();}
  reset(){this.pos=0;this.size=0;this.next=null;this.latest=null;this.gaps=0;this.segment=0;}
  range(start,end){if(this.next===null||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<this.next-this.size||end>this.next||end<=start)return null;return Float32Array.from({length:end-start},(_,i)=>this.ring[(this.pos-(this.next-start-i)+this.ring.length)%this.ring.length]);}
  accept(start,buffer){
    if(!Number.isSafeInteger(start)||start<0||!(buffer instanceof Float32Array)||!buffer.length||buffer.length>this.ring.length)return false;
    if(this.next!==null&&start!==this.next){if(start<this.next)return false;this.size=0;this.pos=0;this.segment++;this.gaps++;}
    for(const v of buffer){this.ring[this.pos]=Number.isFinite(v)?v:0;this.pos=(this.pos+1)%this.ring.length;this.size=Math.min(this.ring.length,this.size+1);}
    this.next=start+buffer.length;
    const stats=n=>{n=Math.min(n,this.size);let sum=0,peak=0;for(let i=0;i<n;i++){const v=this.ring[(this.pos-1-i+this.ring.length)%this.ring.length];sum+=v*v;peak=Math.max(peak,Math.abs(v));}return {db:20*Math.log10(Math.max(1e-9,Math.sqrt(sum/Math.max(1,n)))),peak};};
    this.latest={startFrame:start,endFrame:this.next,timeMs:1000*this.next/this.rate,short:stats(Math.round(this.rate*.005)),long:stats(Math.round(this.rate*.12)),segment:this.segment,gaps:this.gaps,precision:'sample-clock'};
    return true;
  }
}
