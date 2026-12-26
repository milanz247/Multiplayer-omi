import {useEffect,useState} from 'react'
import {Trophy} from 'lucide-react'
import {z} from 'zod'
import {api} from './api'
import {room} from './protocol'
import {applyRoom} from './state'
import {Avatar,ErrorLine,useAction} from './ui'
import {say as t} from './garden'

const entry=z.object({ID:z.string().optional(),Name:z.string(),Games:z.number(),Wins:z.number(),Friend:z.boolean().optional(),Me:z.boolean().optional(),Avatar:z.string().optional()})
type Row=z.infer<typeof entry>
function Reset(){
  const [now,set]=useState(Date.now)
  useEffect(()=>{const timer=setInterval(()=>set(Date.now()),60000);return()=>clearInterval(timer)},[])
  const monday=Date.UTC(1970,0,5),week=7*86400000
  const left=Math.ceil((week-(now-monday)%week)/60000)
  return <small>{t('Weekly reset in','සතිය අවසන් වීමට')} {Math.floor(left/1440)}{t('d',' දින')} {Math.floor(left/60)%24}{t('h',' පැය')} {left%60}{t('m',' මිනිත්තු')}</small>
}
export function Club({me,open,play=false}:{play?:boolean;me:string;open:()=>void}){
  const [tab,choose]=useState(0)
  const [boards,set]=useState<Row[][]>()
  const {run,error,busy}=useAction()
  useEffect(()=>{
    if(play)return
    const controller=new AbortController()
    void run(async()=>{
      const [weekly,all,people]=await Promise.all(['standings','all_time','list'].map(Action=>
        api('/club',z.array(entry),{method:'POST',signal:controller.signal,body:{Action}})))
      set([weekly,all,people.filter(p=>p.Friend||p.ID===me).map(p=>({...p,Me:p.ID===me})).sort((a,b)=>b.Wins-a.Wins||a.Games-b.Games)])
    })
    return ()=>controller.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[play,me])
  const quick=(Queue:string)=>void run(async()=>{
    applyRoom(await api('/club',room,{method:'POST',body:{Action:'quick',Queue}}),true)
    open()
  })
  if(play)return <>
    <button className="button primary" disabled={busy} onClick={()=>quick('casual')}>{t('Quick match · Public','ඉක්මන් තරගය · පොදු')}</button>
    <button className="button secondary" disabled={busy} onClick={()=>quick('ranked')}>{t('Ranked · Weekly Cup','ශ්‍රේණිගත · සතිපතා කුසලානය')}</button>
    <small>{t('Ranked names are public. Most wins, then fewest losses.','ශ්‍රේණිගත නම් ප්‍රසිද්ධයි. වැඩිම ජය, ඉන්පසු අඩුම පරාජය.')}</small>
    <ErrorLine error={error}/>
  </>
  const list=boards?.[tab].filter(p=>p.Games>0)
  return <>
    <div className="switcher">{[t('Weekly','සතිය'),t('All time','සියලු කාලය'),t('Friends','මිතුරන්')].map((label,i)=><button key={label} aria-pressed={tab===i} onClick={()=>choose(i)}>{label}</button>)}</div>
    <strong>{tab===2?t('Omi · Friends','ඕමි · මිතුරන්'):t('Ranked Omi · Top 50','ශ්‍රේණිගත ඕමි · මුල් 50')}</strong>
    {tab===0&&<Reset/>}
    <ErrorLine error={error}/>
    {list?.length===0&&<div className="blank"><Trophy/><strong>{t('No results yet','තවම ප්‍රතිඵල නැහැ')}</strong><small>{tab===2?t('Complete a match to appear here.','තරගයක් අවසන් කළ විට මෙහි පෙන්වයි.'):t('Play ranked Omi to join the board.','ශ්‍රේණියක් ලබාගන්න ශ්‍රේණිගත ඕමි තරගයක් ක්‍රීඩා කරන්න.')}</small></div>}
    {!!list?.length&&<>
      <div className="podium">{list.slice(0,3).map((p,i)=><div key={i} data-me={p.Me}><Avatar name={p.Name} avatarId={p.Avatar}/><b>#{i+1}</b><strong>{p.Name}{p.Me?t(' (you)',' (ඔබ)'):''}</strong><small>{p.Wins} {t('wins','ජය')}</small></div>)}</div>
      {list.slice(3).map((p,i)=><div className="person" data-me={p.Me} key={i}><b>#{i+4}</b><Avatar name={p.Name} avatarId={p.Avatar}/><strong>{p.Name}{p.Me?t(' (you)',' (ඔබ)'):''}</strong><small>{p.Wins}/{p.Games}</small></div>)}
    </>}
  </>
}
