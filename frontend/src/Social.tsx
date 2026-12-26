import {visibleInterval} from './visible'
import {useStateSlice} from './state'
import {useEffect,useState} from 'react'
import {api,service,explain} from './api'
import {z} from 'zod'
import {Dialog} from './ui'
import {say as t} from './garden'
import {applyRoom} from './state'
const schema=z.object({people:z.array(z.object({ID:z.string(),Name:z.string(),Sent:z.boolean(),Incoming:z.boolean(),Online:z.boolean(),Muted:z.boolean(),Blocked:z.boolean()})),notes:z.array(z.object({Mine:z.boolean(),Text:z.string(),Code:z.string()}))})
export function Social({open,inline=false}:{inline?:boolean;open?:()=>void}){
 const me=useStateSlice(s=>s.player?.player_id)
 const [show,toggle]=useState(inline),[peer,pick]=useState(''),[draft,type]=useState(''),[error,fail]=useState('')
 const [data,set]=useState<z.infer<typeof schema>>({people:[],notes:[]})
 const [busy,wait]=useState(false)
 useEffect(()=>{
  if(!show||busy)return
  const controller=new AbortController()
  const refresh=()=>{if(!document.hidden)void api('/social',schema,{method:'POST',body:{Action:'list',Peer:peer},signal:controller.signal}).then(d=>{if(!controller.signal.aborted)set(d)}).catch(e=>{if(!controller.signal.aborted)fail(explain(e))})}
  refresh()
  const timer=visibleInterval(refresh,5000)
  return ()=>{controller.abort();timer()}
 },[show,peer,busy])
 async function act(Action:string,Peer:string,Text=''){
  wait(true);fail('')
  try{const d=await api('/social',schema,{method:'POST',body:{Action,Peer,Text}});set(d);for(const p of d.people){try{localStorage.setItem('omi.quiet.'+me+'.'+p.ID,p.Blocked||p.Muted?'1':'0')}catch{/* storage disabled */}}if(Action==='send'&&Text===draft)type('')}
  catch(e){fail(explain(e))}finally{wait(false)}
 }
 const chosen=data.people.find(p=>p.ID===peer)
 const body=<>
 {error&&<p role="alert">{error}</p>}
 {peer?<><button className="text-button" onClick={()=>{pick('');type('')}}>← {chosen?.Name}</button>
 {chosen?.Incoming&&chosen.Sent&&!chosen.Blocked&&<>
 {!open&&<button className="button secondary" disabled={busy} onClick={()=>act('invite',peer)}>{t('Invite to Omi','ඕමි සඳහා ඇරයුම් කරන්න')}</button>}
 <form onSubmit={e=>{e.preventDefault();void act('send',peer,draft)}}><input aria-label="Message" maxLength={300} value={draft} onChange={e=>type(e.target.value)}/><button className="button primary" disabled={!draft.trim()||busy}>{t('Send','යවන්න')}</button></form>
 <div>{['👍','👏','😂','♥'].map(x=><button className="icon-button" disabled={busy} key={x} onClick={()=>act('send',peer,x)}>{x}</button>)}</div>
 {data.notes.filter(n=>n.Mine||!chosen.Muted).map((n,i)=><p key={i} style={{overflowWrap:'anywhere'}}>{n.Mine?'You':chosen.Name} · {n.Text} {n.Code&&!n.Mine&&open&&<button className="button secondary" onClick={async()=>{try{const d=await service.join(n.Code);if(d.room){applyRoom(d.room,true);open()}}catch(e){fail(explain(e))}}}>Join {n.Code}</button>}</p>)}
 </>}</>:<>
 {!data.people.length&&<p>{t('Meet players in an Omi match first.','මුලින්ම ඕමි තරගයක් ගහන්න.')}</p>}
 {data.people.map(p=><div key={p.ID}><strong>{p.Name} {p.Online?'● Online':''}</strong>
 {p.Incoming&&p.Sent&&!p.Blocked&&<button className="text-button" onClick={()=>{set({...data,notes:[]});pick(p.ID)}}>{t('Chat','කතාබහ')}</button>}
 {(p.Blocked?['unblock']:[...(p.Incoming&&!p.Sent?['accept','reject']:p.Sent?['remove']:['request']),p.Muted?'unmute':'mute','block']).map(a=><button key={a} disabled={busy} className="text-button" onClick={()=>act(a,p.ID)}>{t(a==='remove'&&!p.Incoming?'Cancel request':a,({accept:'පිළිගන්න',reject:'ප්‍රතික්ෂේප කරන්න',request:'ඇරයුමක් යවන්න',block:'අවහිර කරන්න',unblock:'අවහිරය ඉවත් කරන්න',mute:'නිහඬ කරන්න',unmute:'හඬ සක්‍රිය කරන්න',remove:p.Incoming?'ඉවත් කරන්න':'අවලංගු කරන්න'} as Record<string,string>)[a])}</button>)}</div>)}
 </>}
 </>
 if(inline)return <div className="social-list">{body}</div>
 return <><button className="text-button" onClick={()=>toggle(true)}>{t('Friends & messages','මිතුරන් සහ පණිවිඩ')}</button>{show&&<Dialog title={t('Friends','මිතුරන්')} close={()=>toggle(false)}>{body}</Dialog>}</>
}
