const {origin, fallback} = require('../../resources/cdn.json');
const {vaultLocalStorage} = require('../settings/storage');
const features=require('../features');
const enabledFeeds=new Set(require('./feeds').feedNames);
const community=require('../edition')==='community';
const endpoints=new Set([...enabledFeeds].flatMap(name=>[origin,fallback].map(base=>`${base}/data/${name}.json`)));
const HOUR = 60 * 60 * 1000;
const FIRST_RETRY = 60 * 1000;
const REQUEST_TIMEOUT = 15 * 1000;

function resourceUrl(base, name) {
  if (!base) return null;
  if(community&&base!==origin)throw Error('Unexpected feed origin');
  const url = new URL(base);
  if (url.protocol !== 'https:' || url.origin !== base || !enabledFeeds.has(name)) throw Error('Expected an enabled feed at an HTTPS origin without a trailing slash');
  return `${base}/data/${name}.json`;
}

// Pages serves static assets with CORS and ETag. Let the HTTP cache revalidate;
// keep a separate, durable last-known-good copy for offline use.
async function download(url, signal) {
  if(community&&!endpoints.has(url))throw Error('Unexpected feed URL');
  const response = await fetch(url, {signal, redirect:'error', credentials:'omit', referrerPolicy:'no-referrer', cache:'no-cache'});
  if (response.status !== 200 || !response.body) throw Error(`HTTP ${response.status}`);
  const limit = url.endsWith('/founders.json') ? require('./founders').LIMIT : url.endsWith('/news.json') ? 262144 : 16384;
  const reader = response.body.getReader(), decoder = new TextDecoder('utf-8', {fatal:true});
  let bytes = 0, text = '';
  for (;;) {
    const {done,value} = await reader.read();
    if (done) break;
    if ((bytes += value.byteLength) > limit) { await reader.cancel(); throw Error('Oversized content'); }
    text += decoder.decode(value, {stream:true});
  }
  return JSON.parse(text + decoder.decode());
}

function newer(feed, current) {
  if (feed.revision !== current.revision) return feed.revision > current.revision;
  return features.fundingInterface&&require('./funding').legacyIncrease(feed,current);
}

// Only the configured Pages origin has a mirror. Keep the request path fixed
// and give each attempt its own timeout, but cancel the whole check on opt-out.
async function fetchSnapshot(url, parse, current, signal, request = download) {
  if(community&&!endpoints.has(url))throw Error('Unexpected feed URL');
  const urls = [url];
  if (url.startsWith(origin + '/data/')) urls.push(fallback + url.slice(origin.length));
  for (const endpoint of urls) {
    if (signal.aborted) throw Error('Cancelled');
    const attempt = new AbortController();
    const abort = () => attempt.abort();
    signal.addEventListener('abort', abort, {once:true});
    const timer = setTimeout(abort, REQUEST_TIMEOUT);
    try {
      const raw = await request(endpoint, attempt.signal);
      if (attempt.signal.aborted) throw Error('Timeout');
      const feed = await parse(raw,attempt.signal,current);
      if(attempt.signal.aborted)throw Error('Cancelled');
      if (!feed || (!newer(feed,current) && JSON.stringify(feed) !== JSON.stringify(current)))
        throw Error('Invalid, outdated or conflicting snapshot');
      return feed;
    } catch (error) {
      if (signal.aborted || endpoint === urls[urls.length-1]) throw error;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    }
  }
}

// One instance per feed and vault, shared across all open leaves. A drawing
// never supplies the origin, request parameters or a storage key.
class Resource {
  constructor(name, snapshot, parse, {app, base = origin, request = download, validate, storage} = {}) {
    if(!enabledFeeds.has(name))throw Error(`Disabled feed: ${name}`);
    this.parse = parse;
    this.value = parse(snapshot);
    if(validate)this.parse=async(raw,signal,current)=>{
      const feed=parse(raw);
      if(!feed)return null;
      if(current&&feed.revision<=current.revision)return feed;
      await validate(feed,signal);
      return feed;
    };
    this.listeners = new Set();
    this.request = request;
    // Community can use a newer Full snapshot offline. Never write a filtered
    // copy back over Full's cards, including when accepting the same revision.
    if(!storage&&community&&name==='news'){
      this.shared=vaultLocalStorage(app,'graphite:news:v1');
      this.storage=vaultLocalStorage(app,'graphite:community:news:v1');
    }else this.storage = storage??vaultLocalStorage(app, `graphite:${name}:v1`);
    this.interval = (name === 'founders' ? 24 : 6) * HOUR;
    this.next = 0;
    this.failed = false;
    try { this.url = resourceUrl(base, name); } catch { this.url = null; }
    this.ready = this.restore();
  }
  async restore() {
    for(const storage of [this.storage,this.shared])try {
      if(!storage||this.closed)return;
      const saved = await storage.read();
      const feed = await this.parse(saved?.feed,undefined,this.value);
      if (!feed || feed.revision < this.value.revision || this.closed) continue;
      // Only restore content. Each plugin session starts with a fresh check.
      this.publish(feed);
    } catch { /* The bundled snapshot is always available. */ }
  }
  publish(feed) {
    if (!newer(feed,this.value)) return;
    this.value = feed;
    for (const listener of this.listeners) listener(feed);
  }
  subscribe(listener) {
    this.listeners.add(listener);
    listener(this.value);
    return () => this.listeners.delete(listener);
  }
  stop() {
    clearTimeout(this.timer);
    this.timer=undefined;
    this.controller?.abort();
    this.controller = null;
  }
  schedule() {
    clearTimeout(this.timer);
    if (this.enabled && this.url)
      this.timer = setTimeout(() => this.refresh(), Math.max(0,this.next - Date.now()));
  }
  setEnabled(value) {
    this.enabled = value === true && !this.closed;
    if (!this.enabled) this.stop();
    else void this.refresh();
  }
  async refresh() {
    await this.ready;
    if (!this.enabled || !this.url || this.controller) return;
    if (Date.now() < this.next) return this.schedule();
    const controller = this.controller = new AbortController();
    let delay = this.interval;
    try {
      const feed = await fetchSnapshot(this.url, this.parse, this.value, controller.signal, this.request);
      if (controller !== this.controller) return;
      this.publish(feed);
      this.failed = false;
      try { await this.storage.write({feed:this.value}); } catch { /* Keep it in memory. */ }
    } catch (error) {
      // A startup request can race the network coming online. Retry once
      // promptly, then use the normal interval throughout a longer outage.
      if (controller === this.controller && !this.failed) {
        this.failed = true;
        delay = FIRST_RETRY;
        console.warn('Graphite: keeping local snapshot; retrying in 60s', this.url,
          controller.signal.aborted ? 'Timeout' : error?.message);
      }
    } finally {
      if (controller === this.controller) {
        this.controller = null;
        this.next = Date.now() + delay;
        this.schedule();
      }
    }
  }
  close() {
    this.closed = true;
    this.setEnabled(false);
    this.listeners.clear();
  }
}

module.exports = {Resource, resourceUrl, download, newer, fetchSnapshot};
