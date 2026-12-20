const { tr } = require("../../engine/i18n");
const { parseFileLink } = require("../../engine/file-links");
const { normalizeTarget } = require("../../engine/markdown-embeds");
const MAX_SOURCE = 300000, MAX_RENDER = 120000, MAX_EMBEDS = 32, MAX_DEPTH = 3;
const key = value => value.trim().replace(/\s+/g, " ").toLowerCase();

// Vault resources use slash-separated paths on every platform. Keep resolving
// nested note resources independent of Node's desktop-only path module.
function sourceRelativePath(sourcePath, resource) {
  const directory = sourcePath.slice(0, sourcePath.lastIndexOf("/") + 1), parts = [];
  for (const part of (directory + resource).split("/")) {
    if (!part || part === ".") continue;
    if (part === ".." && parts.length && parts.at(-1) !== "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/") || ".";
}

function outline(text, cache = {}) {
  const parsed = sourceHeadings(text), cached = cache.headings;
  const headingKey = value => key(value.replace(/!?\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*_`]/g, ""));
  const current = Array.isArray(cached) && cached.length === parsed.length && cached.every((heading, i) =>
    heading.position?.start?.line === parsed[i].position.start.line && heading.level === parsed[i].level && headingKey(heading.heading) === headingKey(parsed[i].heading));
  const headings = current ? cached : parsed;
  const stack = [], entries = [];
  for (const heading of headings) {
    const line = heading.position?.start?.line;
    if (!Number.isInteger(line) || !heading.heading || !Number.isFinite(heading.level)) continue;
    while (stack.length && stack.at(-1).level >= heading.level) stack.pop();
    const ancestry = stack.map(item => item.heading);
    const entry = { heading: heading.heading, level: heading.level, line, ancestry, position: heading.position };
    entries.push(entry); stack.push(entry);
  }
  for (const entry of entries) {
    const matches = entries.filter(item => key(item.heading) === key(entry.heading) && JSON.stringify(item.ancestry.map(key)) === JSON.stringify(entry.ancestry.map(key)));
    entry.locator = { kind: "heading", heading: entry.heading, ancestry: entry.ancestry, line: entry.line, occurrence: matches.indexOf(entry), duplicates: matches.length };
  }
  return entries;
}

function sourceHeadings(text) {
  const lines = text.split(/\r?\n/), headings = []; let fence = null, frontmatter = lines[0] === "---";
  for (let line = 0; line < lines.length; line++) {
    const value = lines[line];
    if (frontmatter) { if (line && /^(---|\.\.\.)\s*$/.test(value)) frontmatter = false; continue; }
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(value);
    if (marker) { if (!fence) fence = marker[1]; else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null; continue; }
    if (fence || /^ {4}/.test(value)) continue;
    const atx = /^\s{0,3}(#{1,6})\s+(.+?)(?:\s+#+\s*)?$/.exec(value), setext = line && /^\s{0,3}(=+|-+)\s*$/.exec(value);
    if (atx) headings.push({ heading: atx[2], level: atx[1].length, position: { start: { line } } });
    else if (setext && lines[line - 1].trim() && !/^\s*[#>\-*]/.test(lines[line - 1])) headings.push({ heading: lines[line - 1].trim(), level: setext[1][0] === "=" ? 1 : 2, position: { start: { line: line - 1 } } });
  }
  return headings;
}

// Markdown syntax inside code/comments is literal, including apparent embeds.
function proseRanges(text) {
  const ranges = [], pattern = /(^[ \t]{0,3}(`{3,}|~{3,})[^\n]*(?:\n|$)[\s\S]*?(?:^[ \t]{0,3}\2[ \t]*(?:\n|$)|(?![\s\S]))|^(?: {4}|\t)[^\n]*(?:\n|$)|(`+)[\s\S]*?\3(?!`)|<!--[\s\S]*?(?:-->|(?![\s\S])))/gm;
  let offset = 0;
  for (const match of text.matchAll(pattern)) { if (match.index > offset) ranges.push([offset, match.index]); offset = match.index + match[0].length; }
  if (offset < text.length) ranges.push([offset, text.length]); return ranges;
}

function selectContent(text, cache, locator = { kind: "file" }) {
  const headings = outline(text, cache), lines = text.split(/\r?\n/);
  if (locator.kind === "file") return { text, headings, line: 0 };
  if (locator.kind === "block") {
    const block = cache?.blocks?.[locator.id];
    if (!block?.position) throw new Error(tr("Блок не найден", "Block not found"));
    const { start, end } = block.position;
    if (!Number.isInteger(start.line) || !Number.isInteger(end.line) || start.line < 0 || end.line >= lines.length || start.line > end.line) throw new Error(tr("Блок не найден · обновите источник", "Block not found. Refresh the source note."));
    const content = Number.isFinite(start.offset) && Number.isFinite(end.offset) ? text.slice(start.offset, end.offset) :
      lines.slice(start.line, end.line + 1).map((line, i) => i === 0 ? line.slice(start.col || 0) : line).join("\n");
    const marker = new RegExp(`\\s*\\^${locator.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`);
    if (!marker.test(content)) throw new Error(tr("Блок не найден · обновите источник", "Block not found. Refresh the source note."));
    return { text: content.replace(marker, ""), headings, line: start.line };
  }
  let candidates = headings.filter(item => key(item.heading) === key(locator.heading));
  if (locator.ancestry?.length || Number.isInteger(locator.line)) candidates = candidates.filter(item => JSON.stringify(item.ancestry.map(key)) === JSON.stringify((locator.ancestry || []).map(key)));
  if (candidates.length > 1 || locator.duplicates > 1) {
    // Duplicate sections cannot be safely relocated by a line number after an
    // edit. Preserve a duplicated locator only while its exact position holds.
    if (candidates.length !== locator.duplicates || !Number.isInteger(locator.line)) throw new Error(tr("Раздел неоднозначен", "More than one heading matches this link"));
    candidates = candidates.filter(item => item.line === locator.line && item.locator.occurrence === locator.occurrence);
  }
  if (candidates.length !== 1) throw new Error(candidates.length ? tr("Раздел неоднозначен", "More than one heading matches this link") : tr("Раздел не найден", "Heading not found"));
  const selected = candidates[0], index = headings.indexOf(selected), next = headings.slice(index + 1).find(item => item.level <= selected.level);
  return { text: lines.slice(selected.line, next ? next.line : lines.length).join("\n"), headings, line: selected.line, locator: selected.locator };
}

class MarkdownResolver {
  constructor(app) { this.app = app; }
  file(linkText, sourcePath) {
    const parsed = parseFileLink(linkText); if (!parsed) throw new Error(tr("Недопустимая внутренняя ссылка", "Invalid internal link"));
    const path = parsed.linkText.split("#")[0];
    const file = path ? this.app.metadataCache.getFirstLinkpathDest(path, sourcePath) : this.app.vault.getAbstractFileByPath(sourcePath);
    if (!file || file.extension?.toLowerCase() !== "md") throw new Error(tr("Markdown-файл не найден", "Markdown file not found"));
    return file;
  }
  async resolve(value, sourcePath) {
    const target = normalizeTarget(value); if (!target) throw new Error(tr("Выберите Markdown-заметку", "Choose a Markdown note"));
    const file = this.file(target.linkText, sourcePath), path = file.path;
    if (file.stat?.size > MAX_SOURCE * 4) throw new Error(tr("Заметка слишком велика для встраивания · откройте исходник", "This note is too large to embed. Open the original instead."));
    const text = await this.app.vault.cachedRead(file);
    if (file.path !== path || this.app.vault.getAbstractFileByPath(path) !== file) throw new Error(tr("Источник изменился · обновите выбор", "The source changed. Select it again."));
    if (text.length > MAX_SOURCE) throw new Error(tr("Заметка слишком велика для встраивания · откройте исходник", "This note is too large to embed. Open the original instead."));
    const cache = this.app.metadataCache.getFileCache(file) || {}, selected = selectContent(text, cache, target.locator);
    if (selected.text.length > MAX_RENDER) throw new Error(tr("Раздел слишком велик для встраивания · выберите меньший раздел", "This section is too large to embed. Choose a shorter section."));
    const result = { ...selected, file, path, target: { ...target, locator: selected.locator || target.locator }, sourceText: text, mtime: file.stat?.mtime, cache };
    result.renderText = await this.guard(selected.text, path, new Set([path]), 0, { count: 0, remaining: MAX_RENDER - selected.text.length });
    if (result.renderText.length > MAX_RENDER) throw new Error(tr("Вложения слишком велики для встраивания · откройте исходник", "These attachments are too large to embed. Open the original note instead."));
    return result;
  }
  async guard(text, sourcePath, ancestors, depth, budget) {
    const ranges = proseRanges(text), pattern = /!\[\[([^\]\n]+)\]\]|!\[[^\]\n]*\]\(\s*(<[^>]+>|[^\s)]+)(?:\s+"[^"]*")?\s*\)/g;
    const matches = [...text.matchAll(pattern)].filter(match => ranges.some(([start, end]) => match.index >= start && match.index < end));
    let result = "", offset = 0;
    for (const match of matches) {
      result += text.slice(offset, match.index); offset = match.index + match[0].length;
      let destination = (match[1] || match[2].replace(/^<|>$/g, "")).split("|")[0];
      try { destination = decodeURI(destination); } catch {}
      const linkpath = destination.split("#")[0];
      const file = linkpath ? this.app.metadataCache.getFirstLinkpathDest(linkpath, sourcePath) : this.app.vault.getAbstractFileByPath(sourcePath);
      if (!file || !/^(md|gph|graphite)$/i.test(file.extension)) { result += match[0]; continue; }
      const link = `[[${file.path}${destination.includes("#") ? "#" + destination.split("#").slice(1).join("#") : ""}]]`;
      if (file.extension.toLowerCase() !== "md" || ancestors.has(file.path) || depth >= MAX_DEPTH || ++budget.count > MAX_EMBEDS) {
        result += tr("\n> Вложение ограничено: {0}\n", "\n> Embed limit reached: {0}\n", link); continue;
      }
      if (file.stat?.size > MAX_RENDER * 4) { result += tr("\n> Открыть большое вложение: {0}\n", "\n> Open large attachment: {0}\n", link); continue; }
      const nested = await this.app.vault.cachedRead(file);
      if (nested.length > budget.remaining || nested.length > MAX_RENDER) { result += tr("\n> Открыть большое вложение: {0}\n", "\n> Open large attachment: {0}\n", link); continue; }
      budget.remaining -= nested.length;
      try {
        const target = normalizeTarget({ linkText: file.path + (destination.includes("#") ? "#" + destination.split("#").slice(1).join("#") : "") }), selected = selectContent(nested, this.app.metadataCache.getFileCache(file) || {}, target.locator);
        const guarded = await this.guard(selected.text, file.path, new Set([...ancestors, file.path]), depth + 1, budget);
        // Nested resources must resolve in the nested note, not in the drawing.
        const absolute = proseRanges(guarded).reduceRight((text, [start, end]) => text.slice(0, start) + guarded.slice(start, end).replace(/(!?\[\[)([^\]\n]+)(\]\])/g, (all, open, value, close) => {
          const parts = value.split("|"), targetPath = parts[0].split("#")[0], targetFile = targetPath ? this.app.metadataCache.getFirstLinkpathDest(targetPath, file.path) : file;
          return targetFile ? `${open}${targetFile.path}${parts[0].includes("#") ? "#" + parts[0].split("#").slice(1).join("#") : ""}${parts.length > 1 ? "|" + parts.slice(1).join("|") : ""}${close}` : all;
        }).replace(/(!?\[[^\]\n]*\]\()(<?)([^\s)>]+)(>?)([^)]*\))/g, (all, open, left, value, right, close) => {
          if (/^[a-z][a-z\d+.-]*:|^\/\//i.test(value)) return all;
          const hash = value.indexOf("#"), resource = hash < 0 ? value : value.slice(0, hash), suffix = hash < 0 ? "" : value.slice(hash);
          let decoded = resource; try { decoded = decodeURI(resource); } catch {}
          const resolved = resource ? this.app.metadataCache.getFirstLinkpathDest(decoded, file.path) : file;
          const absolutePath = resolved?.path || sourceRelativePath(file.path, decoded);
          return `${open}${left}${encodeURI(absolutePath).replace(/#/g, "%23")}${suffix}${right}${close}`;
        }) + text.slice(end), guarded);
        result += `\n> ${link}\n\n${absolute}\n`;
      } catch { result += tr("\n> Вложенный раздел не найден: {0}\n", "\n> Embedded section not found: {0}\n", link); }
    }
    return result + text.slice(offset);
  }
}
module.exports = { MarkdownResolver, outline, selectContent, MAX_RENDER };
