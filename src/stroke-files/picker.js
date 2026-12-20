const { tr } = require("../../engine/i18n");
const { StrokeTagPicker, ellipseSelection } = require("../stroke-tags/picker");
const { parseFileLink } = require("../../engine/file-links");
const { webQuery, webLabel } = require('../../engine/web-links');
const { strokeIdentityIds } = require('../../engine/stroke-identity');
const { selectableInk } = require('../comments/visibility');
let sequence = 0;
const { FileCatalog } = require("./catalog");
const { MENU_MOTION, playMenuEntrance } = require("../menu-motion");
const TREE_MOTION = { duration: 180, easing: "cubic-bezier(.2,.7,.2,1)" };

// Share the proven pen-scroll, IME, keyboard and pointer-capture implementation.
class StrokeFilePicker extends StrokeTagPicker {
  constructor(view, setIcon, {allowWeb=false}={}) {
    super(view); this.setIcon = setIcon; this.leavingRows = new Map();this.allowWeb=allowWeb;
  }
  fromEllipse(shape) {
    const sourceIds = ellipseSelection(this.view, shape);
    return sourceIds.length ? this.open(sourceIds, { ellipseId: shape.id, parent: this.view.alternativeMenu.menuEl }) : false;
  }
  open(sourceIds, options = {}) {
    this.view.tagPicker?.close(false);
    this.replacing = options.target || null;
    const result = super.open(sourceIds, { ...options, actionId:options.actionId || "stroke-files", entrance: false });
    if(!result)return false;
    this.element.classList.add("graphite-file-picker");
    this.headingTitle.textContent = this.replacing ? tr("Изменить ссылку", "Edit link") : tr("Ссылки на файлы", "File links"); this.clearButton.hidden = true;
    this.element.setAttribute("aria-label", this.replacing ? tr("Изменить адресата", "Change destination") : tr("Ссылки на заметки/файлы", "Links to notes and files"));
    this.input.placeholder = tr("Папка, файл или [[ссылка#раздел|подпись]]", "Folder, file, or [[Note#Heading|Label]]");
    this.input.setAttribute("aria-label", tr("Поиск файла или внутренняя ссылка", "Find a file or paste an internal link"));
    this.list.setAttribute("aria-label", tr("Папки и файлы", "Folders and files"));
    this.list.setAttribute("role", "tree");
    if(this.allowWeb){
      this.session.members=this.memberKey();
      this.headingTitle.textContent=this.replacing?tr("Изменить ссылку", "Edit link"):tr("Файлы и сайты", "Files and websites");
      this.element.setAttribute('aria-label',this.headingTitle.textContent);
      this.input.placeholder=tr("Файл, [[заметка]] или https://…", "File, [[Note]], or https://…");
      this.input.setAttribute('aria-label',tr("Поиск файла, внутренняя ссылка или адрес сайта", "Find a file or paste an internal link or web address"));
      this.list.setAttribute('aria-label',tr("Папки, файлы и сайты", "Folders, files, and websites"));
      this.hint.id=`graphite-destination-hint-${++sequence}`;
      this.input.setAttribute('aria-describedby',this.hint.id);
      this.input.addEventListener('paste',event=>{
        const text=event.clipboardData?.getData('text/plain');
        if(text && /[\r\n\u2028\u2029]/.test(text)){
          event.preventDefault();this.pasteError=true;this.refresh();
        }
      });
      if(this.replacing){this.input.value=this.replacing.url || this.replacing.linkText;this.refresh();this.input.select?.();}
    }
    const vault = this.view.app.vault;
    this.catalogEvents = ["create", "delete", "rename"].map(name => vault.on?.(name, () => {
      this.files = null; this.refresh();
    })).filter(Boolean);
    if (options.keyboard) this.input.focus({ preventScroll: true });
    if (options.entrance !== false) playMenuEntrance(this.view, this.element);
    return result;
  }
  pickerClass() { return "graphite-tag-picker graphite-file-picker"; }
  catalogFiles(source) {
    const cache = this.view.app.metadataCache;
    return this.view.app.vault.getFiles().filter(file => file.path !== source).map(file => ({ file,
      linkText: cache.fileToLinktext(file, source, true), search: `${file.basename} ${file.path}`.toLowerCase() }));
  }
  get destinations() { return this.allowWeb ? this.view.engine.destinations : this.view.engine.files; }
  memberKey() {
    const strokes=this.view.engine.files.resolve(this.session.sourceIds);
    if(!strokes.length || selectableInk(this.view,strokes).length!==strokes.length)return null;
    return JSON.stringify(strokes.map(strokeIdentityIds).map(ids=>ids.sort()).sort());
  }
  edit(change) {
    const session=this.session;
    if(this.allowWeb && (!session?.members || session.document!==this.view.engine.document || this.view.session?.readOnly ||
        this.view.session?.conflict || this.view.storageBusy || this.memberKey()!==session.members ||
        session.scope && !session.scope.allows(session.actionId))) {
      this.close(false);this.view.destinationNotice?.(tr("Выбор изменился. Откройте ссылки заново.", "Your selection changed. Reopen the links to continue."));return false;
    }
    return super.edit(change);
  }
  chipKey(item) { return item.key || `file:${item.linkText}`; }
  catalogSelection() {
    const keys=this.session.chipKeys ||= new Map();
    return this.destinations.selection(this.session.sourceIds).map(target => {
      const key=this.chipKey(target);
      if(!keys.has(key))keys.set(key,`destination-${++sequence}`);
      const removeKey=keys.get(key);
      if(target.kind!=='web')return {...target,removeKey,tag:target.linkText};
      const {host,path}=webLabel(target);
      return {...target,removeKey,tag:`${host}${path==='/'?'':path}`,removeLabel:tr("Убрать сайт {0}, {1}", "Remove web link to {0}, {1}", host, path)};
    });
  }
  filterInput() {
    this.pasteError=false;
    if(!this.allowWeb || !webQuery(this.input.value))this.list.scrollTop=0;
    this.refresh();
  }
  error(message) {
    this.hint.textContent=message;this.hint.classList.add('is-error');this.input.setAttribute('aria-invalid','true');return false;
  }
  showWeb(query) {
    if(!this.webRow)this.catalogScroll=this.list.scrollTop;
    const text=this.input.value;
    const key=this.webRow?.text===text ? this.webRow.key : `site:${++sequence}`;
    this.webRow={key,text,query};this.visibleFilter=null;this.list.scrollTop=0;
    this.selection=this.catalogSelection();this.clearButton.hidden=true;this.footer.hidden=true;
    this.byLink=new Map();this.filtered=[];
    if(query.error){
      if(query.incomplete)this.hint.textContent=tr("Допишите адрес сайта", "Finish entering the web address");else this.error(query.error);
    }else{
      const {host,path}=webLabel(query),assigned=this.selection.find(t=>t.url===query.url);
      const description=this.replacing ? tr("Заменить · {0}", "Replace link · {0}", path) : !assigned ? tr("Прикрепить сайт · {0}", "Add web link · {0}", path) : assigned.count===assigned.total ?
        tr("Уже прикреплён · Нажмите, чтобы убрать", "Already linked · Tap to remove") : tr("Назначен {0} из {1} · Добавить остальным", "Linked to {0} of {1} · Add to the rest", assigned.count, assigned.total);
      this.byLink.set(key,{key,depth:0,name:host,description,url:query.url});this.filtered=[key];
      const instruction=!this.replacing && assigned?.count===assigned?.total && assigned ? tr("Enter оставит ссылку · Тап по результату уберёт её", "Press Enter to keep the link · Tap the result to remove it") :
        tr("Enter или тап по результату — ", "Press Enter or tap the result to ")+(this.replacing?tr("заменить", "replace the link"):tr("прикрепить", "add the link"));
      this.hint.textContent=instruction+(this.view.engine.document.publishedVersion===7?'':tr(" · После сохранения понадобится поддержка сайтов. Сначала обновите Graphite на всех устройствах.", " · Once saved, this drawing will require web link support. Update Graphite on all your devices first."));
    }
    this.renderAssigned();this.renderRows();
  }
  catalogRoot() { return this.view.app.vault.getRoot?.(); }
  catalogRows(filter) { return this.tree.visible(filter, this.expandedFolders, this.searchCollapsed); }
  catalogHint() { return this.replacing ? tr("Выберите новую цель · Esc сохранит прежнюю", "Choose a new destination · Press Esc to keep the current one") : tr("Папка — раскрыть · файл — добавить или снять", "Tap a folder to expand it or a file to add or remove its link"); }
  emptyText() { return this.webRow ? '' : tr("Нет совпадений · вставьте внутреннюю ссылку", "No matches · Try pasting an internal link"); }
  iconFor(item) { return item.url ? 'external-link' : item.folder ? "folder" : /^(gph|graphite)$/i.test(item.file.extension) ? "pencil" : item.file.extension === "md" ? "file-text" : "file"; }
  refresh(motion = null) {
    if (!this.session) return;
    if (this.view.motionQuery?.matches) for (const element of [...this.animations.keys()]) this.stopAnimation(element);
    this.input.removeAttribute('aria-invalid');this.hint.classList.remove('is-error');
    const query=this.allowWeb && (this.pasteError ? {error:tr("Вставьте один адрес без переноса строки", "Paste one address on a single line")} : webQuery(this.input.value));
    if(query)return this.showWeb(query);
    if(this.webRow){this.webRow=null;this.byLink=this.tree?.byKey;}
    const source = this.view.file?.path || "";
    if (!this.files || this.catalogSource !== source) {
      this.catalogSource = source;
      this.files = this.catalogFiles(source);
      this.tree = new FileCatalog(this.files, this.catalogRoot());
      this.byLink = this.tree.byKey;
      this.expandedFolders = new Set([...(this.expandedFolders || [])].filter(key => this.byLink.get(key)?.folder));
      this.visibleFilter = null;
    }
    const filter = this.input.value.toLowerCase();
    const restore=!filter && this.catalogScroll!=null ? this.catalogScroll : null;
    this.catalogScroll=null;
    if (filter !== this.visibleFilter) {
      if (filter !== this.searchFilter) { this.searchFilter = filter;this.searchCollapsed = new Set(); }
      this.filtered = this.catalogRows(filter).map(item => item.key);
      this.visibleFilter = filter;
      this.list.scrollTop = Math.min(this.list.scrollTop, Math.max(0, this.filtered.length * 48 - (this.list.clientHeight || 240)));
    }
    this.selection = this.catalogSelection();
    this.clearButton.hidden = true; this.footer.hidden = true;
    this.hint.classList.remove("is-error");
    this.hint.textContent = this.catalogHint();
    this.renderAssigned(); this.renderRows(motion);
    if(restore){this.list.scrollTop=restore;this.renderRows();}
  }
  captureRows() {
    if (this.view.motionQuery?.matches || !this.element.animate) return null;
    const top = this.list.getBoundingClientRect().top;
    return new Map([...this.leavingRows.values(), ...this.rows.children].filter(row => row.dataset.tag).map(row =>
      [row.dataset.tag, { row, top: row.getBoundingClientRect().top - top, opacity: this.win.getComputedStyle(row).opacity || "1" }]));
  }
  stopRow(row) { this.stopAnimation(row); if (row.firstChild) this.stopAnimation(row.firstChild); }
  renderRows(motion = null) {
    if (!this.session) return;
    // Scrolling/filtering discards decorative exits; it never replays entry
    // effects for recycled virtual rows.
    if (!motion) for (const row of [...this.leavingRows.values()]) this.stopRow(row);
    const previous = new Map([...this.rows.children].map(row => [row.dataset.tag, row])), visible = new Set();
    if (motion) for (const [key, before] of motion) previous.set(key, before.row);
    const selection = new Map(this.selection.map(target => [target.url || target.linkText, target]));
    const start = Math.max(0, Math.floor(this.list.scrollTop / 48) - 3), end = Math.min(this.filtered.length, start + Math.ceil((this.list.clientHeight || 240) / 48) + 7);
    this.rows.style.height = `${Math.max(48, this.filtered.length * 48)}px`;
    for (let i = start; i < end; i++) {
      const item = this.byLink.get(this.filtered[i]); if (!item) continue;
      const selected = selection.get(item.url || item.linkText), full = !!selected && selected.count === selected.total;
      const row = previous.get(item.key) || this.doc.createElement("button"); row.type = "button"; row.className = `graphite-tag-row graphite-catalog-row graphite-file-row${item.folder ? " is-folder" : ""}`;
      const oldState = row.dataset.state, before = motion?.get(item.key);
      if (motion || row.style.top !== `${i * 48}px`) this.stopRow(row);
      row.disabled = false; row.removeAttribute("aria-hidden");
      row.dataset.tag = item.key; row.style.top = `${i * 48}px`;row.style.setProperty("--graphite-file-indent", `${item.depth * 14}px`);
      row.setAttribute("role", "treeitem");row.setAttribute("aria-level", String(item.depth + 1));row.setAttribute("aria-selected", String(full));
      if (item.folder) row.setAttribute("aria-expanded", String(this.isExpanded(item.key)));
      else row.removeAttribute("aria-expanded");
      row.dataset.state = item.folder ? "none" : selected ? full ? "full" : "partial" : "none";
      visible.add(row);
      if (!row.firstChild) {
        const icon = this.doc.createElement("span"); icon.className = "graphite-file-icon";
        this.setIcon?.(icon, this.iconFor(item));
        const label = this.doc.createElement("span"), name = this.doc.createElement("span"), path = this.doc.createElement("small");
        name.className = "graphite-file-name";
        label.append(name, path); row.append(icon, label);
      }
      row.children[1].children[0].textContent = item.name;
      if(item.url)row.children[1].dir='ltr';
      row.children[1].children[1].textContent = item.description ?? (item.folder ? tr("Папка", "Folder") : item.file.path);
      if (row.parentNode !== this.rows) this.rows.appendChild(row);
      if (motion) {
        const dy = before ? before.top - (i * 48 - this.list.scrollTop) : -6;
        if (!before || Math.abs(dy) > .5 || Number(before.opacity) < 1) this.animate(row,
          [{ opacity: before?.opacity || 0, transform: `translateY(${dy}px)` }, { opacity: 1, transform: "none" }], undefined, TREE_MOTION);
      }
      if (!item.folder && oldState && oldState !== row.dataset.state) this.animate(row.firstChild,
        [{ transform: "scale(1)" }, { transform: "scale(.82)" }, { transform: "scale(1)" }], undefined, { ...MENU_MOTION, duration: 140 });
    }
    const remaining = motion ? new Set(this.filtered) : null, height = this.list.clientHeight || 240;
    for (const row of previous.values()) if (!visible.has(row)) {
      const before = motion?.get(row.dataset.tag);
      this.stopRow(row);
      if (before && !remaining.has(row.dataset.tag) && before.top > -46 && before.top < height) {
        if (!this.rowExitLayer) {
          this.rowExitLayer = this.doc.createElement("div"); this.rowExitLayer.className = "graphite-file-row-exits";
          this.rowExitLayer.setAttribute("aria-hidden", "true"); this.rowExitLayer.inert = true; this.element.appendChild(this.rowExitLayer);
        }
        this.rowExitLayer.style.height = `${height}px`;
        const key = row.dataset.tag;
        row.disabled = true; row.setAttribute("aria-hidden", "true"); row.style.top = `${before.top}px`;
        this.rowExitLayer.appendChild(row); this.leavingRows.set(key, row);
        this.animate(row, [{ opacity: before.opacity, transform: "none" }, { opacity: 0, transform: "translateY(-6px)" }], () => {
          row.remove(); this.leavingRows.delete(key);
          if (!this.leavingRows.size) { this.rowExitLayer?.remove(); this.rowExitLayer = null; }
        }, TREE_MOTION);
      } else row.remove();
    }
    [...visible].forEach((row, index) => { if (this.rows.children[index] !== row) this.rows.insertBefore(row, this.rows.children[index] || null); });
    if (!this.filtered.length) { const empty = this.doc.createElement("div"); empty.className = "graphite-tag-empty"; empty.textContent = this.emptyText(); this.rows.appendChild(empty); }
    this.updateScrollIndicator();
  }
  updateScrollIndicator() {
    const height = this.list.clientHeight || 240, total = Math.max(height, this.filtered.length * 48), thumb = Math.max(24, height * height / total);
    this.scrollTrack.hidden = total <= height; this.scrollTrack.style.height = `${height}px`; this.scrollThumb.style.height = `${thumb}px`;
    this.scrollThumb.style.transform = `translateY(${Math.max(0, this.list.scrollTop) / (total - height || 1) * (height - thumb)}px)`;
  }
  apply(value) {
    if (!this.session || this.composing) return false;
    if(this.pasteError)return false;
    const web=this.allowWeb && webQuery(value);
    if(web?.error)return this.error(web.error);
    if(web && Object.hasOwn(this.view.engine.document.extraData,'webLinks'))return this.error(tr("В рисунке уже есть расширение webLinks. Сохраните копию для проверки.", "This drawing already has a webLinks extension. Save a copy to check it."));
    const parsed = web || parseFileLink(value);
    if (!parsed) { this.hint.textContent = tr("Введите внутреннюю ссылку на файл", "Enter an internal link to a file"); this.hint.classList.add("is-error"); return false; }
    if (!web && this.isCurrentFile(parsed.linkText)) return this.error(tr("Нельзя создать ссылку на текущий файл", "You can’t link a drawing to itself"));
    const session = this.session, replacing = this.replacing;
    const changed=this.edit(options => replacing ? this.destinations.replace(session.sourceIds, replacing, parsed, options) : this.destinations.add(session.sourceIds, parsed, options));
    if(this.session!==session)return false;
    if(!changed && web && !replacing){this.hint.textContent=tr("Уже прикреплён", "Already linked");return false;}
    if(!changed && replacing && (replacing.url || replacing.linkText)!==(parsed.url || parsed.linkText))return this.error(tr("Адресат изменился. Откройте редактор заново.", "The destination changed. Reopen the link editor."));
    this.input.value = "";
    if (replacing) { this.close(false); this.view.strokeLinks?.refreshFileTargets(); }
    else this.refresh();
    return true;
  }
  isCurrentFile(linkText) {
    const source = this.view.file?.path;if (!source) return false;
    const path = linkText.split("#")[0];if (!path) return true;
    const target = this.view.app.metadataCache.getFirstLinkpathDest(path, source);
    if (target) return target.path === source;
    const normalize = value => {
      const parts = [];for (const part of value.replace(/\\/g, "/").split("/")) {
        if (part === "..") parts.pop();else if (part && part !== ".") parts.push(part);
      }return parts.join("/");
    };
    const candidates = [normalize(path), normalize(`${source.slice(0, source.lastIndexOf("/") + 1)}${path}`)];
    return candidates.some(candidate => candidate === source || candidate === source.replace(/\.[^/.]+$/, ""));
  }
  changed() {
    super.changed();
    if (this.session?.parent === this.view.strokeLinks?.menu?.element) this.view.strokeLinks?.refreshFileTargets();
  }
  toggle(value) {
    if(!this.session || this.composing || !this.byLink?.has(value))return;
    if(this.webRow){
      const {text,query,key}=this.webRow;
      if(value!==key || this.input.value!==text || query.error)return;
      const selected=this.selection.find(item=>item.url===query.url);
      if(!this.replacing && selected && selected.count===selected.total)this.removeTag(selected.removeKey);
      else this.apply(text);
      return;
    }
    if (this.byLink.get(value)?.folder) { this.toggleFolder(value);return; }
    const selected = this.selection.find(item => item.linkText === value);
    if (!this.replacing && selected && selected.count === selected.total) this.removeTag(value);
    else this.apply(value);
  }
  isExpanded(key) { return this.visibleFilter ? !this.searchCollapsed.has(key) : this.expandedFolders.has(key); }
  toggleFolder(key, open = !this.isExpanded(key)) {
    if (!this.session || !this.byLink.get(key)?.folder || this.isExpanded(key) === open) return;
    const motion = this.captureRows();
    if (this.visibleFilter) { if (open) this.searchCollapsed.delete(key);else this.searchCollapsed.add(key); }
    else if (open) this.expandedFolders.add(key);else this.expandedFolders.delete(key);
    // Searching reveals matching branches automatically. Clearing the query
    // restores the user's expansion state.
    this.visibleFilter = null;this.refresh(motion);
  }
  focusRow(index) {
    if (index < 0 || index >= this.filtered.length) return;
    const top = index * 48,height = this.list.clientHeight || 240;
    if (top < this.list.scrollTop) this.list.scrollTop = top;
    else if (top + 48 > this.list.scrollTop + height) this.list.scrollTop = top + 48 - height;
    this.renderRows();[...this.rows.children].find(row => row.dataset.tag === this.filtered[index])?.focus({ preventScroll: true });
  }
  removeTag(value) {
    if (value === "__close") { this.close(); return; }
    if (value === "__back") { this.close(false); this.view.strokeLinks?.refreshFileTargets(); return; }
    const target = this.selection.find(item => item.removeKey === value || item.linkText === value); if (!target) return;
    this.edit(options => this.destinations.remove(this.session.sourceIds, target, options)); if(!this.session)return;
    this.input.value = '';this.pasteError=false;this.refresh();
  }
  confirmDraft() { return true; }
  keyDown(event) {
    if (!this.session) return false;
    if (this.session.parent?.contains(event.target)) return false;
    if (event.code === "Enter" && event.target === this.input && !event.isComposing && !this.composing) {
      event.preventDefault(); event.stopPropagation(); this.apply(this.input.value); return true;
    }
    if (["ArrowLeft", "ArrowRight"].includes(event.code) && event.target !== this.input && !event.isComposing && !this.composing) {
      event.preventDefault();event.stopPropagation();
      const key = this.doc.activeElement?.dataset?.tag,item = this.byLink.get(key);if (!item) return true;
      const expanded = this.isExpanded(key);
      if (event.code === "ArrowRight" && item.folder) {
        if (!expanded) this.toggleFolder(key, true);
        else if (this.byLink.get(this.filtered[this.filtered.indexOf(key) + 1])?.parentKey === key) this.focusRow(this.filtered.indexOf(key) + 1);
      } else if (event.code === "ArrowLeft") {
        if (item.folder && expanded) this.toggleFolder(key, false);
        else if (item.parentKey) this.focusRow(this.filtered.indexOf(item.parentKey));
      }
      return true;
    }
    if (["ArrowDown", "ArrowUp", "Home", "End", "PageDown", "PageUp"].includes(event.code) && !event.isComposing && !this.composing &&
        (event.target !== this.input || event.code.startsWith("Arrow"))) {
      if (event.target === this.input && event.code === "ArrowUp") return true;
      const i = this.filtered.indexOf(this.doc.activeElement?.dataset?.tag), delta = event.code === "ArrowDown" ? 1 : event.code === "ArrowUp" ? -1 : event.code === "PageDown" ? 5 : -5;
      const index = Math.max(0, Math.min(this.filtered.length - 1, event.code === "Home" ? 0 : event.code === "End" ? this.filtered.length - 1 : i + delta));
      event.preventDefault();this.focusRow(index);return true;
    }
    return super.keyDown(event);
  }
  close(closeParent = true) {
    for (const event of this.catalogEvents || []) this.view.app.vault.offref(event);
    this.catalogEvents = []; this.files = null; this.byLink = null;this.tree = null;this.visibleFilter = null;
    this.webRow=null;this.catalogScroll=null;this.pasteError=false;
    super.close(closeParent);
    this.leavingRows.clear(); this.rowExitLayer?.remove(); this.rowExitLayer = null;
  }
}
module.exports = { StrokeFilePicker };
