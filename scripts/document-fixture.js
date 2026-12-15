const {GraphiteEngine} = require('../engine');

function contact(i, { dense = false, handwriting = false, length = i % 4 < 2 ? 60 : 256 } = {}) {
  const startedAt = 2e12 + i * (dense ? 300 : 5000);
  const points = Array.from({length}, (_, j) => ({
    x:(dense ? (i % 16) * 37 : 4500 + i * 240) + 50*j/(length-1),
    y:100 + (dense ? 40*Math.floor(i/16) : 0) + 18*Math.sin(j/(length-1)*4.1),
    pressure:.55+.3*Math.sin(j*.07), t:startedAt+j
  }));
  const meta = { id:`contact-${i}`, startedAt, createdAt:startedAt+length, sketch:!!(i%2),
    deferRecognition:length>192, ink:{version:1,penType:handwriting?'handwriting':'standard',width:2,color:null} };
  if (handwriting) meta.inkDynamics = {version:1,profile:'handwriting-v1',source:'pressure',factors:points.map(p=>p.pressure)};
  return [points,meta];
}

function stressDocument(size,{wet=0}={}) {
  const engine = new GraphiteEngine({cellSize:16});
  const doc = engine.document;
  for (let i=0;i<size+wet;i++) {
    const [points,meta] = contact(i,{dense:true,handwriting:i%3===0});
    const stroke = doc.createStroke(points,meta);
    doc.addWetStroke(stroke);
    if (i+1===size) engine.compileWetStrokes();
  }
  return doc.serializationData();
}
module.exports = {stressDocument,contact};
