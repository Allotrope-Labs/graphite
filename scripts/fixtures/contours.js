// Deterministic paths in canvas units. Interpolate between control points so
// both the live input pipeline and the offline classifier see intermediate moves.
function path(vertices, step = 3) {
  const points = [vertices[0]];
  for (const [x,y] of vertices.slice(1)) {
    const [a,b] = points.at(-1);
    const n = Math.ceil(Math.hypot(x-a,y-b) / step);
    for (let i=1; i<n; i++) points.push([a+(x-a)*i/n,b+(y-b)*i/n]);
    points.push([x,y]);
  }
  return points;
}

const arrows = Array.from({length:25}, (_,i) => {
  const width=160+(i%11)*2, tip=[width,0], span=16+i%5, left=width-25-i%4;
  const shaft=[[0,0],tip], upper=[left,-span], lower=[left,span];
  const parts = i%3===0 ? [shaft,[tip,upper],[lower,tip]] :
    i%3===1 ? [shaft,[upper,tip,lower]] : [[...shaft,upper,tip,lower]];
  return parts.map((points,j) => [1000+j*250,160,...path(points)]);
});

const waves = Array.from({length:7}, (_,i) => Array.from({length:145}, (_,j) =>
  [j*(1+i/8), (8+i)*Math.sin(j*Math.PI/24)]));

const scratches = Array.from({length:19}, (_,i) => path(Array.from({length:9+i%3}, (_,j) =>
  [j*(9+i%5), (j%2 ? 1 : -1)*(18+i%7)]), 4));

const boxes = Array.from({length:21}, (_,i) => {
  const x=60+80*(i%7), y=60+90*Math.floor(i/7), side=20+i, lean=i%3-1;
  const corners=[[x,y],[x+side,y+lean],[x+side+lean,y+side],[x,y+side]];
  if (i%2) corners.reverse();
  const vertices = corners.slice(i%4).concat(corners.slice(0,i%4));
  return path([...vertices,vertices[0]], 1.5);
});

module.exports = { path, arrows, waves, scratches, boxes };
