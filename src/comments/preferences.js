// A view preference, not document content. False is the default for a new file.
class CommentPreferences {
  constructor(plugin, raw) {
    this.plugin = plugin;
    this.values = Object.create(null);
    if (raw && typeof raw === "object" && !Array.isArray(raw))
      for (const [path, value] of Object.entries(raw)) if (path && typeof value === "boolean") this.values[path] = value;
  }
  get(path) { return !!path && this.values[path] === true; }
  current() { return this.plugin.settingsStore?.value.commentVisibility || this.values; }
  update(values) {
    if (this.plugin.settingsStore) {
      this.plugin.updateSettings({commentVisibility:values}).catch(error => console.error("Graphite: comment visibility save failed",error));
    } else { this.values = values; this.save(); }
  }
  views() { return this.plugin.app.workspace.getLeavesOfType("graphite-canvas").map(leaf => leaf.view); }
  refresh(paths) { for (const view of this.views()) if (paths.has(view.file?.path)) view.refreshCommentVisibility?.(); }
  set(path, visible) {
    if (!path || typeof visible !== "boolean" || (this.current()[path] === true) === visible) return false;
    this.update({...this.current(),[path]:visible});
    if (!this.plugin.settingsStore) { this.refresh(new Set([path])); this.plugin.backlinksAdapter?.refresh(); }
    return true;
  }
  rename(oldPath, path) {
    const affected = new Set(),values = {...this.current()};
    for (const key of Object.keys(values)) if (key === oldPath || key.startsWith(`${oldPath}/`)) {
      const next = path + key.slice(oldPath.length);
      values[next] = values[key]; delete values[key]; affected.add(next);
    }
    // Files without a stored override still need their open HUD refreshed.
    this.refresh(new Set([...affected, path]));
    if (affected.size) this.update(values);
  }
  remove(path) {
    let changed = false;const values={...this.current()};
    for (const key of Object.keys(values)) if (key === path || key.startsWith(`${path}/`)) { delete values[key]; changed = true; }
    if (changed) this.update(values);
  }
  save() { this.plugin.persistSettings().catch(error => console.error("Graphite: comment visibility save failed", error)); }
}
module.exports = { CommentPreferences };
