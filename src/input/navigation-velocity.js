const WINDOW_MS=80, WEIGHT_MS=24, DECAY_MS=100;

// Integrate over time, not packet count. The pause between the last movement
// and release contributes zero velocity, but still contributes weight.
function velocity(samples,now) {
  if (samples.length<2 || now-samples.at(-1).t>=WINDOW_MS) return null;
  let vx=0,vy=0,vz=0,sum=0;
  for (let i=1;i<=samples.length;i++) {
    const a=samples[i-1], b=samples[i] || a, end=i===samples.length?now:b.t;
    const dt=end-a.t;
    if (dt<=0 || end<=now-WINDOW_MS) continue;
    const weight=Math.exp((end-now)/WEIGHT_MS)-Math.exp((Math.max(a.t,now-WINDOW_MS)-now)/WEIGHT_MS);
    vx+=(b.x-a.x)/dt*weight; vy+=(b.y-a.y)/dt*weight;
    if (a.z!=null) vz+=(b.z-a.z)/dt*weight;
    sum+=weight;
  }
  return sum?{vx:vx/sum,vy:vy/sum,vz:vz/sum}:null;
}
module.exports={velocity,WINDOW_MS,DECAY_MS};
