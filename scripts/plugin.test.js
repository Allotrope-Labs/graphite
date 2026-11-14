const { test, expect } = require("bun:test");
const fs = require("fs");
const vm = require("vm");
const path = require("path");
const { createRequire } = require("module");

function harness(saved = {}) {
  const filename=path.resolve(__dirname,"../src/main.js"),nativeRequire=createRequire(filename);
  const files=new Map(),events=new Map(),opened=[],settings=[];
  class TFolder { constructor(path) {this.path=path;} }
  class Plugin {
    constructor() {this.commands=[];}
    async loadData() {return saved;}
    saveData(data) {this.saved=data;}
    registerView() {}
    registerExtensions() {}
    addSettingTab(tab) {this.tab=tab;}
    addCommand(command) {this.commands.push(command);}
    registerEvent() {}
  }
  class Setting {
    constructor() {settings.push(this);}
    setName(name) {this.name=name;return this;}
    setDesc() {return this;}
    addSlider(callback) {
      const slider={setLimits:(...limits)=>{this.limits=limits;return slider;},setValue:(value)=>{this.value=value;return slider;},
        setDynamicTooltip:()=>slider,onChange:(fn)=>{this.change=fn;return slider;}};
      callback(slider);return this;
    }
    addToggle(callback) {
      const toggle={setValue:()=>toggle,onChange:()=>toggle};callback(toggle);return this;
    }
    addButton() {return this;}
  }
  const obsidian={Plugin,TFolder,Setting,PluginSettingTab:class {},Modal:class {},TextFileView:class {},Notice:class {},
    normalizePath:(value)=>value.replace(/\\/g,"/").replace(/\/+/g,"/")};
  const debugContext={module:{exports:{}},require:(name)=>name==="obsidian"?obsidian:nativeRequire(name)};
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,"../src/legacy-settings.js"),"utf8"),debugContext);
  const context={module:{exports:{}},console,performance,setTimeout,clearTimeout,
    require:(name)=>name==="obsidian"?obsidian:name==="../src/legacy-settings.js"?debugContext.module.exports:nativeRequire(name)};
  vm.runInNewContext(fs.readFileSync(filename,"utf8"),context);
  const plugin=new context.module.exports();
  const root=new TFolder("/");
  plugin.app={vault:{getRoot:()=>root,getAbstractFileByPath:(path)=>files.get(path),create:async(path,data)=>{
    if(files.has(path)) throw new Error("File exists");
    const file={path,data};files.set(path,file);return file;
  }},workspace:{on:(name,callback)=>{events.set(name,callback);return {};},
    getLeaf:()=>({openFile:async(file)=>opened.push(file)}),getLeavesOfType:()=>[]}};
  return {plugin,files,events,opened,TFolder,settings};
}

test("file explorer menu creates and opens a Graphite document in the selected folder without overwriting names", async () => {
  const {plugin,files,events,opened,TFolder}=harness();await plugin.onload();
  const folder=new TFolder("Notes");files.set("Notes/Без названия.graphite",{existing:true});
  let title,icon,click;
  const item={setTitle:(value)=>{title=value;return item;},setIcon:(value)=>{icon=value;return item;},onClick:(callback)=>{click=callback;return item;}};
  events.get("file-menu")({addItem:(callback)=>callback(item)},folder);
  expect(title).toBe("Создать файл Graphite");expect(icon).toBe("pencil");
  const file=await click();
  expect(file.path).toBe("Notes/Без названия 1.graphite");
  expect(files.get("Notes/Без названия.graphite")).toEqual({existing:true});
  expect(opened).toEqual([file]);
  expect(JSON.parse(file.data).canvas).toMatchObject({mode:"a4-grid",widthCells:40});
  const sibling=await plugin.createGraphiteFile({parent:folder});
  expect(sibling.path).toBe("Notes/Без названия 2.graphite");
  expect((await plugin.createGraphiteFile()).path).toBe("Без названия.graphite");
});

test("line sensitivity loads from settings and the slider persists updates", async () => {
  const {plugin,settings}=harness({lineSensitivity:1.6});await plugin.onload();
  expect(plugin.debugSettings.lineSensitivity).toBe(1.6);
  plugin.tab.containerEl={empty(){},createEl(){}};plugin.tab.display();
  const slider=settings.find((setting)=>setting.name==="Прямая линия: чувствительность");
  expect(slider.value).toBe(1.6);expect(slider.limits).toEqual([0.5,2,0.1]);
  slider.change(0.8);plugin.onunload();
  expect(plugin.saved.lineSensitivity).toBe(0.8);
  const defaults=harness();await defaults.plugin.onload();
  expect(defaults.plugin.debugSettings.lineSensitivity).toBe(1);
});
