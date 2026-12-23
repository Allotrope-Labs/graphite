const { tr } = require("../../engine/i18n");
const { get, put } = require('./normalize');
// UTF-16 offsets refer to the prepared string used for splicing. The exact
// adapter text is retained separately for the comparison inside process().
// Only scan new images, after JSON.parse has validated the full grammar.
function fields(text, start) {
  const result = new Map();
  let i = start;
  const space = () => { while (text.charCodeAt(i) <= 32) i++; };
  const string = () => {
    i++;
    while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
    i++;
  };
  space();
  if (text[i++] !== '{') return result;
  for (;;) {
    space();
    if (text[i] === '}') return result;
    const keyStart = i;
    string();
    const key = JSON.parse(text.slice(keyStart, i));
    if (result.has(key)) throw new Error(tr("Повторяющееся поле в настройках Graphite", "Duplicate field in Graphite settings"));
    space(); i++; space();
    const from = i;
    let depth = 0;
    while (i < text.length) {
      const c = text[i];
      if (!depth && (c === ',' || c === '}')) break;
      if (c === '"') { string(); continue; }
      if (c === '[' || c === '{') depth++;
      if (c === ']' || c === '}') depth--;
      i++;
    }
    let to = i;
    while (text.charCodeAt(to - 1) <= 32) to--;
    result.set(key, { from, to });
    if (text[i++] === '}') return result;
  }
}

const penKeys = ['width','smoothing','color','penType'];
function penOnly(paths) {
  return paths.length > 0 && paths.every(path => penKeys.some(key => path === `penSettings.${key}`));
}

// Only independent shared preferences can be spliced. Device fields never
// enter this map; missing keys and migrations still need a full save.
const setupKeys = new Set(['beginnerMode','canvasCursorStyle','menuSide','quickEditEnabled','quickSetupEnabled',
  'newCanvasMode','onlineContentEnabled','tutorialSheetsAutoUpdate','onboardingState','tutorialOffer']);
const setupGroups = new Map([['penDefaults',['width','smoothing']],['appearance',['accent','baseInk']]]);
function preferenceSpans(text, offset, large) {
  const spans = new Map();
  // Traverse in file order so the same pass can adjust offsets after each edit.
  for (const [key, span] of fields(text, offset)) {
    if (large && setupKeys.has(key)) spans.set(key, span);
    const childKeys = key === 'penSettings' ? penKeys : large && setupGroups.get(key);
    if (childKeys) for (const [child, range] of fields(text, span.from)) {
      if (childKeys.includes(child)) spans.set(`${key}.${child}`, range);
    }
  }
  return spans;
}

// Obsidian pretty-prints every coordinate on a separate line. On Windows even
// a single non-ASCII label can make encoding the entire file block the renderer.
// Prepare once on load. Keep all tokens (including unknown large integers and
// duplicate keys nested in extensions) instead of re-serializing parsed data.
function compactCalibration(text) {
  if (!/[\n\r\t\u0080-\uffff]| {2}/.test(text)) return text;
  const bytes = new Uint8Array(Math.min(text.length, 1024 * 1024));
  const decoder = new TextDecoder(), chunks = [];
  let length = 0, quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (!quoted && c <= 32) continue;
    if (length + 6 > bytes.length) {
      chunks.push(decoder.decode(bytes.subarray(0,length))); length = 0;
    }
    if (c === 34) quoted = !quoted;
    if (c === 92) {
      bytes[length++] = c; bytes[length++] = text.charCodeAt(++i);
    } else if (c < 128) bytes[length++] = c;
    else {
      bytes[length++] = 92; bytes[length++] = 117;
      for (let shift = 12; shift >= 0; shift -= 4) {
        const digit = (c >> shift) & 15;
        bytes[length++] = digit + (digit < 10 ? 48 : 87);
      }
    }
  }
  chunks.push(decoder.decode(bytes.subarray(0,length)));
  return chunks.join('');
}

class PenFile {
  constructor(adapter, path) { this.adapter = adapter; this.path = path; }
  async load() {
    const text = await this.adapter.read(this.path);
    if (text === this.image?.text) return this.image.raw;
    const offset = text.charCodeAt(0) === 0xfeff ? 1 : 0;
    const raw = JSON.parse(text.slice(offset));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(tr("Некорректный файл настроек Graphite", "Invalid Graphite settings file"));
    const large = text.length >= 256 * 1024 && (raw.symbols?.samples?.length || raw.symbols?.debugSamples?.length);
    const prepared = large ? text.slice(0,offset) + compactCalibration(text.slice(offset)) : text;
    const spans = preferenceSpans(prepared, offset, large);
    this.image = { text, raw, spans, prepared };
    return raw;
  }
  canCommit(paths) {
    return !!this.image && paths.length > 0 && paths.every(path => this.image.spans.has(path));
  }
  async commit(paths, next) {
    if (!this.canCommit(paths)) return 'fallback';
    const base = this.image, keys = new Set(paths);
    const source = base.prepared ?? base.text;
    let text = '', cursor = 0;
    const spans = new Map(), raw = { ...base.raw };
    for (const [key, {from, to}] of base.spans) {
      text += source.slice(cursor, from);
      const start = text.length;
      if (keys.has(key)) {
        const value = get(next, key);
        put(raw, key, value);
        text += JSON.stringify(value);
      } else text += source.slice(from, to);
      spans.set(key, { from:start, to:text.length });
      cursor = to;
    }
    text += source.slice(cursor);
    let conflict = false, submitted = false, result;
    try {
      result = await this.adapter.process(this.path, current => {
        if (this.image !== base || current !== base.text) {
          conflict = true;
          throw new Error(tr("Настройки изменились во время записи", "Settings changed while Graphite was saving them."));
        }
        submitted = true;
        return text;
      });
      if (!submitted || result !== text) throw new Error(tr("Не удалось подтвердить запись настроек", "Couldn’t confirm that your settings were saved."));
    } catch (error) {
      if (conflict) return 'retry';
      if (!submitted) throw error;
      // The host may have completed the write before reporting an I/O error.
      let actual;
      try { actual = await this.adapter.read(this.path); }
      catch (cause) {
        this.image = null;
        throw Object.assign(new Error(tr("Не удалось проверить запись. Откройте настройки Graphite для повторной проверки.", "Couldn’t verify the save. Open Graphite settings to check again."), {cause}), {code:'SETTINGS_UNVERIFIED'});
      }
      if (actual === base.text) throw error;
      if (actual !== text) return 'retry';
    }
    this.image = { text, spans, raw };
    return 'saved';
  }
}
module.exports = { PenFile, penOnly };
