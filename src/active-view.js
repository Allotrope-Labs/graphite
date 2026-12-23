// Do not use the command eligibility check here: the active canvas can also
// be a read-only document or the owner of the setup screen.
function isActive(view,workspace=view.app?.workspace) {
  if(workspace?.getActiveViewOfType)return workspace.getActiveViewOfType(view.constructor)===view;
  return !!view.leaf && workspace?.getMostRecentLeaf?.()===view.leaf;
}
module.exports={isActive};
