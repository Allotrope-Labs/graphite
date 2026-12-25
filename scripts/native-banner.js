const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');

function helper(file,name){
  const source=readFileSync(resolve(__dirname,'../native/pen-pressure-helper',file),'utf8').replace(/\r\n?/g,'\n');
  // Keep the C# literally readable in main.js. Only JavaScript template
  // delimiters need escaping; String.raw preserves C# string escapes.
  const literal = source.replace(/`|\$\{/g, value => value === "`" ? "${'`'}" : "${'${'}");
  return "// Windows Raw Input helper source; compiled only on Windows when needed.\n" +
    `const ${name} = String.raw\`` + literal + "`;\n";
}
module.exports=()=>helper('Lifetime.cs','GRAPHITE_PEN_PRESSURE_LIFETIME_SOURCE')+helper('Program.cs','GRAPHITE_PEN_PRESSURE_SOURCE');
