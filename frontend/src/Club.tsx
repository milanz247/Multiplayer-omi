import {useState} from 'react'
import {z} from 'zod'
import {api} from './api'
import {room} from './protocol'
import {applyRoom} from './state'
import {Dialog,ErrorLine,useAction} from './ui'
import {say} from './garden'

const board=z.array(z.object({ID:z.string(),Name:z.string(),Games:z.number(),Wins:z.number(),Friend:z.boolean()}))
export function Club({me,open}:{me:string;open:()=>void}){
  const [rows,set]=useState<z.infer<typeof board>>([])
  const [league,rank]=useState<{Name:string;Games:number;Wins:number}[]>()
  const [visible,show]=useState(false)
  const {run,error,busy}=useAction()
  const list=(Action='list',Friend='')=>void run(async()=>{
    set(await api('/club',board,{method:'POST',body:{Action,Friend}}))
  })
  const quick=(Queue:string)=>void run(async()=>{
    const table=await api('/club',room,{method:'POST',body:{Action:'quick',Queue}})
    applyRoom(table,true)
    show(false)
    open()
  })
  return <>
    <button className="text-button" onClick={()=>{show(true);list()}}>{say('Quick match & friends','ඉක්මන් තරග සහ මිතුරන්')}</button>
    {visible&&<Dialog title={say('Omi club','ඕමි සමාජය')} close={()=>show(false)}>
      <button className="button primary" disabled={busy} onClick={()=>quick('casual')}>{say('Quick match · Public','ඉක්මන් තරගය · පොදු')}</button>
      <button className="button secondary" disabled={busy} onClick={()=>quick('ranked')}>{say('Ranked · Weekly Cup','ශ්‍රේණිගත · සතිපතා කුසලානය')}</button>
      <small>{say('Public names · Most wins, then fewest losses. Resets Monday 00:00 UTC.','නම් ප්‍රසිද්ධයි · වැඩිම ජය, ඉන්පසු අඩුම පරාජය. සඳුදා 00:00 UTC සිට අලුත් සතියක්.')}</small>
      <button className="text-button" disabled={busy} onClick={()=>void run(async()=>rank(await api('/club',z.array(z.object({Name:z.string(),Games:z.number(),Wins:z.number()})),{method:'POST',body:{Action:'standings'}})))}>{say('Weekly top 50','සතියේ මුල් 50')}</button>
      {league?.length===0&&<p>{say('No results yet','තවම ප්‍රතිඵල නැහැ')}</p>}
      {league?.map((p,i)=><div key={i} className="club-row"><span>#{i+1} {p.Name}</span><span>{p.Wins}/{p.Games}</span></div>)}
      <ErrorLine error={error}/>
      <strong>{say('Friends & recent players · Wins','මිතුරන් සහ හමුවූ අය · ජයග්‍රහණ')}</strong>
      {rows.slice().sort((a,b)=>b.Wins-a.Wins).map(p=><div className="club-row" key={p.ID}>
        <span>{p.Name} {p.ID===me?say('(you)','(ඔබ)'):''}<small>{p.Wins}/{p.Games} · {Math.round(100*p.Wins/(p.Games||1))}%</small></span>
        {me!==p.ID&&<button disabled={busy} className="text-button" onClick={()=>list(p.Friend?'remove':'add',p.ID)}>{p.Friend?say('Remove','ඉවත් කරන්න'):say('+ Friend','+ මිතුරා')}</button>}
      </div>)}
    </Dialog>}
  </>
}
