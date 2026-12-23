// Breadcrumbs 3.6 counts all resolvedLinks keys as Markdown. Read only the
// manifest, so plugin startup order doesn't affect the result.
function needsLocalLinks(app) {
  return /^3\.6\./.test(app.plugins?.manifests?.breadcrumbs?.version || '');
}
module.exports={needsLocalLinks};
