// Deliberately constructed ordinary handwriting, not recorded training data.
const digits = {
  "0": [[[25,0],[7,5],[0,25],[0,55],[10,75],[28,80],[43,66],[48,40],[43,12],[25,0]]],
  "1": [[[0,20],[20,0],[18,80]]],
  "2": [[[0,15],[12,0],[30,0],[45,12],[43,30],[0,80],[50,80]]],
  "3": [[[0,8],[22,0],[43,8],[43,23],[20,36],[42,45],[48,62],[37,78],[15,80],[0,70]]],
  "4": [[[32,0],[0,52],[50,52]],[[35,0],[35,80]]],
  "5": [[[48,0],[5,0],[2,35],[25,30],[43,40],[48,59],[38,76],[15,80],[0,70]]],
  "6": [[[44,0],[20,12],[4,35],[0,60],[10,78],[30,80],[45,67],[43,48],[27,38],[8,44],[0,60]]],
  "7": [[[0,0],[50,0],[16,80]]],
  "8": [[[25,38],[4,19],[7,4],[26,0],[44,12],[39,27],[25,38],[4,53],[0,68],[15,80],[36,77],[48,64],[40,50],[25,38]]],
  "9": [[[43,38],[23,40],[5,30],[0,14],[15,0],[34,3],[45,20],[43,43],[30,80]]]
};
const infinity = [Array.from({length:121},(_,i)=>{const t=i*Math.PI*2/120;return [50+50*Math.cos(t),30+25*Math.sin(2*t)];})];
const parallel = [[[0,0],[1,80]],[[24,0],[25,80]]];
function points(vertices, scale=1, angle=0) {
  const sampled=[];
  for(let i=1;i<vertices.length;i+=1)for(let j=0;j<8;j+=1){
    const u=j/8;sampled.push([vertices[i-1][0]*(1-u)+vertices[i][0]*u,vertices[i-1][1]*(1-u)+vertices[i][1]*u]);
  }
  sampled.push(vertices.at(-1));
  return sampled.map(([x,y],i)=>({x:300+scale*(x*Math.cos(angle)-y*Math.sin(angle)),y:300+scale*(x*Math.sin(angle)+y*Math.cos(angle)),t:i*5}));
}
module.exports={digits,infinity,parallel,points};
