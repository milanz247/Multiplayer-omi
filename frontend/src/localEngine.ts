import wasm from './generated/higanna.wasm?url'
declare global {
  interface Window {
    Go:new()=>{importObject:WebAssembly.Imports;run(instance:WebAssembly.Instance):Promise<void>}
    soloMove:(move:string)=>string
    higannaMove:(move:string)=>string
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
