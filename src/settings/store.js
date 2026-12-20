const { tr } = require("../../engine/i18n");
const { migrateSettings } = require("./migrations");
const { applyPatch, get, put, clone } = require("./normalize");
const { DEVICE_PATHS, deviceValues } = require("./storage");
const { penOnly } = require('./pen-file');
/** A single confirmed-state queue owns every write, including legacy callers. */
class SettingsStore {
  constructor({ initial, read, write, deviceStorage, penFile, onChange = () => {} }) {
    this.penFile = penFile;
    this.diskImage = penFile?.image?.raw === initial ? initial : null;
    // Profile and HID opt-in belong to this device. A shared vault image
    // cannot opt another machine in, even when local storage is unavailable.
    try { this.confirmed = migrateSettings(deviceStorage && initial?.input ? {...initial,input:undefined} : initial); }
    catch (error) { this.confirmed = migrateSettings({onboardingState:'completed'}); this.readOnly = true; this.loadError = error; }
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
  notify(paths) {
    this.optimistic = null;
    if (this.applied !== this.confirmed) { this.applied = this.confirmed; this.onChange(this.confirmed,this,paths); }
    for (const listener of this.listeners) listener(this,paths);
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
      try { await this.writeFull(this.confirmed); }
      catch (error) { this.error = error; this.status = "error"; this.migrationPending = true; this.notify(); }
    }
    if (!this.deviceReadError && !local?.initialized && this.deviceStorage?.scope === "device") {
      try { await this.deviceStorage.write({version:1,initialized:true,values:deviceValues(this.confirmed)}); }
      catch (error) { this.error = error; this.status = "error"; this.deviceInitializationPending = true; this.notify(); }
    }
  }
  vaultData(settings) {
    // Normalized symbol settings are deeply frozen. Avoid another large copy
    // just to detach the branches used by the local hardware overlay.
    const data = clone({...settings,symbols:null});
    data.symbols = settings.symbols;
    const pen = this.lastDisk.penSettings;
    if (pen && typeof pen === 'object' && !Array.isArray(pen)) data.penSettings = {...clone(pen), ...data.penSettings};
    // Retain a last migrated shared fallback, but never copy local device edits
    // into Sync-visible data. Hardware writes only use their local adapter.
    if (this.deviceStorage?.scope === "device") {
      for (const path of DEVICE_PATHS) {
        if (path.startsWith('input.')) continue;
        const shared = get(this.lastDisk,path);
        if (shared !== undefined) put(data,path,shared);
        else if (path.includes('.')) delete data[path.split('.')[0]][path.split('.')[1]];
        else delete data[path];
      }
    }
    if (this.deviceStorage) delete data.input;
    return data;
  }
  async writeFull(settings) {
    const data = this.vaultData(settings);
    await this.write(data);
    this.lastDisk = data;
    this.diskImage = null;
    if (!this.penFile) return;
    this.penFile.image = null;
    if (!data.symbols.samples.length && !data.symbols.debugSamples.length) return;
    // Read the host's actual formatting while still in the full-save queue.
    // A concurrent edit must pass through readLatest before any pen commit.
    try {
      const raw = await this.penFile.load();
      if (JSON.stringify(raw) === JSON.stringify(data)) this.diskImage = raw;
    } catch {
      // saveData already succeeded. Leave the cache cold for a fresh read.
      this.penFile.image = null;
    }
  }
  update(patch, { expected } = {}) {
    if (this.readOnly) return Promise.reject(this.error || new Error(tr("Настройки доступны только для чтения", "Settings are read-only.")));
    patch = {...patch};
    if (patch.input) {
      for (const [key,value] of Object.entries(patch.input)) patch[`input.${key}`] = value;
      delete patch.input;
    }
    if (('input.lower' in patch || 'input.upper' in patch) &&
        (patch['input.lower'] ?? this.value.input.lower) === (patch['input.upper'] ?? this.value.input.upper))
      return Promise.reject(new Error(tr("Выберите разные клавиши для нижней и верхней кнопок пера.", "Choose different keys for the lower and upper pen buttons.")));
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
    this.status = "saving"; this.error = null; this.notify(Object.keys(actual)); void this.flush(); return promise;
  }
  reload() { return this.exclusive(() => this.readLatest()).catch(error => { this.error = error; this.status = "error"; this.notify(); throw error; }); }
  async readLatest() {
    if (!this.read && !this.penFile) return;
    const raw = this.penFile && !this.migrationPending ? await this.penFile.load() : await this.read() || {};
    if (this.penFile && raw === this.diskImage) return;
    this.diskImage = this.penFile ? raw : null;
    if (JSON.stringify(raw) === JSON.stringify(this.lastDisk)) return;
    let external;
    try {
      // Build the local overlay before normalization: trusted normalized branches
      // are immutable and cannot be patched in place after an external reread.
      const input = {...raw,legacyFieldDefaults:this.confirmed.legacyFieldDefaults};
      // A stale sync image cannot reopen a completed wizard or bypass an unfinished one.
      if (this.confirmed.onboardingState === 'completed' || raw.onboardingState == null)
        input.onboardingState = this.confirmed.onboardingState;
      if (this.deviceStorage) input.input=this.confirmed.input;
      if (this.deviceStorage?.scope === "device") for (const path of DEVICE_PATHS) put(input,path,get(this.confirmed,path));
      external = migrateSettings(input);
    }
    catch (error) { this.diskImage = null; this.readOnly = true; this.error = error; this.status = "error"; this.notify(); throw error; }
    this.confirmed = external; this.lastDisk = clone(raw); this.revision++; this.notify();
  }
  checkExpected(item) {
    if (this.readOnly) throw this.error;
    if (('input.lower' in item.patch || 'input.upper' in item.patch) &&
        (item.patch['input.lower'] ?? this.confirmed.input.lower) === (item.patch['input.upper'] ?? this.confirmed.input.upper))
      throw new Error(tr("Выберите разные клавиши для нижней и верхней кнопок пера.", "Choose different keys for the lower and upper pen buttons."));
    if (Object.entries(item.expected || {}).some(([path,value]) => JSON.stringify(get(this.confirmed,path)) !== JSON.stringify(value))) {
      const error = new Error(tr("Значение изменилось извне. Повторите применение черновика.", "This setting changed elsewhere. Try applying your draft again."));
      error.code = 'SETTINGS_CONFLICT'; throw error;
    }
  }
  async commitPen(item, paths) {
    if (!this.penFile || !penOnly(paths) || this.migrationPending || this.deviceInitializationPending) return false;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (!this.penFile.image || this.penFile.image.raw !== this.diskImage) await this.readLatest();
      this.checkExpected(item);
      const next = applyPatch(this.confirmed, item.patch);
      const result = await this.penFile.commit(paths, next);
      if (result === 'fallback') return false;
      if (result === 'retry') { await this.readLatest(); continue; }
      this.diskImage = this.penFile.image.raw;
      this.lastDisk = {...this.lastDisk, penSettings:clone(this.diskImage.penSettings)};
      this.confirmed = next; this.pending.shift(); this.revision++;
      return true;
    }
    throw Object.assign(new Error(tr("Настройки продолжают изменяться. Повторите правку.", "Settings are still changing. Please try your edit again.")), {code:'SETTINGS_CONFLICT'});
  }
  async flush() {
    if (this.running) return;
    this.running = true;
    try {
      while (this.pending.length) {
        const item = this.pending[0], paths = Object.keys(item.patch);
        try {
          await this.exclusive(async () => {
            if (await this.commitPen(item, paths)) return;
            await this.readLatest();
            this.checkExpected(item);
            const next = applyPatch(this.confirmed,item.patch);
            const local = this.deviceStorage?.scope === "device";
            const hardware = local && (this.deviceInitializationPending || paths.some(path => DEVICE_PATHS.includes(path)));
            if (hardware && this.deviceReadError) {
              await this.deviceStorage.read(); this.deviceReadError = false;
            }
            if (hardware) { await this.deviceStorage.write({version:1,initialized:true,values:deviceValues(next)}); this.deviceInitializationPending = false; }
            try {
              const shared = paths.some(path => local ? !DEVICE_PATHS.includes(path) : !this.deviceStorage || !path.startsWith('input.'));
              if (this.migrationPending || shared) {
                await this.writeFull(next); this.migrationPending = false;
              }
            } catch (error) {
              if (hardware) {
                try { await this.deviceStorage.write({version:1,initialized:true,values:deviceValues(this.confirmed)}); }
                catch (rollback) { this.deviceReadError = true; error = new Error(tr("{0}; не удалось восстановить локальные настройки: {1}", "{0}; couldn’t restore local settings: {1}", error.message, rollback.message),{cause:error}); }
              }
              throw error;
            }
            this.confirmed = next; this.pending.shift(); this.revision++;
          });
          this.status = this.pending.length ? "saving" : "saved"; this.notify(paths); item.resolve(this.value);
        } catch (error) {
          this.pending.shift(); this.error = error; this.status = "error"; this.notify(); item.reject(error);
        }
      }
    } finally { this.running = false; }
  }
}
module.exports = { SettingsStore };
