import {visibleInterval} from './visible'
import {useStateSlice} from './state'
import {useEffect,useState} from 'react'
import {api,service,explain} from './api'
import {z} from 'zod'
import {MessageCircle,Ellipsis,UsersRound} from 'lucide-react'
import {Avatar,Dialog} from './ui'
import {say as t} from './garden'
import {applyRoom} from './state'
const schema=z.object({people:z.array(z.object({ID:z.string(),Avatar:z.string().optional(),Invite:z.boolean().optional(),Chat:z.boolean().optional(),Recent:z.boolean().optional(),Name:z.string(),Sent:z.boolean(),Incoming:z.boolean(),Online:z.boolean(),Muted:z.boolean(),Blocked:z.boolean()})),notes:z.array(z.object({Mine:z.boolean(),Text:z.string(),Code:z.string()}))})
export function Social({open,inline=false}:{inline?:boolean;open?:()=>void}){
 const [tab,view]=useState(0)
 const waiting=useStateSlice(s=>s.room?.status==='WAITING')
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
 const people=data.people.filter(p=>tab===1?!p.Blocked&&p.Sent!==p.Incoming:tab===2?p.Recent||p.Blocked:tab===3?p.Chat:p.Sent&&p.Incoming&&!p.Blocked)
 const labels=[t('Friends','මිතුරන්'),t('Requests','ඉල්ලීම්'),t('Recent','මෑත'),t('Messages','පණිවිඩ')]
 const chat=(id:string)=>{set({...data,notes:[]});pick(id)}
 const body=<>
 {error&&<p role="alert">{error}</p>}
 {peer?<><button className="text-button" onClick={()=>{pick('');type('')}}>← {chosen?.Name}</button>
 {chosen?.Incoming&&chosen.Sent&&!chosen.Blocked&&<>
 {waiting&&<button className="button secondary" disabled={busy} onClick={()=>act('invite',peer)}>{t('Invite to Omi','ඕමි සඳහා ඇරයුම් කරන්න')}</button>}
 <form onSubmit={e=>{e.preventDefault();void act('send',peer,draft)}}><input placeholder={t('Message','පණිවිඩය')} aria-label="Message"  maxLength={300} value={draft} onChange={e=>type(e.target.value)}/><button className="button primary" disabled={!draft.trim()||busy}>{t('Send','යවන්න')}</button></form>
 <div>{['👍','👏','😂','♥'].map(x=><button className="icon-button" disabled={busy} key={x} onClick={()=>act('send',peer,x)}>{x}</button>)}</div>
 {data.notes.filter(n=>n.Mine||!chosen.Muted).map((n,i)=><p key={i} style={{overflowWrap:'anywhere'}}>{n.Mine?t('You','ඔබ'):chosen.Name} · {n.Text} {n.Code&&!n.Mine&&open&&<button className="button secondary" onClick={async()=>{try{const d=await service.join(n.Code);if(d.room){applyRoom(d.room,true);open()}}catch(e){fail(explain(e))}}}>{t('Join','එක්වන්න')} {n.Code}</button>}</p>)}
 </>}</>:<>
 <div className="switcher">{labels.map((label,i)=><button key={label} aria-pressed={tab===i} onClick={()=>view(i)}>{label}{i===1&&data.people.some(p=>p.Incoming&&!p.Sent&&!p.Blocked)?' •':''}</button>)}</div>
 {!people.length&&<div className="blank"><UsersRound/><strong>{[t('Find friends under Recent','මෑත ලැයිස්තුවෙන් මිතුරන් සොයන්න'),t('No requests','ඉල්ලීම් නැහැ'),t('Meet players in an Omi match first.','මුලින්ම ඕමි තරගයක් ගහන්න.'),t('Start a conversation from Friends','මිතුරන් ලැයිස්තුවෙන් කතාබහක් අරඹන්න')][tab]}</strong></div>}
 {people.map(p=><div className="person" key={p.ID}>
 <Avatar name={p.Name} avatarId={p.Avatar}/>
 <strong>{p.Name}<small>{p.Invite?t('Room invitation','කාමර ඇරයුමක්'):p.Blocked?t('Blocked','අවහිර කර ඇත'):p.Incoming&&p.Sent?(p.Online?t('● Online','● සබැඳි'):t('Offline','නොබැඳි')):p.Sent?t('Sent','යවා ඇත'):p.Incoming?t('Incoming','ලැබුණු ඉල්ලීම'):''}</small></strong>
 {p.Incoming&&p.Sent&&!p.Blocked&&<button className="icon-button" aria-label={t('Chat','කතාබහ')+' '+p.Name} onClick={()=>chat(p.ID)}><MessageCircle size={19}/></button>}
 {!p.Sent&&!p.Blocked&&<button className="mini" disabled={busy} onClick={()=>act(p.Incoming?'accept':'request',p.ID)}>{p.Incoming?t('Accept','පිළිගන්න'):t('Add','එක් කරන්න')}</button>}
 <details><summary aria-label={t('Options','විකල්ප')+' '+p.Name}><Ellipsis/></summary><div>
 {(p.Blocked?['unblock']:[...(p.Incoming&&!p.Sent?['reject']:p.Sent?['remove']:[]),p.Muted?'unmute':'mute','block']).map(a=><button key={a} disabled={busy} className="text-button" onClick={e=>{e.currentTarget.closest('details')?.removeAttribute('open');void act(a,p.ID)}}>{t(a==='remove'&&!p.Incoming?'Cancel request':a,({reject:'ප්‍රතික්ෂේප කරන්න',block:'අවහිර කරන්න',unblock:'අවහිරය ඉවත් කරන්න',mute:'නිහඬ කරන්න',unmute:'හඬ සක්‍රිය කරන්න',remove:p.Incoming?'ඉවත් කරන්න':'අවලංගු කරන්න'} as Record<string,string>)[a])}</button>)}</div></details></div>)}
 </>}
 </>
 if(inline)return <div className="friends-view">{body}</div>
 return <><button className="text-button" onClick={()=>toggle(true)}>{t('Friends & messages','මිතුරන් සහ පණිවිඩ')}</button>{show&&<Dialog title={t('Friends','මිතුරන්')} close={()=>toggle(false)}>{body}</Dialog>}</>
}

export function InviteBadge(){
 const [count,setCount]=useState(0)
 useEffect(()=>{
   const controller=new AbortController()
   const refresh=()=>void api('/social',z.object({count:z.number()}),{method:'POST',body:{Action:'invites'},signal:controller.signal}).then(d=>setCount(d.count)).catch(()=>undefined)
   refresh()
   const stop=visibleInterval(refresh,30000)
   return ()=>{controller.abort();stop()}
 },[])
 return count?<span className="invite-count" aria-label={t('Room invitations','කාමර ඇරයුම්')}>{count}</span>:null
}
