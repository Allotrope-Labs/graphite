const { tr } = require("../../engine/i18n");
const { STORED_SETTINGS } = require("./schema");
const { get, put } = require("./normalize");
const LOCAL_KEY = "graphite-files:device-prefs:v1";
const DEVICE_PATHS = STORED_SETTINGS.filter(item => item.scope === "device").map(item => item.id);
function deviceValues(settings) {
  const result = {};
  for (const path of DEVICE_PATHS) put(result,path,get(settings,path));
  return result;
}
function rootKey(app) {
  const adapter = app?.vault?.adapter;
  for (const method of ["getBasePath","getFullPath"]) {
    try {
      if (typeof adapter?.[method] !== "function") continue;
      let root = adapter[method]("");
      const path = require("path");
      if (typeof root !== "string" || !path.isAbsolute(root)) continue;
      root = path.normalize(root).replace(/\\/g,"/").replace(/\/$/,"");
      if (process.platform === "win32") root = root.toLowerCase();
      return `${LOCAL_KEY}:${require("crypto").createHash("sha256").update(root).digest("hex")}`;
    } catch { /* Another public adapter method may still be available. */ }
  }
  return null;
}
// Small, vault-local UI state. Never fall back to a shared key across vaults.
function vaultLocalStorage(app,name) {
  if(app?.loadLocalStorage && app?.saveLocalStorage)return {
    read:()=>app.loadLocalStorage(name),
    async write(value){
      await app.saveLocalStorage(name,value);
      if(value && JSON.stringify(await app.loadLocalStorage(name))!==JSON.stringify(value))throw new Error(name);
    }
  };
  const root=rootKey(app),key=`${name}:${root}`;
  return {
    read:()=>root && JSON.parse(globalThis.localStorage.getItem(key)),
    write(value){
      if(!root)throw new Error(name);
      if(value==null)globalThis.localStorage.removeItem(key);
      else globalThis.localStorage.setItem(key,JSON.stringify(value));
    }
  };
}
function createDeviceStorage(app, host = globalThis) {
  const key = rootKey(app);
  let local;
  try { local = key && host.localStorage; } catch { local = null; }
  const validate = value => {
    if (value == null) return null;
    if (typeof value !== "object" || Array.isArray(value) || value.version !== 1 || value.initialized !== true ||
        !value.values || typeof value.values !== "object" || Array.isArray(value.values))
      throw new Error(tr("Некорректные или неподдерживаемые локальные настройки Graphite", "The local Graphite settings are invalid or unsupported."));
    return value;
  };
  const fallback = local ? { read: () => validate(JSON.parse(local.getItem(key) || "null")),
    write: value => local.setItem(key,JSON.stringify(value)) } : null;
  if (typeof app?.loadLocalStorage === "function" && typeof app?.saveLocalStorage === "function") {
    const write=async value=>{
      // Older host implementations swallow storage errors. Confirm the value
      // through the matching public reader before publishing it to runtime.
      await app.saveLocalStorage(LOCAL_KEY,value);
      if(JSON.stringify(validate(await app.loadLocalStorage(LOCAL_KEY)))!==JSON.stringify(value))
        throw new Error(tr("Не удалось подтвердить локальные настройки Graphite", "Couldn’t verify the local Graphite settings."));
    };
    return { scope: "device", get label() { return tr("На этом устройстве и в этом хранилище", "For this vault on this device"); },
      async read() {
        const current = await app.loadLocalStorage(LOCAL_KEY);
        if (current != null) return validate(current);
        const previous = fallback?.read();
        if (previous != null) { await write(previous); return previous; }
        return null;
      }, write };
  }
  return fallback ? { ...fallback, scope: "device", get label() { return tr("На этом устройстве (по пути хранилища)", "On this device, by vault location"); } }
    : { scope: "vault", get label() { return tr("Общее для этого хранилища", "Shared across this vault"); }, read: () => null, write: () => {} };
}
module.exports = { DEVICE_PATHS, LOCAL_KEY, rootKey, deviceValues, createDeviceStorage, vaultLocalStorage };
