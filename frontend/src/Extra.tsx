import {say as t} from './garden'
import {visibleInterval} from './visible'
import {useEffect,useState} from 'react'
import {z} from 'zod'
import {api,explain,ApiError} from './api'
import {Card} from './deck'
const n=z.number(),s=z.string(),cards=z.array(n).nullable()
const schema=z.object({me:n,hand:z.array(n),v:z.object({Code:s,Kind:s,Phase:s,Log:s,Names:z.array(s),Counts:cards,Table:cards,Score:z.array(n),Turn:n,Size:n,Version:n,Trump:n,Bid:n,Leader:n,Claim:n,Amount:n})})
const games=['304','29','28','Bluff','Crazy Eights','Rummy']
const ranks='2 3 4 5 6 7 8 9 10 J Q K A'.split(' ')
const card=(id:number)=>ranks[Math.floor(id/4)]+'CDHS'[id%4]
const suits=['♣','♦','♥','♠']
export function Extra({close,initial,joinOnly}:{initial:string;joinOnly:boolean;close:()=>void}){
 const [game,set]=useState<z.infer<typeof schema>>()
 const [kind]=useState(initial),[size,count]=useState(4),[code,enter]=useState('')
 const [selected,pick]=useState<number[]>([]),[value,choose]=useState(0),[error,fail]=useState(''),[busy,wait]=useState(false)
 const v=game?.v,turn=v?.Turn===game?.me
 const min=kind==='Bluff'?3:2,max=kind==='Bluff'?8:6
 async function act(Action:string,Value=value){
  wait(true);fail('')
  try{
   const d=await api('/tables',schema,{method:'POST',body:{Action,Value,Size:size,Code:v?.Code??code,Kind:kind,Version:v?.Version??0,Cards:selected}})
   set(d);pick([]);choose(0);enter(d.v.Code)
  }catch(e){fail(e instanceof ApiError&&e.code==='illegal_move'?'Check your turn and the selected cards.':explain(e))}finally{wait(false)}
 }
 const id=v?.Code
 useEffect(()=>{
  if(!id||busy||v?.Phase==='done')return
  const c=new AbortController()
  let pending=false
  const timer=visibleInterval(async()=>{
   if(document.hidden||pending)return
   pending=true
   try{
    const next=await api('/tables',schema,{method:'POST',body:{Action:'poll',Code:id},signal:c.signal})
    if(!c.signal.aborted)set(old=>old&&old.v.Version<next.v.Version?next:old)
   }catch(e){if(!c.signal.aborted)fail(explain(e))}finally{pending=false}
  },1400)
  return ()=>{timer();c.abort()}
 },[id,busy,v?.Phase])
 const k=v?.Kind??kind
 const rules=k==='Bluff'?'Claim any rank for 1–4 face-down cards. Next player accepts or challenges. Loser takes the pile. Empty your hand to win.':k==='Rummy'?'Draw or take the discard. Meld 3+ of a rank or consecutive suited cards (ace high). Discard one. Empty your hand to win.':k==='Crazy Eights'?'Match rank or suit. Eights choose a suit. Draw one to end your turn. First out wins.':'Opposite seats partner. One bid each on four cards. First must bid. Highest bidder picks open trump and leads. Follow suit. J 9 A 10 K Q 8 7. '+(k==='304'?'30/20/11/10/3/2/0/0 points.':'3/2/1/1/0/0/0/0 points.')+(k==='29'?' Last trick +1.':'')+' Make the contract in eight tricks.'
 return <main className="shell extras">
 <button className="text-button" disabled={busy} onClick={()=>{if(v){set(undefined);pick([])}else close()}}>{t('← Back','← ආපසු')}</button>
 <h1>{k}</h1><details><summary>{t('How to play','සෙල්ලම් කරන හැටි')}</summary><p>{rules}</p></details>
 {!game||!v?<>{!joinOnly&&<>
 {games.indexOf(kind)>2&&<label>{t('Players','ක්‍රීඩකයන්')} <select value={size} onChange={e=>count(+e.target.value)}>{Array.from({length:max-min+1},(_,i)=><option key={i}>{min+i}</option>)}</select></label>}
 <small>{t('Private online · Starts when full. Save your code to rejoin. Rooms expire after an hour of inactivity or a server restart.','කාමරය පිරුණු විට තරගය ඇරඹේ. නැවත එක්වීමට කේතය තබාගන්න. පැයක් ක්‍රීඩා නොකළොත් හෝ සේවාදායකය නැවත ආරම්භ කළොත් කාමරය වැසේ.')}</small>
 <button className="button primary" disabled={busy} onClick={()=>act('create')}>{t('Create','කාමරයක් හදන්න')} · {size} {t('players','දෙනෙක්')}</button></>}
 <input aria-label={t('Room code','කාමර කේතය')} placeholder={t('6-digit code','අංක හයේ කේතය')} value={code} inputMode="numeric" onChange={e=>enter(e.target.value.replace(/\D/g,'').slice(0,6))}/>
 <button className="button secondary" disabled={busy||code.length!==6} onClick={()=>act('join')}>{t('Join or resume','එක්වන්න හෝ දිගටම සෙල්ලම් කරන්න')}</button></>:<>
 <strong>{t('Room','කාමරය')} {v.Code} · {v.Names.length}/{v.Size}</strong>
 <div className="extra-seats">{v.Names.map((name,i)=><span key={i} data-turn={i===v.Turn}>{name}{i===game.me?t(' (you)',' (ඔබ)'):''} · {v.Counts?.[i]}</span>)}</div>
 {v.Bid>0&&<p>Bid {v.Bid} · {v.Names[v.Leader]} · Teams {v.Score.join(' – ')}</p>}
 <strong>{v.Log} {v.Trump>=0&&k!=='Rummy'?suits[v.Trump]:''}</strong>
 <div className="extra-cards">{v.Table?.map(c=><Card key={c} card={card(c)}/>)}</div>
 {v.Phase==='challenge'&&<strong>Claim · {v.Amount} × {ranks[v.Claim]}</strong>}
 <div className="extra-cards">{game.hand.slice().sort((a,b)=>a-b).map(c=><button key={c} disabled={!turn||busy} aria-pressed={selected.includes(c)} onClick={()=>pick(selected.includes(c)?selected.filter(x=>x!==c):k==='Bluff'||k==='Rummy'?[...selected,c]:[c])}><Card card={card(c)}/></button>)}</div>
 {turn&&<fieldset disabled={busy}>
 {v.Phase==='bid'?<><input type="number" min={v.Bid+1} value={value||v.Bid+1} onChange={e=>choose(+e.target.value)}/><button onClick={()=>act('bid',value||v.Bid+1)}>{t('Bid','ලංසුව')}</button>{game.me!==0&&<button onClick={()=>act('pass')}>{t('Pass','පාස්')}</button>}</>:v.Phase==='trump'?suits.map((x,i)=><button key={x} onClick={()=>act('trump',i)}>{x}</button>):v.Phase==='challenge'?<><button onClick={()=>act('accept')}>{t('Accept','පිළිගන්න')}</button><button onClick={()=>act('challenge')}>{t('Challenge','අභියෝග කරන්න')}</button></>:<>
 {k==='Bluff'&&<label>Claim <select value={value} onChange={e=>choose(+e.target.value)}>{ranks.map((x,i)=><option key={x} value={i}>{x}</option>)}</select></label>}
 {k==='Crazy Eights'&&Math.floor(selected[0]/4)===6&&<label>Suit <select value={value} onChange={e=>choose(+e.target.value)}>{suits.map((x,i)=><option key={x} value={i}>{x}</option>)}</select></label>}
 {v.Phase==='draw'&&<button onClick={()=>act('take')}>{t('Take discard','ඉවත දැමූ කාඩ් එක ගන්න')}</button>}
 {(v.Phase==='draw'||k==='Crazy Eights')&&<button onClick={()=>act('draw')}>{t('Draw','කාඩ් එකක් ගන්න')}</button>}
 {k==='Rummy'&&v.Phase==='play'&&<button onClick={()=>act('meld')}>{t('Meld','කට්ටලය දාන්න')}</button>}
 {v.Phase==='play'&&<button disabled={!selected.length} onClick={()=>act('play')}>{k==='Rummy'?t('Discard','ඉවත දාන්න'):t('Play','දාන්න')}</button>}
 </>}
 </fieldset>}
 </>}
 {error&&<p role="alert">{error}</p>}
 </main>
}
