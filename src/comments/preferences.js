// A view preference, not document content. False is the default for a new file.
class CommentPreferences {
  constructor(plugin, raw) {
    this.plugin = plugin;
    this.values = Object.create(null);
    if (raw && typeof raw === "object" && !Array.isArray(raw))
      for (const [path, value] of Object.entries(raw)) if (path && typeof value === "boolean") this.values[path] = value;
  }
  get(path) { return !!path && this.values[path] === true; }
  views() { return this.plugin.app.workspace.getLeavesOfType("graphite-canvas").map(leaf => leaf.view); }
  refresh(paths) { for (const view of this.views()) if (paths.has(view.file?.path)) view.refreshCommentVisibility?.(); }
  set(path, visible) {
    if (!path || typeof visible !== "boolean" || this.get(path) === visible) return false;
    this.values[path] = visible;
    this.refresh(new Set([path])); this.plugin.backlinksAdapter?.refresh(); this.save(); return true;
  }
  rename(oldPath, path) {
    const affected = new Set();
    for (const key of Object.keys(this.values)) if (key === oldPath || key.startsWith(`${oldPath}/`)) {
      const next = path + key.slice(oldPath.length);
      this.values[next] = this.values[key]; delete this.values[key]; affected.add(next);
    }
    // Files without a stored override still need their open HUD refreshed.
    this.refresh(new Set([...affected, path]));
    if (affected.size) this.save();
  }
  remove(path) {
    let changed = false;
    for (const key of Object.keys(this.values)) if (key === path || key.startsWith(`${path}/`)) { delete this.values[key]; changed = true; }
    if (changed) this.save();
  }
  save() { this.plugin.persistSettings().catch(error => console.error("Graphite: comment visibility save failed", error)); }
}
module.exports = { CommentPreferences };
