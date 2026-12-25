import { useState } from 'react'
import { sinhala } from './lang'

export const say = (en: string, si: string) => sinhala ? si : en
function read(key: string) {
  try { return localStorage.getItem('omi.' + key) } catch { return null }
}
function write(key: string, value: string) {
  try { localStorage.setItem('omi.' + key, value) } catch { /* session only */ }
}
function setPattern(enabled:boolean) {
  if(typeof document!=='undefined') document.documentElement.style.setProperty('--petals',enabled?'.19':'0')
}
setPattern(read('pattern')!=='off')

export function Appearance() {
  const [pattern,show]=useState(()=>read('pattern')!=='off')
  return <fieldset className="appearance">
    <legend>{say('Table','මේසය')}</legend>
    <label><input type="checkbox" checked={pattern} onChange={e=>{
      const enabled=e.target.checked
      setPattern(enabled)
      show(enabled)
      write('pattern',enabled?'on':'off')
    }}/> {say('Floral pattern','මල් රටාව')}</label>
  </fieldset>
}

export function Portrait({name, avatarId}: {name:string; avatarId?:string}) {
  let n = 7
  for (const c of name) n = (n*31 + c.charCodeAt(0)) >>> 0
  const preset = /^portrait-(0[1-9]|1[0-6])$/.exec(avatarId ?? '')
  if (preset) n = Math.imul(Number(preset[1]), 0x9e3779b1) >>> 0
  const skin = ['#f3bb84','#cf8959','#a75e42','#e6a06d'][n%4]
  const hair = ['#241c27','#422432','#201c19'][(n>>3&15)%3]
  const shirt = ['#ffb04e','#77c9f7','#fa8197','#69e2bf'][(n>>5)&3]
  return <svg viewBox="0 0 80 80" aria-hidden="true" width="100%" height="100%">
    <circle cx="40" cy="40" r="40" fill={shirt} opacity=".26"/>
    <path fill={hair} d={n&1?'M10 68Q4 6 39 5Q73 4 69 67Z':'M15 38Q8 8 34 8L29 3Q63 0 65 24L62 42Z'}/>
    <path fill={shirt} d="M5 84Q6 61 40 59Q74 60 75 84"/>
    <path fill={skin} d="M33 51H47V63Q40 73 33 63Z"/>
    <ellipse cx="40" cy="36" rx="22" ry="24" fill={skin}/>
    <path fill={hair} d={n&2?'M16 34Q13 7 40 7Q64 7 64 36Q53 31 48 20Q38 32 16 34':'M16 33Q12 5 41 7Q65 6 64 34L54 22Q43 28 30 19Z'}/>
    {[31,49].map(x=><g key={x}><circle cx={x} cy="37" r="2.4" fill="#271c25"/><circle cx={x+.7} cy="36" r=".8" fill="white"/><path d={'M'+(x-4)+' 32q4-3 8 0'} stroke={hair} strokeWidth="1.6" fill="none"/></g>)}
    <path d="M34 47Q40 53 46 47" stroke="#873835" strokeWidth="2" strokeLinecap="round" fill="none"/>
    {n&4?<path d="M23 35h14q0 11-7 9t-7-9m20 0h14q0 11-7 9t-7-9m-6 2h6" fill="none" stroke="#302536" strokeWidth="1.5"/>:null}
  </svg>
}
