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
 if(!d)return compact?null:<ErrorLine error={error}/>
 const level=1+Math.floor(d.xp/200)
 const meter=<div className="xp"><span>{t('Level','මට්ටම')} {level}</span><small>{d.xp} XP · {d.xp%200}/200</small><progress aria-label="XP" value={d.xp%200} max={200}/></div>
 if(compact)return meter
 const stats=[[t('Matches','තරග'),d.games],[t('Wins','ජය'),d.wins],[t('Win rate','ජය %'),Math.round(100*d.wins/(d.games||1))+'%']]
 return <section className="stats-panel">
 {meter}
 <h2>{t('Omi results','ඕමි ප්‍රතිඵල')}</h2>
 <div className="stat-grid">{stats.map(([label,value])=><div key={label}><strong>{value}</strong><small>{label}</small></div>)}</div>
 <p>{t('Current streak','අඛණ්ඩ ජය')} <b>{d.streak}</b> · {t('Best','හොඳම')} <b>{d.best}</b></p>
 <h2>{t('Daily challenge','දවසේ අභියෝගය')}</h2>
 <p>{t('Win one match','තරගයක් දිනන්න')} · +25 XP <b>{d.today?'✓':'0/1'}</b></p>
 <h2>{t('Achievements','ජයග්‍රහණ')}</h2>
 <div className="stat-grid badges">{[[t('First win','මුල් ජය'),d.wins>0],[t('3 in a row','පිට පිට 3'),d.best>=3],[t('25 games','තරග 25'),d.games>=25]].map(([label,on])=><div key={String(label)} data-earned={on}><strong>{on?'★':'☆'}</strong><small>{label}</small></div>)}</div>
 </section>
}
