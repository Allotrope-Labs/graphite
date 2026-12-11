const { migrateSettings } = require("./migrations");
const { applyPatch, get, put, clone } = require("./normalize");
const { DEVICE_PATHS, deviceValues } = require("./storage");
/** A single confirmed-state queue owns every write, including legacy callers. */
class SettingsStore {
  constructor({ initial, read, write, deviceStorage, onChange = () => {} }) {
    try { this.confirmed = migrateSettings(initial); }
    catch (error) { this.confirmed = migrateSettings({}); this.readOnly = true; this.loadError = error; }
    this.read = read; this.write = write;
    this.deviceStorage = deviceStorage; this.onChange = onChange; this.pending = [];
    this.listeners = new Set(); this.running = false; this.revision = 0; this.status = "saved"; this.io = Promise.resolve();
    this.lastDisk = clone(initial || {}); this.error = this.loadError || null;
    if (this.error) this.status = "error";
  }
  get value() {
    if (!this.optimistic) this.optimistic = this.pending.reduce((value,item) => applyPatch(value,item.patch),this.confirmed);
    return this.optimistic;
  }
  subscribe(listener) { this.listeners.add(listener); listener(this); return () => this.listeners.delete(listener); }
  notify() {
    this.optimistic = null;
    if (this.applied !== this.confirmed) { this.applied = this.confirmed; this.onChange(this.confirmed,this); }
    for (const listener of this.listeners) listener(this);
  }
  exclusive(action) {
    const result = this.io.then(action);
    this.io = result.catch(() => {});
    return result;
  }
  async initialize() {
    if (this.readOnly) { this.notify(); return; }
    let local;
    try { local = await this.deviceStorage?.read(); }
    catch (error) { this.error = error; this.status = "error"; this.deviceReadError = true; }
    if (local?.initialized && local.version === 1) {
      const patch = Object.fromEntries(DEVICE_PATHS.filter(path => get(local.values,path) !== undefined).map(path => [path,get(local.values,path)]));
      this.confirmed = applyPatch(this.confirmed,patch);
    }
    this.notify();
    // Persist the legacy baseline before new defaults can be accepted.
    if (this.lastDisk.settingsVersion !== this.confirmed.settingsVersion || this.lastDisk.symbols?.version !== this.confirmed.symbols.version || !this.lastDisk.legacyFieldDefaults) {
      try { await this.write(this.vaultData(this.confirmed)); this.lastDisk = this.vaultData(this.confirmed); }
      catch (error) { this.error = error; this.status = "error"; this.migrationPending = true; this.notify(); }
    }
    if (!this.deviceReadError && !local?.initialized && this.deviceStorage?.scope === "device") {
      try { await this.deviceStorage.write({version:1,initialized:true,values:deviceValues(this.confirmed)}); }
      catch (error) { this.error = error; this.status = "error"; this.deviceInitializationPending = true; this.notify(); }
    }
  }
  vaultData(settings) {
    const data = clone(settings);
    // Retain a last migrated shared fallback, but never copy local device edits
    // into Sync-visible data. Hardware writes only use their local adapter.
    if (this.deviceStorage?.scope === "device") for (const path of DEVICE_PATHS)
      put(data,path,get(this.lastDisk,path) ?? get(settings,path));
    return data;
  }
  update(patch, { expected } = {}) {
    if (this.readOnly) return Promise.reject(this.error || new Error("Настройки доступны только для чтения"));
    patch = {...patch};
    if(patch.penDefaults)for(const key of ["width","smoothing"])if(Object.hasOwn(patch.penDefaults,key)&&!Object.hasOwn(patch,`penDefaults.${key}`))patch[`penDefaults.${key}`]=patch.penDefaults[key];
    for(const key of ["width","smoothing"])if(Object.hasOwn(patch,`penDefaults.${key}`)&&!Object.hasOwn(patch,`penSettings.${key}`)&&!Object.hasOwn(patch.penSettings||{},key))patch[`penSettings.${key}`]=patch[`penDefaults.${key}`];
    // Device leaves must remain distinguishable from shared fields even for
    // legacy callers submitting the complete pieMenu object.
    if (patch.pieMenu) {
      for (const [key,value] of Object.entries(patch.pieMenu)) patch[`pieMenu.${key}`] = value;
      delete patch.pieMenu;
    }
    const value = this.value, normalized = applyPatch(value,patch), actual = {};
    for (const path of Object.keys(patch || {})) if (JSON.stringify(get(normalized,path)) !== JSON.stringify(get(value,path))) actual[path] = clone(get(normalized,path));
    if (!Object.keys(actual).length && !this.migrationPending && !this.deviceInitializationPending) return Promise.resolve(this.value);
    const promise = new Promise((resolve,reject) => this.pending.push({patch:actual,expected:clone(expected),resolve,reject}));
    this.status = "saving"; this.error = null; this.notify(); void this.flush(); return promise;
  }
  reload() { return this.exclusive(() => this.readLatest()).catch(error => { this.error = error; this.status = "error"; this.notify(); throw error; }); }
  async readLatest() {
    if (!this.read) return;
    const raw = await this.read() || {};
    if (JSON.stringify(raw) === JSON.stringify(this.lastDisk)) return;
    let external;
    try {
      // Build the local overlay before normalization: trusted normalized branches
      // are immutable and cannot be patched in place after an external reread.
      const input = {...raw,legacyFieldDefaults:this.confirmed.legacyFieldDefaults};
      if (this.deviceStorage?.scope === "device") for (const path of DEVICE_PATHS) put(input,path,get(this.confirmed,path));
      external = migrateSettings(input);
    }
    catch (error) { this.readOnly = true; this.error = error; this.status = "error"; this.notify(); throw error; }
    this.confirmed = external; this.lastDisk = clone(raw); this.revision++; this.notify();
  }
  async flush() {
    if (this.running) return;
    this.running = true;
    try {
      while (this.pending.length) {
        const item = this.pending[0];
        try {
          await this.exclusive(async () => {
            await this.readLatest();
            if (this.readOnly) throw this.error;
            if (Object.entries(item.expected || {}).some(([path,value]) => JSON.stringify(get(this.confirmed,path)) !== JSON.stringify(value))) {
              const error = new Error("Значение изменилось извне. Повторите применение черновика."); error.code = "SETTINGS_CONFLICT"; throw error;
            }
            const next = applyPatch(this.confirmed,item.patch);
            const paths = Object.keys(item.patch), local = this.deviceStorage?.scope === "device";
            const hardware = local && (this.deviceInitializationPending || paths.some(path => DEVICE_PATHS.includes(path)));
            if (hardware && this.deviceReadError) {
              await this.deviceStorage.read(); this.deviceReadError = false;
            }
            if (hardware) { await this.deviceStorage.write({version:1,initialized:true,values:deviceValues(next)}); this.deviceInitializationPending = false; }
            try {
              if (this.migrationPending || paths.some(path => !local || !DEVICE_PATHS.includes(path))) {
                const data = this.vaultData(next); await this.write(data); this.lastDisk = data; this.migrationPending = false;
              }
            } catch (error) {
              if (hardware) {
                try { await this.deviceStorage.write({version:1,initialized:true,values:deviceValues(this.confirmed)}); }
                catch (rollback) { this.deviceReadError = true; error = new Error(`${error.message}; не удалось восстановить локальные настройки: ${rollback.message}`,{cause:error}); }
              }
              throw error;
            }
            this.confirmed = next; this.pending.shift(); this.revision++;
          });
          this.status = this.pending.length ? "saving" : "saved"; this.notify(); item.resolve(this.value);
        } catch (error) {
          this.pending.shift(); this.error = error; this.status = "error"; this.notify(); item.reject(error);
        }
      }
    } finally { this.running = false; }
  }
}
module.exports = { SettingsStore };
