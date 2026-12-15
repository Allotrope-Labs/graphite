const {isImmutableSettings} = require('./immutable-settings');

// The document owns its detached geometry. As with history, edits replace
// geometry and sidecars, but may change record keys and stroke order in place.
const records = new WeakMap();
const profiles = new WeakMap();

// A large page normally consists almost entirely of two arrays of independent
// records. Split only between records. Leave number parsing, escape handling
// and validation (including the surrounding object) to the native JSON parser.
function* parseSteps(text, budget=131072, deferred) {
  if (text.length<=budget || !/^[\t\r\n ]*\{/.test(text)) return JSON.parse(text);
  const arrays=new Map(), outer=[];
  let depth=0, quoted=false, member=0, members=1, chunk=0, start=0, next=budget, active=null;
  for (let i=0;i<text.length;i++) {
    if (i>=next) { next=i+budget; yield; }
    const ch=text.charCodeAt(i);
    if (quoted) {
      if (ch===92) i++;
      else if (ch===34) quoted=false;
      continue;
    }
    if (ch===34) quoted=true;
    else if (ch===123 || ch===91) {
      if (depth===0) member=i+1;
      if (ch===91 && depth===1 && i-member<=64) {
        const key=/^[\t\r\n ]*"(nodes|wetStrokes)"[\t\r\n ]*:[\t\r\n ]*$/.exec(text.slice(member,i))?.[1];
        if (key) {
          active=[];arrays.set(key,active);
          outer.push(text.slice(start,i+1));chunk=i+1;
        }
      }
      depth++;
    } else if (ch===44 && depth===1) { member=i+1;members++; }
    else if (ch===93 || ch===125 || ch===44) {
      if (active && ch===125 && depth===2) throw new SyntaxError('Unclosed array');
      if (active && depth===2 && (ch===93 || ch===44)) {
        // Parse a slice of the original flat string directly. Wrapping batches
        // in brackets forces V8 to flatten another page's worth of UTF-16
        // strings into large-object space before the next major collection.
        const record=text.slice(chunk,i);
        if (ch===44 || active.length || !/^[\t\r\n ]*$/.test(record)) {
          active.push(deferred ? record : JSON.parse(record));
        }
        if (ch===93) { start=i;active=null; }
        chunk=i+1;
        if (record.length>=budget) yield;
      }
      if (ch!==44) depth--;
    }
  }
  if (active || !arrays.size) return JSON.parse(text);
  outer.push(text.slice(start));
  const page=JSON.parse(outer.join(''));
  // Duplicate keys (including escaped spellings) have last-key-wins semantics.
  if (Object.keys(page).length!==members) return JSON.parse(text);
  // The staged reader consumes one record at a time after it knows the canvas
  // settings. Keep slices of the original text until then, so discarded VDBs
  // and unnormalized metadata don't survive a whole page of allocations.
  for (const [key,records] of arrays) {
    if (deferred) deferred.set(key,records);
    else page[key]=records;
  }
  return page;
}
function snapshot(record) {
  const keys = Object.keys(record);
  return {keys,values:keys.map(key=>record[key])};
}
function matches(record, saved) {
  const keys = Object.keys(record);
  if (keys.length !== saved.keys.length) return false;
  for (let i=0;i<keys.length;i++) {
    const key = keys[i];
    if (key !== saved.keys[i] || record[key] !== saved.values[i]) return false;
  }
  return true;
}

// Flush small blocks as we go. A final join of millions of token strings can
// monopolize the renderer even when each preceding step is short.
class Output {
  constructor(blocks, collectText=true) { this.text=collectText?'':null; this.tokens=[]; this.size=0; this.blocks=blocks; }
  append(text) { if(this.text!==null)this.text+=text; this.blocks?.push(text); }
  write(part) {
    if (this.size+part.length > 65536 || this.tokens.length > 4096) this.flush();
    if (part.length >= 65536) this.append(part);
    else { this.tokens.push(part); this.size+=part.length; }
  }
  flush() {
    if (this.tokens.length) this.append(this.tokens.join(''));
    this.tokens=[]; this.size=0;
  }
  finish() { this.flush(); return this.text; }
}

// Keep cached fields in bounded pieces. Joining each field with surrounding
// punctuation would copy almost the whole page on every subsequent save.
function* emitCached(out,blocks) {
  out.flush();
  for (const block of blocks) {
    out.append(block);
    if (block.length>=32768) yield;
  }
}

function* encode(value,out,depth=0,field='') {
  if (Array.isArray(value)) {
    out.write('[');
    const nodes = depth===1 && field==='nodes';
    for (let i=0;i<value.length;) {
      if (i) out.write(',');
      const item=value[i];
      if (nodes) {
        yield* encodeNode(item,out);
        i++;
      } else if (typeof item==='number' || item && typeof item.x==='number' && typeof item.y==='number' ||
          (field==='cells' || field==='boundary') && Array.isArray(item) && item.length===2) {
        const end=Math.min(i+256,value.length);
        out.write(JSON.stringify(value.slice(i,end)).slice(1,-1));
        i=end;
      } else {
        yield* encode(item,out,depth+1);
        i++;
        if (i%128) continue;
      }
      yield;
    }
    out.write(']');
  } else if (value && typeof value==='object') {
    out.write('{');
    let first=true;
    for (const [key,item] of Object.entries(value)) {
      if (item===undefined || typeof item==='function' || typeof item==='symbol') continue;
      if (!first) out.write(',');
      first=false;
      out.write(JSON.stringify(key)); out.write(':');
      if (depth===0 && key==='recognitionProfile' && isImmutableSettings(item)) {
        if (!profiles.has(item)) {
          const profile = new Output([],false);
          yield* encode(item,profile,depth+1,key);
          profile.flush();
          profiles.set(item,profile.blocks);
        }
        yield* emitCached(out,profiles.get(item));
      } else yield* encode(item,out,depth+1,key);
    }
    out.write('}');
  } else out.write(JSON.stringify(value) ?? 'null');
}

function* encodeNode(node,out) {
  const cached=records.get(node);
  if (cached && matches(node,cached.node) && node.strokes.length===cached.strokes.length &&
      node.strokes.every((stroke,i)=>matches(stroke,cached.strokes[i]))) {
    yield* emitCached(out,cached.blocks);
    return;
  }
  const local=new Output([],false);
  const entry={node:snapshot(node),strokes:node.strokes.map(snapshot)};
  yield* encode(node,local,2);
  local.flush();
  entry.blocks=local.blocks;
  records.set(node,entry);
  yield* emitCached(out,entry.blocks);
}

function* serializeSteps(data,blocks) {
  const out=new Output(blocks);
  yield* encode(data,out);
  return out.finish();
}

// Encode complete JSON tokens before the host needs a contiguous byte buffer.
// Slicing the final string here would flatten the entire rope on V8.
function* encodeUtf8(blocks) {
  const {Buffer}=require('buffer');
  let length=0;
  for (const block of blocks) {
    length+=Buffer.byteLength(block,'utf8');
    yield;
  }
  // Use a single ArrayBuffer of the exact vault payload size. In Electron the
  // DOM TextEncoder also materializes external strings for this entire page.
  const result=Buffer.from(new ArrayBuffer(length));
  let offset=0;
  for (let i=0;i<blocks.length;i++) {
    offset+=result.write(blocks[i],offset,'utf8');
    blocks[i]=null;
    yield;
  }
  if (offset!==length) throw Error('Incorrect Graphite UTF-8 size');
  return result.buffer;
}

module.exports={serializeSteps,encodeUtf8,parseSteps};
