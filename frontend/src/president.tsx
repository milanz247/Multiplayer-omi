import {visibleInterval} from './visible'
import {useOfflineAssets} from './pwa'
import {playSound} from './sound'
import {saved,save} from './offline'
import {PresidentHand} from './PresidentHand'
import {Crown, Medal, ArrowDownCircle} from 'lucide-react'
import {Maximize2, Minimize2, Lightbulb, Layers, EllipsisVertical, Bot, Globe, UsersRound, Plus, Play, ChevronDown, BookOpen} from 'lucide-react'
import {memo,useEffect,useRef,useState} from 'react'
import {useVoice,VoiceControls} from './voice'
import {Card,cardName} from './deck'
import {recordTiming,onPresident,setPresidentActive,useStateSlice} from './state'
import {z} from 'zod'
import {api,ApiError,explain} from './api'
import {say as t} from './garden'
import {Avatar,Dialog,Icon,SoundButton,SoundSettings} from './ui'
import {localEngine,resetEngine} from './localEngine'
import './styles/president.css'

const cards=z.array(z.number()).nullable().transform(a=>a??[])
const view=z.object({
  Packs:z.number().optional(),Code:z.string(), Phase:z.string(), Version:z.number(), Me:z.number(), Turn:z.number(),
  Round:z.number(), Last:z.number(), Opening:z.boolean(),Tax:z.number(),Recipient:z.number(),Revolt:z.boolean(),Complete:z.boolean(),Winner:z.number(),Event:z.string(),Penalty:z.number(),
  Rules:z.object({Reentry:z.boolean(),EqualSkip:z.boolean(),LastTwo:z.boolean(),Revolution:z.boolean(),Mode:z.string(),Limit:z.number()}), Passes:z.number(),
  Players:z.array(z.object({Stats:z.object({Moves:z.number(),Passed:z.number(),Cards:z.number(),Burns:z.number(),Sets:z.number(),Largest:z.number()}).optional(),Score:z.number(),Passed:z.boolean(),Avatar:z.string().optional(),Name:z.string(),Bot:z.boolean(),AwayUntil:z.number().optional(),Ready:z.boolean().optional(),Count:z.number()})),
  VoiceID:z.uuid().optional(), VoiceSeats:z.array(z.union([z.uuid(),z.literal('')])).optional(),
  Hand:cards, Played:cards.optional(), Pile:cards, Hint:cards, Order:cards, Previous:cards,
})
const pollResult=z.union([z.object({Unchanged:z.number()}),view])
// Keep only the latest fault category and count, never cards, names or codes.
function monitorFault(category:string){
  console.warn('President', category)
  try{
    const count=Number(sessionStorage.getItem('hg.failures'))||0
    sessionStorage.setItem('hg.failures',String(count+1))
    sessionStorage.setItem('hg.lastFault',category+' '+new Date().toISOString())
  }catch{ /* Storage can be unavailable in private mode. */ }
}
function localMove(raw:string){
  const data=JSON.parse(raw)
  const next=view.parse(data)
  if(data.State&&!save('president',next.Complete?null:data.State))monitorFault('checkpoint')
  return next
}
type Game=z.infer<typeof view>
const ranks='3 4 5 6 7 8 9 10 J Q K A 2'.split(' ')
const face=(id:number)=>id%52
const cardId=(c:number)=>ranks[Math.floor(c/4)]+'CDHS'[c%4]
const Paper=memo(function Paper({id:physical}:{id:number}){
  const id=face(physical)
  const rank=ranks[Math.floor(id/4)], suit='♣♦♥♠'[id%4]
  return <span className={'hg-paper '+([1,2].includes(id%4)?'red':'')}>
    <Card card={cardId(id)}/>
    <span className="hg-index" aria-hidden="true">{rank}<span>{suit}</span></span>
  </span>
})
function AwayClock({until}:{until:number}){
  const offset=useStateSlice(s=>s.offset)
  const [now,tick]=useState(()=>Date.now())
  useEffect(()=>visibleInterval(()=>tick(Date.now()),1000),[])
  const left=Math.max(0,Math.ceil((until-now-offset)/1000))
  return <small className="hg-away">{Math.floor(left/60)}:{String(left%60).padStart(2,'0')}</small>
}

// Resolve collisions in seat order so every client sees the same portraits.
function tablePortraits(players:Game['Players']){
  const used=new Set<number>()
  const ids=players.map(p=>{
    const id=Number(p.Avatar?.split('-')[1])
    if(!id||used.has(id))return 0
    used.add(id)
    return id
  })
  return ids.map((id,i)=>{
    const photo=players[i].Avatar
    if(photo?.startsWith('pic_'))return photo
    if(!id){
      id=1+[...players[i].Name].reduce((n,c)=>(31*n+c.charCodeAt(0))%9,0)
      while(used.has(id))id=id%16+1
      used.add(id)
    }
    return 'portrait-'+String(id).padStart(2,'0')
  })
}

