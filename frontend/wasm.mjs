import {execFileSync} from 'node:child_process'
import {mkdirSync,copyFileSync} from 'node:fs'
const dir='src/generated'
mkdirSync(dir,{recursive:true})
const go=execFileSync('go',['env','GOROOT'],{encoding:'utf8'}).trim()
copyFileSync(go+'/lib/wasm/wasm_exec.js',dir+'/wasm_exec.js')
execFileSync('go',['build','-trimpath','-ldflags=-s -w','-o',dir+'/president.wasm','../cmd/president'],{env:{...process.env,GOOS:'js',GOARCH:'wasm'},stdio:'inherit'})
