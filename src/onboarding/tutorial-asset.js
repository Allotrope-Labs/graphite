const NAME='Welcome to Graphite!.graphite';
const TUTORIAL=Object.freeze({id:'graphite.welcome',version:1});

// Unknown root fields survive the engine's edit/save cycle in extraData.
function isTutorial(metadata){
  const marker=metadata?.graphiteTutorial;
  return marker?.id===TUTORIAL.id && marker.version===TUTORIAL.version;
}

// Pre-marker Welcome drawings have the same ink in the opening, middle and
// funding sections. This fingerprint grants display only, never replacement.
const legacyInk=[
  ['node_mxyfl9p5_1f_kv6pn2','stroke_mxyfl9p4_1e_31emm1'],
  ['node_mxyi3gxy_52j_5auvpi','stroke_mxyi3gxp_52i_5cwlpu'],
  ['node_mxyjvzhn_8gr_o8b1on','stroke_mxyjvzhk_8gq_9qc2z7']
];
function widgetDocument(doc){
  const data=doc?.extraData;
  if(doc?.canvas?.mode!=='a4-grid'||data?.graphiteFoundersAuthor!=null)return false;
  if(data?.graphiteTutorial!=null)return isTutorial(data);
  return legacyInk.every(([node,id])=>doc.getNode?.(node)?.strokes.some(s=>s.id===id));
}

function bundledTutorial(){
  // The build banner is present only in main.js. Decode on explicit install.
  return Uint8Array.from(atob(GRAPHITE_TUTORIAL_BASE64),c=>c.charCodeAt(0));
}
module.exports={NAME,TUTORIAL,isTutorial,widgetDocument,bundledTutorial};