function TableMotion({game:g}:{game:Game}){
  const layer=useRef<HTMLDivElement>(null)
  const last=useRef({round:0,phase:'',turn:-1})
  useEffect(()=>{
    const root=layer.current, before=last.current
    last.current={round:g.Round,phase:g.Phase,turn:g.Turn}
    if(!root||!root.animate||document.hidden||document.documentElement.dataset.motion==='reduce'||matchMedia('(prefers-reduced-motion: reduce)').matches)return
    const deal=before.round!==g.Round
    const transfer=!deal&&before.phase==='exchange'&&(g.Turn!==before.turn||g.Phase!=='exchange')
    if(!deal&&!transfer)return
    const box=root.getBoundingClientRect()
    const targets=g.Players.map((_,i)=>{
      const rect=root.parentElement?.querySelector('[data-seat="'+i+'"] .hg-photo')?.getBoundingClientRect()
      return rect?'translate('+(rect.left+rect.width/2-box.left-box.width/2)+'px,'+(rect.top+rect.height/2-box.top-box.height/2)+'px)':'none'
    })
    const fly=(frames:string[],delay:number,duration:number)=>{
      const card=document.createElement('i')
      root.append(card)
      const motion=card.animate(frames.map(transform=>({transform,opacity:1})),{delay,duration,easing:'ease-in-out'})
      motion.onfinish=()=>card.remove()
    }
    if(transfer){
      const target=g.Previous.at(before.turn===g.Previous[0]?-1:-2)
      if(target!==undefined)fly([targets[before.turn],'rotate(-12deg) scale(1.4)',targets[target]],0,460)
    }else{
      // A short opening deal keeps large multi-pack hands immediately playable.
      for(const side of [-1,1])fly(['none','translateX('+side*28+'px) rotate('+side*14+'deg)','none'],0,240)
      targets.forEach((target,i)=>fly(['rotate(-8deg)',target+' rotate(12deg) scale(.7)'],220+i*38,220))
    }
    return ()=>{root.getAnimations({subtree:true}).forEach(a=>a.cancel());root.replaceChildren()}
  },[g.Round,g.Phase,g.Turn,g.Players,g.Previous])
  return <div ref={layer} aria-hidden="true" className="hg-flight"/>
}

