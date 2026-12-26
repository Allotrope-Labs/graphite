// Distribution identity only. Both editions own the same drawing formats,
// view type, vault-local preferences and recovery directory.
const ids=Object.freeze({full:'graphite',community:'graphite-community'});
const names=Object.freeze({[ids.full]:'Graphite',[ids.community]:'Graphite Community Edition'});

// An unrelated task manager also used the ID and name of Full. Community
// installations from before the rename (including 1.1.1) used the short name.
function matchesEdition(id,manifest){
  return manifest?.id===id&&manifest.author==='Allotrope'&&
    (manifest.name===names[id]||id===ids.community&&manifest.name==='Graphite');
}
module.exports={ids,names,matchesEdition};
