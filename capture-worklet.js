// Silent capture. Three transferable packets maximum, never queue unbounded data.
class LabCapture extends AudioWorkletProcessor {
  constructor(){super();this.length=Math.max(128,Math.round(sampleRate*.020));this.pool=Array.from({length:3},()=>new Float32Array(this.length));this.buffer=null;this.used=0;this.start=0;this.stopped=false;
    this.port.onmessage=e=>{if(e.data?.stop){this.stopped=true;return;}const b=e.data?.recycle;if(b instanceof ArrayBuffer&&b.byteLength===this.length*4&&this.pool.length<3&&!this.stopped)this.pool.push(new Float32Array(b));};
  }
  process(inputs,outputs){
    for(const channel of outputs[0]||[])channel.fill(0);
    if(this.stopped)return false;
    const a=inputs[0]?.[0];if(!a)return true;
    for(let i=0;i<a.length;i++){
      if(!this.buffer){this.buffer=this.pool.pop()||null;if(!this.buffer)break;}
      const frame=currentFrame+i;
      if(this.used&&frame!==this.start+this.used)this.used=0;
      if(!this.used)this.start=frame;
      this.buffer[this.used++]=a[i];
      if(this.used===this.length){const b=this.buffer.buffer;this.buffer=null;this.used=0;this.port.postMessage({start:this.start,buffer:b},[b]);}
    }
    return true;
  }
}
registerProcessor('lab-capture-v1',LabCapture);