function TableSeats({game:g,speaking}:{game:Game;speaking:string[]}){
  const me=useStateSlice(s=>s.player?.avatar_id)
  const portraits=tablePortraits(g.Players.map((p,i)=>!g.Code&&i===g.Me?{...p,Avatar:me}:p))
  const count=g.Players.length-1
  const top=count%2===0?2:count===3?1:3
  const side=(count-top)/2
  function seat(offset:number){
    const i=(g.Me+offset)%g.Players.length
    const p=g.Players[i],place=g.Order.indexOf(i)
    const avatar=portraits[i]
    return <div key={i} className="hg-seat" data-seat={i} data-active={g.Turn===i} data-speaking={speaking.includes(g.VoiceSeats?.[i]??'')}>
      <span aria-hidden="true" className="hg-photo"><Avatar name={p.Name} avatarId={avatar}/></span>
      <div><strong title={p.Name}>{p.Name}</strong>
        {p.AwayUntil&&!p.Bot?<AwayClock until={p.AwayUntil}/>:offset!==0&&<small>{place===0?<Crown size={14}/>:place>=0?'#'+(place+1):<><Layers size={12}/>{p.Count}{p.Passed?' · '+t('Pass','පාස්'):p.Bot?' Bot':p.AwayUntil?' …':''}</>}</small>}
      </div>
    </div>
  }
  const row=(start:number,n:number)=>Array.from({length:n},(_,j)=>seat(start+j))
  return <div className="hg-people hg-ring">
    <div className="hg-north">{row(1+side,top)}</div>
    <div className="hg-west">{row(1,side).reverse()}</div>
    <div className="hg-east">{row(side+top+1,side)}</div>
    <div className="hg-south">{seat(0)}</div>
  </div>
}
function invalid(){return t('Match the count and beat the rank, or use Hint.','කාඩ් ගණන හා අගය බලන්න. ඉඟිය භාවිත කරන්න.')}
const defaults={Reentry:false, EqualSkip:false, LastTwo:false, Revolution:false, Mode:'rounds', Limit:3}
const ruleLabels=()=>({
  Reentry:t('Allow re-entry after a higher play','වෙනත් අයෙක් දැමූ පසු යළි වාරය දෙන්න'),
  EqualSkip:t('Equal rank skips a player','සමාන අගයෙන් ඊළඟ වාරය මඟ හරින්න'),
  LastTwo:t('Finish on 2 → Scum','2 අවසන් කළොත් ස්කම්'),
  Revolution:t('Social revolution','තනතුරු පෙරළිය')
})
function titleAt(i:number,n:number){
  if(i===0)return t('President','ප්‍රසිඩන්ට්')
  if(i===n-1)return t('Scum','ස්කම්')
  if(i===1)return t('Vice President','උප ප්‍රසිඩන්ට්')
  if(i===n-2)return t('Vice Scum','උප ස්කම්')
  return '#'+(i+1)
}
function summary(r:typeof defaults){
  const names=ruleLabels()
  return [r.Mode==='points'?t('Target','ඉලක්කය')+' '+r.Limit:t('Rounds','අත්')+' '+r.Limit+(r.Mode==='penalty'?' · −3':''),
    ...Object.keys(names).filter(key=>r[key as keyof typeof names]).map(key=>names[key as keyof typeof names]),
    !r.Reentry?t('Strict pass','පාස් ස්ථිරයි'):''].filter(Boolean).join(' · ')
}
export function President({name,close,initialJoin=false}:{initialJoin?:boolean;name?:string;close:()=>void}){
  const online=useStateSlice(s=>s.network==='online')
  const [checkpoint]=useState(()=>saved('president'))
  const [expanded,expand]=useState(false)
  const [settings,showSettings]=useState(false)
  const [bySuit,sortBySuit]=useState(false)
  const [screen,setScreen]=useState<'menu'|'create'|'join'>(initialJoin?'join':'menu')
  const [packs,setPacks]=useState(1)
  const [size,setSize]=useState(4)
  const [bots,setBots]=useState(1)
  const [mode,setMode]=useState(()=>initialJoin||name&&sessionStorage.getItem("president-room")?1:0)
  const [code,setCode]=useState(()=>sessionStorage.getItem('president-room')??'')
  const [game,setGame]=useState<Game>()
  useOfflineAssets(mode===0 && (screen==="create" || !!game))
  const [selected,select]=useState<number[]>([])
  const [busy,setBusy]=useState(false)
  const [rules,change]=useState(defaults)
  const [moveLatency,setMoveLatency]=useState<number|null>(null)
  const previousOnline=useRef(online)
  const ping=useStateSlice(s=>s.latency)
  const [restoring,setRestoring]=useState(()=>!!name&&!!sessionStorage.getItem("president-room"))
  useEffect(()=>{
    if(!restoring)return
    const controller=new AbortController()
    api('/president',view,{method:'POST',body:{Kind:'poll',Code:code},signal:controller.signal})
      .then(next=>{if(!controller.signal.aborted)setGame(next)})
      .catch(e=>{if(!controller.signal.aborted){if(e instanceof ApiError&&e.status===404){sessionStorage.removeItem('president-room');setCode('')}else report(explain(e))}})
      .finally(()=>{if(!controller.signal.aborted)setRestoring(false)})
    return()=>controller.abort()
  },[restoring,code])
  const [error,report]=useState('')
  const [recover,retry]=useState(false)
  const [immersive,immerse]=useState(false)
  useEffect(()=>{
    const sync=()=>immerse(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange',sync)
    return ()=>document.removeEventListener('fullscreenchange',sync)
  },[])
  const [lost,setLost]=useState(false)
  const [leaving,leave]=useState(false)
  function finish(){sessionStorage.removeItem('president-room');close()}
  async function act(kind:string){
    if(busy||restoring)return
    if(kind==='leave'&&(!game?.Code||lost)){finish();return}
    setBusy(true);report('')
    const body={Kind:kind,Name:mode===0?(name||t('You','ඔබ')):undefined,Size:size,Packs:packs,Bots:mode===2?bots:0,Code:game?.Code||code,Version:game?.Version??0,Cards:selected,Rules:kind==="create"?rules:undefined}
    const start=performance.now()
    try{
      let next:Game
      if(mode===0||kind==="restore"){
        await localEngine()
        const raw=window.presidentMove(JSON.stringify(kind==='restore'?{Kind:'restore',State:checkpoint}:body))
        if(kind==='restore')setMode(0)
        if(!raw){report(invalid());return}
        next=localMove(raw)
      }else{
        if(kind==='leave'){await api('/president',z.unknown(),{method:'POST',body});finish();return}
        next=await api('/president',view,{method:'POST',body})
        sessionStorage.setItem('president-room',next.Code)
      }
      setGame(old=>old && old.Version>next.Version?old:next);select([])
      if(mode!==0&&kind==="play")setMoveLatency(recordTiming('president.play',start))
    }catch(e){
      if(mode===0||kind==='restore'){
        resetEngine()
        monitorFault('engine')
        retry(!!game&&!game.Code)
      }else if(!(e instanceof ApiError)||!e.status||e.status>=500)monitorFault('request')
      report(e instanceof ApiError&&e.code==='illegal_move'?invalid():explain(e))
      if(e instanceof ApiError&&e.status===404&&game)setLost(true)
    }finally{setBusy(false)}
  }
  useEffect(()=>{
    if(!game?.Code)return
    return onPresident(raw=>{
      const parsed=view.safeParse(raw)
      if(!parsed.success||parsed.data.Code!==game.Code||parsed.data.Version<=game.Version)return
      const next=parsed.data
      setGame(old=>old && old.Version>=next.Version?old:next)
      select([]);report('')
    })
  },[game])
  useEffect(()=>{
    if(!game||busy||lost||recover||leaving||(!game.Code&&!game.Players[game.Turn]?.Bot))return
    const controller=new AbortController()
    let pending=false
    const poll=async()=>{
      if(pending)return
      pending=true
      try{
        const next=game.Code?await api('/president',pollResult,{method:'POST',body:{Kind:'poll',Code:game.Code,Version:game.Version},signal:controller.signal}):localMove(window.presidentMove('{"Kind":"poll"}'))
        if('Unchanged' in next)return
        if(!controller.signal.aborted&&next.Version>game.Version){setGame(old=>old && old.Version>=next.Version?old:next);select([]);report('')}
      }catch(e){
        if(controller.signal.aborted)return
        if(!game.Code){
          monitorFault('offline-poll')
          resetEngine()
          retry(true)
        }else monitorFault('sync')
        if(e instanceof ApiError&&e.status===404){setLost(true);report(t('Room closed','කාමරය වැසුණා'))}
        else report(explain(e))
      }finally{pending=false}
    }
    // Immediately reclaim the seat after a network handover.
    if(game.Code&&online&&!previousOnline.current)void poll()
    previousOnline.current=online
    const interval=visibleInterval(poll,!game.Code?720:online?8000:1500)
    return ()=>{interval();controller.abort()}
  },[game,busy,lost,recover,leaving,online])
  useEffect(()=>{setPresidentActive(!!game?.Code&&!lost);return()=>setPresidentActive(false)},[game?.Code,lost])
  const g=game
  const myTurn=g&&g.Turn===g.Me&&!busy&&!recover&&!lost&&(!g.Code||online)
  const exchange=g?.Phase==='exchange'
  const waiting=g?.Phase==='waiting'
  const done=g?.Phase==='done'
  useEffect(()=>{if(done)playSound('finish')},[done])
  const anchor=selected[0]
  const group=g?.Hand.filter(id=>Math.floor(face(id)/4)===Math.floor(face(anchor)/4)).slice(0,4)??[]
  const playing=!!g&&!waiting&&!done
  useEffect(()=>{
    if(!playing)return
    return ()=>{if(document.fullscreenElement===document.documentElement)void document.exitFullscreen().catch(()=>{})}
  },[playing])
  const seats=g?.VoiceSeats??[]
  const humans=seats.filter(Boolean)
  const voiceRoom=g?.Code&&!waiting&&!lost&&humans.length>1?g.VoiceID:undefined
  const voice=useVoice(voiceRoom??'',seats[g?.Me??0]??'',online&&!!voiceRoom,humans)
  const played=g?.Played??[]
  const back=()=>{
    if(g&&!lost)leave(true)
    else if(!g&&screen!=='menu'){setScreen('menu');report('')}
    else close()
  }
  const host=done&&g?.Code?g.Players.findIndex(p=>!p.Bot&&!p.AwayUntil):0
  const readyCount=g?.Players.filter(p=>p.Name&&(p.Bot||p.Ready)).length??0
  const humansNeeded=mode===0?1:mode===2?size-bots:size
  const labels=[t('Offline','තනිව'),t('Online','ඔන්ලයින්'),t('Mixed','මිශ්‍ර')]
  return <main data-immersive={playing&&immersive} className={playing?'hg shell hg-live':'hg shell'} data-expanded={expanded&&!!g?.Hand.length&&!exchange}>
    {settings&&<Dialog title={t('Table menu','මේසයේ මෙනුව')} close={()=>showSettings(false)}>
      <button className="button secondary" aria-pressed={immersive} onClick={()=>{
        showSettings(false)
        if(document.fullscreenElement)void document.exitFullscreen().catch(()=>immerse(false))
        else if(!immersive&&document.fullscreenEnabled)void document.documentElement.requestFullscreen().catch(()=>immerse(true))
        else immerse(!immersive)
      }}>{immersive?t('Exit full screen','පූර්ණ තිරයෙන් ඉවත් වන්න'):t('Full screen','පූර්ණ තිරය')}</button>
      <SoundSettings/>
    </Dialog>}
    <header><button className="icon-button" onClick={back} disabled={busy} aria-label="Back"><Icon name="back"/></button>
      {playing?<><h1>{t('President','ප්‍රසිඩන්ට්')}<span aria-hidden="true">♣ <i>♦ ♥</i> ♠</span></h1>
        <small>{t('Round','අත')} {g.Round}</small><SoundButton/>
        <button className="icon-button" aria-label={t('Table menu','මේසයේ මෙනුව')} onClick={()=>showSettings(true)}><EllipsisVertical size={20}/></button></>:!g&&!restoring?<><div className="hg-title"><h1>{t('President / Scum','ප්‍රසිඩන්ට් / ස්කම්')}</h1>
        <small>{t('3–10 players','ක්‍රීඩකයන් 3–10')}</small></div>
        <div className="hg-fan" aria-hidden="true"><Card card="QC"/><Card card="KH"/><Card card="AS"/></div></>:<>
      {voiceRoom?<VoiceControls names={Object.fromEntries(seats.map((id,i)=>[id,g?.Players[i]?.Name??""]))} voice={voice} capacity={humans.length}/>:<h1>{t('President','ප්‍රසිඩන්ට්')}</h1>}<small>{g?.Code|| (g?labels[0]:'3 – 10')}</small></>}</header>
    {playing&&voiceRoom&&<div className="hg-comms"><small>{g.Code}</small><VoiceControls names={Object.fromEntries(seats.map((id,i)=>[id,g?.Players[i]?.Name??""]))} voice={voice} capacity={humans.length}/></div>}
    {g?.Code&&<div className="hg-network" role="status">
      <span>{online?t('Table connected','මේසය සම්බන්ධයි'):t('Reconnecting…','නැවත සම්බන්ධ වෙමින්…')}</span>
      {online&&ping!==null&&<span>{ping} ms ping</span>}
      {moveLatency!==null&&<span>{moveLatency} ms {t('last play','අවසන් ක්‍රියාව')}</span>}
    </div>}
    {restoring?<p role="status">{t('Restoring your table…','මේසය නැවත ලබා ගනිමින්…')}</p>:!g?<section className="hg-setup">
      {screen==='menu'?<div className="hg-menu">
        {!!checkpoint&&<button disabled={busy} onClick={()=>act('restore')}><Play/><span>{t('Resume offline match','නැවත තරගයට')}<small>{t('On this device','මේ උපාංගයේ')}</small></span></button>}
        <button onClick={()=>{setMode(name&&online?1:0);setScreen('create')}}>
          <Plus/><span>{t('New match','අලුත් තරගයක්')}<small>{t('Online, mixed or offline','ඔන්ලයින්, මිශ්‍ර හෝ තනිව')}</small></span>
        </button>
        <button onClick={()=>{setMode(1);setScreen('join')}}>
          <UsersRound/><span>{t('Join room','කාමරයට එක්වන්න')}<small>{t('Enter a six-digit code','අංක හයේ කේතය ඇතුළත් කරන්න')}</small></span>
        </button>
      </div>:<>
      <h2>{screen==='create'?t('New match','අලුත් තරගයක්'):t('Join room','කාමරයට එක්වන්න')}</h2>
      {screen==='create'&&<div className="hg-modes">{labels.map((label,i)=>{
        const Symbol=[Bot,Globe,UsersRound][i]
        return <button key={i} aria-pressed={mode===i} onClick={()=>setMode(i)} disabled={busy}>
          <Symbol size={19} aria-hidden="true"/>{label}
        </button>
      })}</div>}
      {mode!==0&&!name?<div className="hg-panel">
        <p>{t('Enter your name on the home screen first.','මුලින් මුල් පිටුවේ නම ඇතුළත් කරන්න.')}</p>
        <button className="button secondary" onClick={close}>{t('Back to home','මුල් පිටුවට යන්න')}</button>
      </div>:screen==='create'?
        <div className="hg-panel">
          <div className="hg-settings">
            <label>{t('Players','ක්‍රීඩකයන්')}
              <select value={size} onChange={e=>{const n=Number(e.target.value);setSize(n);setBots(Math.min(bots,n-2))}}>
                {Array.from({length:8},(_,i)=><option key={i}>{i+3}</option>)}
              </select>
            </label>
            <label>{t('Packs','කුට්ටම්')}
              <select value={packs} onChange={e=>setPacks(Number(e.target.value))}>
                {[1,2].map(n=><option key={n}>{n}</option>)}
              </select>
            </label>
            {mode===2&&<label>{t('Bots','බොට්ලා')}
              <select value={bots} onChange={e=>setBots(Number(e.target.value))}>
                {Array.from({length:size-2},(_,i)=><option key={i}>{i+1}</option>)}
              </select>
            </label>}
          </div>
          <details className="president-rules"><summary>{t('House rules','මේසයේ නීති')}</summary>
            <div className="hg-settings">
              <label>{t('Match end','තරග අවසානය')}<select value={rules.Mode} onChange={e=>change({...rules,Mode:e.target.value})}>
                <option value="rounds">{t('Fixed rounds','අත් ගණන')}</option><option value="points">{t('Target points','ලකුණු ඉලක්කය')}</option>
                <option value="penalty">{t('Final Scum −3','අවසාන ස්කම් −3')}</option></select></label>
              <label>{rules.Mode==='points'?t('Points','ලකුණු'):t('Rounds','අත්')}<select aria-label={rules.Mode==='points'?t('Points','ලකුණු'):t('Rounds','අත්')} value={rules.Limit} onChange={e=>change({...rules,Limit:Number(e.target.value)})}>{Array.from({length:50},(_,i)=><option key={i}>{i+1}</option>)}</select></label>
            </div>
            {(Object.keys(ruleLabels()) as (keyof ReturnType<typeof ruleLabels>)[]).map(k=><label key={k}><input type="checkbox" checked={rules[k]} onChange={e=>change({...rules,[k]:e.target.checked})}/>{ruleLabels()[k]}</label>)}
          </details>
          <small>{summary(rules)}</small>
          <small>{t('Cards','කොළ')} {packs*52} · {t('People','මිනිසුන්')} {humansNeeded} · {t('Bots','බොට්ලා')} {size-humansNeeded}</small>
        <button className="button primary" disabled={busy} onClick={()=>act('create')}>
          {mode?<Plus size={19}/>:<Play size={17}/>}
          {mode?t('Create table','මේසයක් හදන්න'):t('Play with bots','බොට්ලා සමඟ ගහමු')}
        </button>
        </div>
        :<form className="hg-join" onSubmit={e=>{
          e.preventDefault()
          if(!busy&&code.length===6) act('join')
        }}>
          <label htmlFor="hg-code">{t('Room code','කාමර කේතය')}</label>
          <input id="hg-code" value={code} inputMode="numeric" placeholder="000000"
            onChange={e=>setCode(e.target.value.replace(/\D/g,'').slice(0,6))}/>
          <button className="button secondary" disabled={busy||code.length!==6}>{t('Join or resume','එක්වන්න')}</button>
        </form>}
      </>}
      <details><summary><BookOpen size={19}/>{t('How to play','ගහන විදිහ')}<ChevronDown size={18}/></summary><p>3 4 5 6 7 8 9 10 J Q K A 2</p>
      <p>{t('3–10 players. Try 4–7 with one deck or two decks for larger tables. No Jokers. Suits are equal. The first lead must include the first deck’s 3♣.','3–10 දෙනෙක්. 4–7 දෙනෙකුට එක් කුට්ටමක් හෝ වැඩි පිරිසකට දෙකක් ගන්න. ජෝකර් නැහැ. වංශ සමානයි. මුල් කුට්ටමේ 3♣ මුලින් දමන්න.')}</p>
      <p>{t('Play a single, pair or triple. Beat it with the same count of a higher rank. Matching 2s or four of a kind over any pile clear immediately. The winner leads again, or the next active seat if out.','එකක්, යුගලයක් හෝ තුනක් දමන්න. එම ගණනම ඊට ඉහළ අගයකින් දමන්න. ඒ ගණනේ 2 හෝ ඕනෑම ගොඩකට එකම අගයේ හතරක් දැමූ විට ගොඩ ඉවත් වේ. දිනූ අය හෝ ඔහු අවසන් නම් ඊළඟ අය අරඹයි.')}</p>
      <p>{t('Pass until the pile clears. If everyone else passes, the last play wins. Options allow re-entry after a new play, equal rank to skip, or the first finish on 2 to take Scum.','පාස් කළොත් ගොඩ ඉවත් වන තුරු සිටින්න. අන් සැම පාස් කළොත් අවසන් වරට දැමූ අය දිනයි. නැවත එක්වීම, සමාන අගයෙන් වාරය මඟහැරීම සහ 2කින් මුලින්ම අවසන් කළොත් ස්කම් වීම තෝරාගත හැක.')}</p>
      <p>{t('Empty your hand first. Next deal Scum gives their best two to President automatically. Return any two. At 5+ the vice pair swap one too. President leads. Revolution reverses the previous titles before tax if dealt all four suits of 3 or 2.','මුලින් අත ඉවර කරන්න. ඊළඟ අතේ ස්කම්ගේ හොඳම දෙක ප්‍රසිඩන්ට්ට ලැබේ. කැමති දෙකක් ආපසු දෙන්න. 5 සිට උප යුගලයත් එකක් මාරු කරයි. ප්‍රසිඩන්ට් අරඹයි. පෙරළිය සක්‍රිය නම් 3 හෝ 2 වංශ හතරම ලැබුණොත් මාරුවට පෙර පෙර අතේ තනතුරු පෙරළේ.')}</p>
      <p>{t('President +3, Vice President +2, Vice Scum +1, others 0. With three players use 3/2/0. Highest total wins after fixed rounds or reaching the target. Optional final Scum loses 3. Ties favour the better last finish.','ප්‍රසිඩන්ට් 3, උප ප්‍රසිඩන්ට් 2, උප ස්කම් 1, සෙසු අයට 0. තිදෙනාට 3/2/0. අත් ගණන හෝ ඉලක්කය පසු වැඩිම ලකුණු ජය ගනී. අවසන් ස්කම්ට 3ක් අඩු කළ හැක. සම නම් අවසන් අතේ ඉදිරියෙන් සිටි අය දිනයි.')}</p></details>
    </section>:<>
      {done&&<h2 className="hg-outcome" data-last={g.Order.at(-1)===g.Me} data-place={g.Order.indexOf(g.Me)+1} role="status">{g.Order[0]===g.Me?t('President','ප්‍රසිඩන්ට්'):g.Order.at(-1)===g.Me?t('Scum','ස්කම්'):t('Your place','ඔබේ ස්ථානය')+' #'+(g.Order.indexOf(g.Me)+1)}</h2>}
      {!playing&&<div className={waiting?"hg-people hg-wait":"hg-people hg-ranking"}>{(done?g.Order:g.Players.map((_,i)=>i)).map(i=>{
        const p=g.Players[i],place=g.Order.indexOf(i)
        return <div key={i} data-speaking={voice.snapshot.speaking.includes(seats[i])} className={g.Turn===i&&!waiting&&!done?'active':''}>
          {done&&<span className="hg-medal">{place===0?<Crown/>:place===g.Players.length-1?<ArrowDownCircle/>:<Medal/>}</span>}
          <strong>{waiting&&i===0?'★ ':''}{p.Name||'…'} {i===g.Me&&p.Name!=='You'&&p.Name!=='ඔබ'?t(' (you)',' (ඔබ)'):''}</strong>
          <small>{place>=0?titleAt(place,g.Players.length)+' · '+p.Score:waiting?p.Bot?'✓ Bot':p.Ready?t('✓ Ready','✓ සූදානම්'):p.Name?t('Waiting','රැඳී සිටී'):t('Open','හිස්'):p.Count+' ▤'+(p.Bot?' Bot':p.AwayUntil?t(' Away',' ඉවතට'):'')}</small>
          {done&&p.Stats&&<details className="hg-stats"><summary>{p.Stats.Cards} {t('played','දැමූ කොළ')} · {p.Count} {t('left','ඉතිරි')} · {t('Details','විස්තර')}</summary>
            <dl>{[t('Plays','වාර'),t('Passes','පාස්'),t('Burns','ඉවත් කළ ගොඩවල්'),t('Sets','කට්ටල'),t('Largest play','විශාලම ගොඩ')].map((label,j)=><div key={label}><dt>{label}</dt><dd>{[p.Stats!.Moves,p.Stats!.Passed,p.Stats!.Burns,p.Stats!.Sets,p.Stats!.Largest][j]}</dd></div>)}</dl></details>}
        </div>
      })}</div>}
      {waiting||done?<section>
        <h2>{waiting?t('Room code','කාමර කේතය')+' '+g.Code:t('Round complete','අත අවසන්')}</h2>
        <small>{summary(g.Rules)}</small>
        {g.Complete&&<strong>{t('Match winner','තරග ජය')} · {g.Players[g.Winner].Name} ({g.Players[g.Winner].Score})</strong>}
        {done&&<p>{t('Your place','ඔබේ ස්ථානය')} {g.Order.indexOf(g.Me)+1}/{g.Order.length} · {t('Cards left','ඉතිරි කොළ')} {g.Hand.length}</p>}
        {waiting&&<>
          <small>{t('Ready','සූදානම්')} {readyCount}/{g.Players.length} · {t('Cards','කොළ')} {(g.Packs||1)*52}</small>
          <button className="button secondary" disabled={busy||lost} aria-pressed={!!g.Players[g.Me].Ready} onClick={()=>act(g.Players[g.Me].Ready?'unready':'ready')}>
            {g.Players[g.Me].Ready?t('Cancel ready','සූදානම අවලංගු කරන්න'):t('Ready','සූදානම්')}
          </button>
        </>}
        {g.Me===host?<button className="button primary" disabled={busy||lost||(waiting&&readyCount!==g.Players.length)} onClick={()=>act('start')}>{g.Complete?t('Play again','නැවත ක්‍රීඩා කරන්න'):done?t('Next deal','ඊළඟ අත'):t('Start game','අරඹන්න')}</button>:<p>{t('Waiting for the host','හිමිකරු එනතුරු රැඳෙන්න')}</p>}
      </section>:<>
        <div className="hg-board">
        <TableMotion game={g}/><TableSeats game={g} speaking={voice.snapshot.speaking}/>
        <div className="hg-felt" data-turn={g.Turn===g.Me}>
          <small>{g.Last>=0?g.Players[g.Last].Name:g.Opening?t('Lead ★ 3♣','★ 3♣ දමන්න'):t('New pile','අලුත් ගොඩක්')} {g.Passes>0&&' · '+t('Passed','පාස්')+' '+g.Passes}</small>
          <div className="hg-pile" key={played.join(',')} ref={el=>{
            if(!el||el.dataset.dealt||!played.length||document.hidden||document.documentElement.dataset.motion==='reduce'||matchMedia('(prefers-reduced-motion: reduce)').matches)return
            const seat=el.closest('.hg-board')?.querySelector('[data-seat="'+g.Last+'"]')
            if(!seat)return
            el.dataset.dealt='yes'
            const a=seat.getBoundingClientRect(),b=el.getBoundingClientRect()
            el.animate([{transform:'translate('+(a.x+a.width/2-b.x-b.width/2)+'px,'+(a.y+a.height/2-b.y-b.height/2)+'px) scale(.45) rotate(-12deg)',opacity:.45},{transform:'none',opacity:1}],{duration:280,easing:'ease-out'})
          }}>{played.map(id=><Paper key={id} id={id}/>          )}</div>
        </div>
          <strong className="hg-turn" role="status">{g.Opening?'★ 3♣ · ':g.Event==='burn'?t('Burn · ','ගොඩ ඉවතට · '):g.Event==='skip'?t('Skip · ','මඟ හැරුණා · '):''}{g.Turn===g.Me?t('Your turn','ඔබේ වාරය'):g.Players[g.Turn].Name+t("’s turn","ගේ වාරය")}</strong>
          {exchange&&<p>{g.Revolt?t('Revolt · ','පෙරළිය · '):''}{t('Return','ආපසු දෙන්න')} {g.Tax} → {g.Players[g.Recipient].Name}</p>}
        </div>
        {g.Hand.length?<><div className="hg-rack">
        <div className="hg-tools">
          <button disabled={!selected.length} onClick={()=>{select([]);report('')}}>{selected.length?t('Clear','ඉවත් කරන්න')+' ('+selected.length+')':t('Your hand','ඔබේ අත')+' · '+g.Hand.length}</button>
          <div role="group" aria-label={t('Sort by','පිළිවෙළ')}>
            <button aria-pressed={!bySuit} onClick={()=>sortBySuit(false)}>{t('Rank','අංකය')}</button>
            <button aria-pressed={bySuit} onClick={()=>sortBySuit(true)}>{t('Suit','වංශය')}</button>
          </div>
          <button className="hg-expand" hidden={exchange} aria-pressed={expanded} aria-label={expanded?t('Show table','මේසය බලන්න'):t('Expand hand','අත විශාල කරන්න')} onClick={()=>expand(!expanded)}>{expanded?<Minimize2 size={18}/>:<Maximize2 size={18}/>}</button>
        </div>
        {myTurn&&!exchange&&selected.length===1&&group.length>1&&<div className="hg-chosen">
          {[2,3,4].filter(n=>n<=group.length&&(!g.Pile.length||n===g.Pile.length||n===4)).map(n=><button key={n} onClick={()=>select([anchor,...group.filter(id=>id!==anchor)].slice(0,n))}>{t('Set','ගොඩ')} × {n}</button>)}
        </div>}
        {selected.length>0&&<div className="hg-chosen">{selected.map(id=><button key={id} onClick={()=>{select(selected.filter(x=>x!==id));report('')}} aria-label={t('Remove ','ඉවත් කරන්න ')+(cardName(cardId(face(id))))}>{ranks[Math.floor(face(id)/4)]+'♣♦♥♠'[face(id)%4]} ×</button>)}</div>}
        <PresidentHand key={g.Round+'-'+bySuit} hand={g.Hand} pile={g.Pile} equal={g.Rules.EqualSkip} selected={selected} suit={bySuit}
          enabled={!!myTurn} exchange={exchange} tax={g.Tax}
          label={c=>cardName(cardId(face(c)))+(g.Opening&&c===0?t(' · Lead',' · මුලින්'): '')}
          render={c=><><Paper id={c}/>{g.Opening&&c===0&&<span className="lead-mark" aria-hidden="true">★</span>}</>}
          choose={c=>{playSound('select');report('');select(selected.includes(c)?selected.filter(x=>x!==c):exchange&&selected.length>=g.Tax?[c]:[...selected,c])}}/>
        </div>
        <div className="hg-actions">
          <button className="button secondary" disabled={!myTurn||!g.Pile.length} onClick={()=>{expand(false);void act('pass')}}>{t('Pass','පාස්')}</button>
          <button className="button secondary" disabled={!myTurn} onClick={()=>{select(g.Hint);report(g.Hint.length?'':t('No match. Pass this turn.','ගැළපෙන කාඩ් නැහැ. පාස් කරන්න.'))}}><Lightbulb size={17}/>{t('Hint','ඉඟිය')}</button>
          <button className="button primary" disabled={!myTurn||!selected.length||(exchange&&selected.length!==g.Tax)} onClick={()=>{expand(false);void act('play')}}>{exchange?t('Give','දෙන්න'):t('Play','දාන්න')} {selected.length||''}</button>
        </div></>:<p>{t('You finished. Watching the table…','ඔබේ කාඩ් අවසන්. තරගය නරඹන්න…')}</p>}
      </>}
    </>}
    {recover&&<Dialog title={t('Game interrupted','ක්‍රීඩාව නතර වුණා')} close={()=>{retry(false);finish()}}>
      <button className="button primary" onClick={()=>location.reload()}>{t('Reload to resume saved match','සුරැකි තරගයට නැවත පිවිසෙන්න')}</button>
    </Dialog>}
    {error&&<p role="alert">{error}</p>}
    {leaving&&<Dialog title={g?.Code&&waiting&&g.Me===0?t('Close for everyone?','සියල්ලන්ටම වසන්නද?'):t('Leave game?','ඉවත් වෙන්නද?')} close={()=>leave(false)}>
      {g?.Code&&!waiting&&<p>{t('A bot will play for you after 1 minute 20 seconds. Rejoin with this code to take back your seat.','විනාඩි 1යි තත්පර 20කට පසු බොට් කෙනෙක් ඔබ වෙනුවෙන් ගහනවා. මේ කේතයෙන් නැවත ඇවිත් අසුන ගන්න පුළුවන්.')} <strong>{g.Code}</strong></p>}
      <button className="button primary" disabled={busy} onClick={()=>act('leave')}>{t('Leave','ඉවත් වෙන්න')}</button>
      {error&&<p>{error}</p>}
    </Dialog>}
  </main>
}
