const { locale, localized } = require('../../engine/i18n');
const folderKey = path => `folder:${path}`;
const parentPath = path => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const collator = localized(() => new Intl.Collator(locale(), { numeric: true, sensitivity: "base" }));
const compare = (a, b) => Number(!!b.folder) - Number(!!a.folder) || collator().compare(a.name, b.name) || a.path.localeCompare(b.path);

// Build once per vault revision. Visible rows are a flattened, virtualizable tree;
// collapsed branches can be skipped without visiting every descendant.
class FileCatalog {
  constructor(files, root) {
    this.byKey = new Map();
    const folders = new Map([["", { children: [], depth: -1 }]]);
    const ensureFolder = path => {
      if (folders.has(path)) return folders.get(path);
      const parent = ensureFolder(parentPath(path));
      const item = { key: folderKey(path), path, name: path.split("/").pop(), folder: true, children: [], parentKey: parent.key, depth: parent.depth + 1, search: path.toLowerCase() };
      parent.children.push(item); folders.set(path, item);this.byKey.set(item.key, item);return item;
    };
    const visitFolders = folder => {
      for (const child of folder?.children || []) if (Array.isArray(child.children)) { ensureFolder(child.path);visitFolders(child); }
    };
    visitFolders(root);
    for (const file of files) {
      const parent = ensureFolder(parentPath(file.file.path));
      const item = { ...file, key: file.linkText, name: file.file.basename, path: file.file.path, parentKey: parent.key, depth: parent.depth + 1 };
      parent.children.push(item);this.byKey.set(item.key, item);
    }
    this.entries = [];
    const flatten = folder => {
      folder.children.sort(compare);
      for (const item of folder.children) {
        this.entries.push(item);if (item.folder) flatten(item);
        item.end = this.entries.length;
      }
    };
    flatten(folders.get(""));
  }
  visible(filter, expanded, collapsed = new Set()) {
    if (filter !== this.filter) {
      this.filter = filter;this.matching = new Set();
      if (filter) for (let i = this.entries.length - 1; i >= 0; i--) {
        const item = this.entries[i];
        if (item.search.includes(filter) || this.matching.has(item.key)) { this.matching.add(item.key);if (item.parentKey) this.matching.add(item.parentKey); }
      }
    }
    const rows = [];
    for (let i = 0; i < this.entries.length;) {
      const item = this.entries[i];
      if (!filter || this.matching.has(item.key)) rows.push(item);
      i = item.folder && (filter ? !this.matching.has(item.key) || collapsed.has(item.key) : !expanded.has(item.key)) ? item.end : i + 1;
    }
    return rows;
  }
}

module.exports = { FileCatalog };
