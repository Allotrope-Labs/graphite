const {utf8,text,bytes,exact}=require('../../../engine/storage/primitives');
function fakeVault(){
  const files=new Map(),recovery=new Map(),writes=[],folders=new Map();
  const vault={
    writes,files,recovery,configDir:'.custom-config',
    adapter:{exists:async path=>recovery.has(path),mkdir:async path=>recovery.set(path,null),
      writeBinary:async(path,b)=>recovery.set(path,b.slice(0)),readBinary:async path=>recovery.get(path).slice(0),
      read:async path=>recovery.get(path),write:async(path,value)=>recovery.set(path,value),remove:async path=>recovery.delete(path),
      list:async path=>({files:[...recovery.keys()].filter(p=>p.startsWith(path+'/'))})},
    getAbstractFileByPath:path=>files.get(path)||folders.get(path),getFiles:()=>[...files.values()],
    async createFolder(path){folders.set(path,{path});},
    async create(path,raw){return this.createBinary(path,utf8(raw));},
    async createBinary(path,b){
      if(files.has(path))throw Error('collision');
      const file={path,extension:path.split('.').at(-1),stat:{size:b.byteLength},data:bytes(b).slice()};files.set(path,file);return file;
    },
    async readBinary(file){return exact(file.data.slice());},
    async modifyBinary(file,value){writes.push('binary');file.data=bytes(value).slice();file.stat.size=value.byteLength;},
    async process(file,fn){const value=fn(text(file.data,true));writes.push('text');file.data=utf8(value);file.stat.size=file.data.length;}
  };
  return vault;
}
module.exports={fakeVault};
