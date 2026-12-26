import {useEffect,useState} from 'react'
import {z} from 'zod'
import {api} from './api'
import {say as t} from './garden'
import {useAction,ErrorLine} from './ui'
const n=z.number()
const schema=z.object({games:n,wins:n,streak:n,best:n,today:n,xp:n})
export function Progress({compact=false}:{compact?:boolean}){
 const [d,set]=useState<z.infer<typeof schema>>()
 const {run,error}=useAction()
 useEffect(()=>{
   void run(async()=>set(await api('/club',schema,{method:'POST',body:{Action:'progress'}})))
   // eslint-disable-next-line react-hooks/exhaustive-deps
 },[])
 if(compact)return d?<small>{t('Level','මට්ටම')} {1+Math.floor(d.xp/200)} · {d.xp} XP</small>:null
 return <>
 <ErrorLine error={error}/>
 {d&&<section><strong>{t('Level','මට්ටම')} {1+Math.floor(d.xp/200)} · {d.xp} XP</strong>
 <progress value={d.xp%200} max={200}/>
 <p>{d.wins} {t('wins','ජය')} · {d.games-d.wins} {t('losses','පරාජය')} · {Math.round(d.wins*100/(d.games||1))}%</p>
 <p>{t('Streak','අඛණ්ඩ ජය')} {d.streak} · {t('Best','හොඳම')} {d.best}</p>
 <p>{t('Daily · Win once','දිනකට එක් ජයක්')} (+25 XP) {d.today?'✓':'0/1'} · UTC</p>
 <strong>{d.wins>0?'★ First win ':''}{d.best>=3?'★ Hat trick ':''}{d.games>=25?'★ Veteran':''}</strong></section>}</>
}
