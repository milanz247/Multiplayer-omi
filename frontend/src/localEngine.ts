import wasm from './generated/president.wasm?url'
declare global {
  interface Window {
    Go:new()=>{importObject:WebAssembly.Imports;run(instance:WebAssembly.Instance):Promise<void>}
    presidentMove:(move:string)=>string
  }
}
let engine:Promise<void>|undefined
async function load(){
  const [response]=await Promise.all([fetch(wasm),import('./generated/wasm_exec.js')])
  if(!response.ok)throw new Error('Offline engine unavailable')
  const go=new window.Go()
  const mod=typeof WebAssembly.instantiateStreaming==='function' && response.headers.get('content-type')?.split(';')[0]==='application/wasm'
    ?await WebAssembly.instantiateStreaming(response,go.importObject)
    :await WebAssembly.instantiate(await response.arrayBuffer(),go.importObject)
  void go.run(mod.instance)
}

export function localEngine(){
  return engine??=load().catch(error=>{engine=undefined;throw error})
}
export function resetEngine(){engine=undefined}
