import {useEffect,useState} from 'react'
import {Trophy} from 'lucide-react'
import {z} from 'zod'
import {api} from './api'
import {Avatar,ErrorLine,useAction} from './ui'
import {say as t} from './garden'

const entry=z.object({ID:z.string().optional(),Name:z.string(),Games:z.number(),Wins:z.number(),Friend:z.boolean().optional(),Me:z.boolean().optional(),Avatar:z.string().optional()})
function Reset(){
  const [now,set]=useState(Date.now)
  useEffect(()=>{const timer=setInterval(()=>set(Date.now()),60000);return()=>clearInterval(timer)},[])
  const monday=Date.UTC(1970,0,5),week=7*86400000
  const left=Math.ceil((week-(now-monday)%week)/60000)
  return <small>{t('Weekly reset in','සතිය අවසන් වීමට')} {Math.floor(left/1440)}{t('d',' දින')} {Math.floor(left/60)%24}{t('h',' පැය')} {left%60}{t('m',' මිනිත්තු')}</small>
}
export function Club(){
  const [tab,choose]=useState(0)
  const [boards,set]=useState<z.infer<typeof entry>[][]>()
  const {run,error}=useAction()
  useEffect(()=>{
    const controller=new AbortController()
    void run(async()=>{
      const [weekly,all]=await Promise.all(['standings','all_time'].map(Action=>
        api('/club',z.array(entry),{method:'POST',signal:controller.signal,body:{Action}})))
      set([weekly,all])
    })
    return ()=>controller.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[])
  const list=boards?.[tab].filter(p=>p.Games>0)
  return <>
    <div className="switcher">{[t('Weekly','සතිය'),t('All time','සියලු කාලය')].map((label,i)=><button key={label} aria-pressed={tab===i} onClick={()=>choose(i)}>{label}</button>)}</div>
    <strong>{t('Ranked Omi · Top 50','ශ්‍රේණිගත ඕමි · මුල් 50')}</strong>
    {tab===0&&<Reset/>}
    <ErrorLine error={error}/>
    {list?.length===0&&<div className="blank"><Trophy/><strong>{t('No results yet','තවම ප්‍රතිඵල නැහැ')}</strong><small>{t('No ranked matches recorded for this period.','මෙම කාලයට ශ්‍රේණිගත තරග නැහැ.')}</small></div>}
    {!!list?.length&&<>
      <div className="podium">{list.slice(0,3).map((p,i)=><div key={i} data-me={p.Me}><Avatar name={p.Name} avatarId={p.Avatar}/><b>#{i+1}</b><strong>{p.Name}{p.Me?t(' (you)',' (ඔබ)'):''}</strong><small>{p.Wins} {t('wins','ජය')}</small></div>)}</div>
      {list.slice(3).map((p,i)=><div className="person" data-me={p.Me} key={i}><b>#{i+4}</b><Avatar name={p.Name} avatarId={p.Avatar}/><strong>{p.Name}{p.Me?t(' (you)',' (ඔබ)'):''}</strong><small>{p.Wins}/{p.Games}</small></div>)}
    </>}
  </>
}
