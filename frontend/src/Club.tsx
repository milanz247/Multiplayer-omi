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
      <ErrorLine error={error}/>
      <strong>{say('Friends & recent players · Wins','මිතුරන් සහ හමුවූ අය · ජයග්‍රහණ')}</strong>
      {rows.slice().sort((a,b)=>b.Wins-a.Wins).map(p=><div className="club-row" key={p.ID}>
        <span>{p.Name} {p.ID===me?say('(you)','(ඔබ)'):''}<small>{p.Wins}/{p.Games} · {Math.round(100*p.Wins/(p.Games||1))}%</small></span>
        {me!==p.ID&&<button disabled={busy} className="text-button" onClick={()=>list(p.Friend?'remove':'add',p.ID)}>{p.Friend?say('Remove','ඉවත් කරන්න'):say('+ Friend','+ මිතුරා')}</button>}
      </div>)}
    </Dialog>}
  </>
}
