const { tr, getLanguage } = require("../../engine/i18n");
const {check,sha,StorageError}=require('../../engine/storage/primitives');
const {codecJob}=require('../../engine/storage/jobs');

// One serial queue per vault. Cancelling a running CPU job terminates this
// worker only. A detached input always belongs to the job that submitted it.
class StorageCodec {
  constructor(createWorker){this.createWorker=createWorker;this.pending=[];this.counter=0;}
  async probe(){
    if(!this.ready)this.ready=(async()=>{
      try{
        const result=await this.enqueue({task:'probe'},{});
        check(result.bytes?.length===1024&&await sha(result.bytes)===result.hash,'Worker integrity check failed');
        return true;
      }catch{this.stop();return false;}
    })();
    return this.ready;
  }
  async run(message,options={}){
    const {signal,previous}=options;
    signal?.throwIfAborted();
    if(!this.closed&&await this.probe()&&!this.closed){
      signal?.throwIfAborted();
      const result=await this.enqueue({...message,previous:previous?.token},options);
      if(result.token)result.cache={token:result.token};
      return result;
    }
    return codecJob(message,previous?.blocks?previous:null,signal);
  }
  enqueue(message,{signal,session,revision,priority=0,transfer=false}){
    return new Promise((resolve,reject)=>{
      check(!this.closed,'Worker closed','IO');signal?.throwIfAborted();
      const job={message:{operation:'storage',id:++this.counter,version:1,language:getLanguage(),session,revision,...message},priority,transfer,signal,resolve,reject};
      job.cancel=()=>{
        if(this.active===job)this.finish(signal.reason,true);
        else{const i=this.pending.indexOf(job);if(i>=0)this.pending.splice(i,1);reject(signal.reason);}
      };
      signal?.addEventListener('abort',job.cancel,{once:true});
      this.pending.push(job);this.pending.sort((a,b)=>b.priority-a.priority);this.next();
    });
  }
  next(){
    if(this.active||this.closed)return;
    clearTimeout(this.timer);
    const job=this.active=this.pending.shift();
    if(!job){this.timer=setTimeout(()=>this.stop(),60000);this.timer.unref?.();return;}
    try{
      if(!this.worker){
        const w=this.worker=this.createWorker();
        w.on('message',reply=>{
          const msg=this.active?.message;
          if(w!==this.worker||!msg||reply.id!==msg.id)return;
          if(reply.version!==msg.version||reply.session!==msg.session||reply.revision!==msg.revision)
            return this.finish(new StorageError('STALE','Worker reply mismatch'),true);
          this.finish(reply.error?Object.assign(Error(reply.error.message),{code:reply.error.code}):null,false,reply.value);
        });
        const lost=()=>{if(w===this.worker)this.finish(new StorageError('IO',tr("Worker недоступен", "The background worker is unavailable.")),true);};
        w.on('exit',lost);w.on('error',lost);
      }
      const {input}=job.message;
      const transferable=job.transfer&&input?.byteOffset===0&&input.byteLength===input.buffer.byteLength;
      this.timer=setTimeout(()=>this.finish(new StorageError('IO','Worker timed out'),true),job.message.task==='probe'?6000:120000);
      this.worker.postMessage(job.message,transferable?[input.buffer]:[]);
    }catch(error){this.finish(error,true);}
  }
  finish(error,terminate,value){
    const job=this.active;this.active=null;clearTimeout(this.timer);
    if(terminate)this.stop();
    if(job){job.signal?.removeEventListener('abort',job.cancel);if(error)job.reject(error);else job.resolve(value);}
    this.next();
  }
  stop(){const w=this.worker;this.worker=null;w?.terminate();}
  close(){
    this.closed=true;const error=new StorageError('IO','Worker closed');
    for(const job of this.pending.splice(0)){job.signal?.removeEventListener('abort',job.cancel);job.reject(error);}
    this.finish(error,true);
  }
}
module.exports={StorageCodec};
