import {useState} from 'react'
import {z} from 'zod'
import {api} from './api'
import {say as t} from './garden'
import {useAction,ErrorLine} from './ui'
const n=z.number()
const schema=z.object({games:n,wins:n,streak:n,best:n,today:n,xp:n})
export function Progress(){
 const [d,set]=useState<z.infer<typeof schema>>()
 const {run,busy,error}=useAction()
 return <><button className="text-button" type="button" disabled={busy} onClick={()=>void run(async()=>set(await api('/club',schema,{method:'POST',body:{Action:'progress'}})))}>{t('Omi progress','ඕමි ප්‍රගතිය')}</button>
 <ErrorLine error={error}/>
 {d&&<section><strong>Level {1+Math.floor(d.xp/200)} · {d.xp} XP</strong>
 <progress value={d.xp%200} max={200}/>
 <p>{d.wins} wins · {d.games-d.wins} losses · {Math.round(d.wins*100/(d.games||1))}%</p>
 <p>Streak {d.streak} · Best {d.best}</p>
 <p>Daily · Win once (+25 XP) {d.today?'✓':'0/1'} · UTC</p>
 <strong>{d.wins>0?'★ First win ':''}{d.best>=3?'★ Hat trick ':''}{d.games>=25?'★ Veteran':''}</strong></section>}</>
}
