// Resolve local TypeScript and JSON imports just as the application does.
// Data-URL imports cannot resolve relative dependencies and mask broken fixtures.
import fs from 'node:fs'
import path from 'node:path'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import ts from 'typescript'
const require=createRequire(import.meta.url)
export function loadTs(entry,cache=new Map()) {
 const file=entry instanceof URL?fileURLToPath(entry):entry
 if(cache.has(file))return cache.get(file).exports
 if(file.endsWith('.json'))return JSON.parse(fs.readFileSync(file,'utf8'))
 const module={exports:{}};cache.set(file,module)
 const output=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText
 new Function('require','module','exports',output)(id=>{
  if(!id.startsWith('.'))return require(id)
  const base=path.resolve(path.dirname(file),id)
  const resolved=[base,base+'.ts',base+'.tsx',base+'.json'].find(candidate=>fs.existsSync(candidate)&&fs.statSync(candidate).isFile())
  if(!resolved)throw new Error(`Cannot resolve ${id} from ${file}`)
  return loadTs(resolved,cache)
 },module,module.exports)
 return module.exports
}
