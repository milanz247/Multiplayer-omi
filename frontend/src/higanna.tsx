import {visibleInterval} from './visible'
import {useOfflineAssets} from './pwa'
import {playSound} from './sound'
import {saved,save} from './offline'
import {HigannaHand} from './HigannaHand'
import {Crown, Medal, ArrowDownCircle} from 'lucide-react'
import {Maximize2, Minimize2, Lightbulb, Layers, EllipsisVertical, Bot, Globe, UsersRound, Plus, Play, ChevronDown, BookOpen} from 'lucide-react'
import {HigannaJoker,jokerName} from './HigannaJoker'
import {memo,useEffect,useRef,useState} from 'react'
import {useVoice,VoiceControls} from './voice'
import {Card,cardName} from './deck'
import {recordTiming,onHiganna,setHigannaActive,useStateSlice} from './state'
import {z} from 'zod'
import {api,ApiError,explain} from './api'
import {say as t} from './garden'
import {Avatar,Dialog,Icon,SoundButton,SoundSettings} from './ui'
import wasm from './generated/higanna.wasm?url'
import './higanna.css'

const cards=z.array(z.number()).nullable().transform(a=>a??[])
const view=z.object({
  Packs:z.number().optional(),Code:z.string(), Phase:z.string(), Version:z.number(), Me:z.number(), Turn:z.number(),
  Round:z.number(), Last:z.number(), Streak:z.number(), Passes:z.number(),
  Players:z.array(z.object({Stats:z.object({Moves:z.number(),Passed:z.number(),Cards:z.number(),Runs:z.number(),Sets:z.number(),Jokers:z.number(),Largest:z.number()}).optional(),Avatar:z.string().optional(),Name:z.string(),Bot:z.boolean(),AwayUntil:z.number().optional(),Ready:z.boolean().optional(),Count:z.number()})),
  VoiceID:z.uuid().optional(), VoiceSeats:z.array(z.union([z.uuid(),z.literal('')])).optional(),
  Hand:cards, Played:cards.optional(), Pile:cards, Hint:cards, Order:cards, Previous:cards,
})
const choices=z.object({Options:z.array(z.array(z.number())).nullable().transform(v=>v??[])})
const pollResult=z.union([z.object({Unchanged:z.number()}),view])
const jokerResult=z.union([choices,view])
// Keep only the latest fault category and count, never cards, names or codes.
function monitorFault(category:string){
  console.warn('Higanna', category)
  try{
    const count=Number(sessionStorage.getItem('hg.failures'))||0
    sessionStorage.setItem('hg.failures',String(count+1))
    sessionStorage.setItem('hg.lastFault',category+' '+new Date().toISOString())
  }catch{ /* Storage can be unavailable in private mode. */ }
}
function localMove(raw:string){
  const data=JSON.parse(raw)
  const next=view.parse(data)
  if(data.State&&!save('higanna',next.Phase==='done'?null:data.State))monitorFault('checkpoint')
  return next
}
type Game=z.infer<typeof view>
declare global {
  interface Window {
    Go:new()=>{importObject:WebAssembly.Imports;run(instance:WebAssembly.Instance):Promise<void>}
    higannaMove:(move:string)=>string
  }
}
let engine:Promise<void>|undefined
async function load(){
  const [response]=await Promise.all([fetch(wasm),import('./generated/wasm_exec.js')])
  if(!response.ok)throw new Error('Offline engine unavailable')
  const go=new window.Go()
  const mod=typeof WebAssembly.instantiateStreaming==='function' && response.headers.get('content-type')?.split(';')[0]==='application/wasm'
    ?await WebAssembly.instantiateStreaming(response,go.importObject)
    :await WebAssembly.instantiate(await response.arrayBuffer(),go.importObject)
  void go.run(mod.instance)
}
const ranks='3 4 5 6 7 8 9 10 J Q K A 2'.split(' ')
const face=(id:number)=>id%54
const isWild=(id:number)=>face(id)>=52
function pileCards(pile:number[],played:number[]){
  const remaining=played.slice()
  // Match each physical copy only once, including repeated faces.
  return pile.map(value=>{
    const index=remaining.findIndex(id=>face(id)===value)
    return {value,id:index<0?undefined:remaining.splice(index,1)[0]}
  }).map(item=>({...item,id:item.id??remaining.shift()??item.value}))
}
const cardId=(c:number)=>ranks[Math.floor(c/4)]+'CDHS'[c%4]
const Paper=memo(function Paper({id:physical}:{id:number}){
  const id=face(physical)
  if(id>=52)return <HigannaJoker id={id}/>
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
      const king=g.Previous[0],beggar=g.Previous.at(-1)
      if(beggar!==undefined)fly([targets[before.turn],'rotate(-12deg) scale(1.4)',targets[before.turn===king?beggar:king]],0,460)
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
        {p.AwayUntil&&!p.Bot?<AwayClock until={p.AwayUntil}/>:offset!==0&&<small>{place===0?<Crown size={14}/>:place>=0?'#'+(place+1):<><Layers size={12}/>{p.Count}{p.Bot?' Bot':p.AwayUntil?' …':''}</>}</small>}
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
function extend(hand:number[],anchor:number,limit:number,run:boolean){
  const rank=Math.floor(face(anchor)/4)
  const pool=hand.filter(c=>c!==anchor)
  const group=[anchor]
  const wild=pool.filter(isWild)
  if(!run)return group.concat(pool.filter(c=>Math.floor(face(c)/4)===rank),limit?wild:[]).slice(0,limit||hand.length)
  for(let i=rank+1;i<13&&(!limit||group.length<limit);i++){
    const id=pool.find(c=>face(c)===4*i+face(anchor)%4)??wild.shift()
    if(id===undefined)break
    group.push(id)
  }
  return group
}
function invalid(){return t('Check the rank, suit and number of cards. Try Hint.','අංකය, වංශය සහ කාඩ් ගණන බලන්න. ඉඟිය බලන්න.')}
export function Higanna({name,close,initialJoin=false}:{initialJoin?:boolean;name?:string;close:()=>void}){
  const online=useStateSlice(s=>s.network==='online')
  const [checkpoint]=useState(()=>saved('higanna'))
  const [expanded,expand]=useState(false)
  const [settings,showSettings]=useState(false)
  const [bySuit,sortBySuit]=useState(false)
  const [screen,setScreen]=useState<'menu'|'create'|'join'>(initialJoin?'join':'menu')
  const [packs,setPacks]=useState(1)
  const [size,setSize]=useState(4)
  const [bots,setBots]=useState(1)
  const [mode,setMode]=useState(()=>initialJoin||name&&sessionStorage.getItem("higanna-room")?1:0)
  const [code,setCode]=useState(()=>sessionStorage.getItem('higanna-room')??'')
  const [game,setGame]=useState<Game>()
  useOfflineAssets(mode===0 && (screen==="create" || !!game))
  const [selected,select]=useState<number[]>([])
  const [busy,setBusy]=useState(false)
  const [options,setOptions]=useState<number[][]>([])
  const [moveLatency,setMoveLatency]=useState<number|null>(null)
  const ping=useStateSlice(s=>s.latency)
  const [restoring,setRestoring]=useState(()=>!!name&&!!sessionStorage.getItem("higanna-room"))
  useEffect(()=>{
    if(!restoring)return
    const controller=new AbortController()
    api('/higanna',view,{method:'POST',body:{Kind:'poll',Code:code},signal:controller.signal})
      .then(next=>{if(!controller.signal.aborted)setGame(next)})
      .catch(e=>{if(!controller.signal.aborted){if(e instanceof ApiError&&e.status===404){sessionStorage.removeItem('higanna-room');setCode('')}else report(explain(e))}})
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
  function finish(){sessionStorage.removeItem('higanna-room');close()}
  async function act(kind:string,as?:number[]){
    if(busy||restoring)return
    if(kind==='leave'&&(!game?.Code||lost)){finish();return}
    setBusy(true);report('')
    const body={Kind:kind,Name:mode===0?(name||t('You','ඔබ')):undefined,Size:size,Packs:packs,Bots:mode===2?bots:0,Code:game?.Code||code,Version:game?.Version??0,Cards:selected,As:as}
    const start=performance.now()
    try{
      let committed:Game|undefined
      if(kind==='play'&&game?.Phase==='play'&&selected.some(isWild)&&!as){
        const result=mode===0
          ?choices.parse(JSON.parse(window.higannaMove(JSON.stringify({...body,Kind:'options'}))))
          :await api('/higanna',jokerResult,{method:'POST',body:{...body,Kind:'play_or_options'}})
        if('Options' in result){
          if(!result.Options.length){report(invalid());return}
          if(result.Options.length>1){setOptions(result.Options);return}
          body.As=result.Options[0]
        }else committed=result
      }
      let next:Game
      if(mode===0||kind==="restore"){
        await (engine??=load())
        const raw=window.higannaMove(JSON.stringify(kind==='restore'?{Kind:'restore',State:checkpoint}:body))
        if(kind==='restore')setMode(0)
        if(!raw){report(invalid());return}
        next=localMove(raw)
      }else{
        if(kind==='leave'){await api('/higanna',z.unknown(),{method:'POST',body});finish();return}
        next=committed??await api('/higanna',view,{method:'POST',body})
        sessionStorage.setItem('higanna-room',next.Code)
      }
      setGame(old=>old && old.Version>next.Version?old:next);select([]);setOptions([])
      if(mode!==0&&kind==="play")setMoveLatency(recordTiming('higanna.play',start))
    }catch(e){
      if(mode===0||kind==='restore'){
        engine=undefined
        monitorFault('engine')
        retry(!!game&&!game.Code)
      }else if(!(e instanceof ApiError)||!e.status||e.status>=500)monitorFault('request')
      report(e instanceof ApiError&&e.code==='illegal_move'?invalid():explain(e))
      if(e instanceof ApiError&&e.status===404&&game)setLost(true)
    }finally{setBusy(false)}
  }
  useEffect(()=>{
    if(!game?.Code)return
    return onHiganna(raw=>{
      const parsed=view.safeParse(raw)
      if(!parsed.success||parsed.data.Code!==game.Code||parsed.data.Version<=game.Version)return
      const next=parsed.data
      setGame(old=>old && old.Version>=next.Version?old:next)
      select([]);setOptions([]);report('')
    })
  },[game])
  useEffect(()=>{
    if(!game||busy||lost||recover||leaving||(!game.Code&&!game.Players[game.Turn]?.Bot))return
    const controller=new AbortController()
    let pending=false
    const interval=visibleInterval(async()=>{
      if(pending)return
      pending=true
      try{
        const next=game.Code?await api('/higanna',pollResult,{method:'POST',body:{Kind:'poll',Code:game.Code,Version:game.Version},signal:controller.signal}):localMove(window.higannaMove('{"Kind":"poll"}'))
        if('Unchanged' in next)return
        if(!controller.signal.aborted&&next.Version>game.Version){setGame(old=>old && old.Version>=next.Version?old:next);select([]);setOptions([]);report('')}
      }catch(e){
        if(controller.signal.aborted)return
        if(!game.Code){
          monitorFault('offline-poll')
          engine=undefined
          retry(true)
        }else monitorFault('sync')
        if(e instanceof ApiError&&e.status===404){setLost(true);report(t('Room closed','කාමරය වැසුණා'))}
        else report(explain(e))
      }finally{pending=false}
    // Bots advance on poll. Human turns normally arrive over WebSocket.
    },!game.Code?720:game.Players[game.Turn]?.Bot?780:online?8000:1500)
    return ()=>{interval();controller.abort()}
  },[game,busy,lost,recover,leaving,online])
  useEffect(()=>{setHigannaActive(!!game?.Code&&!lost);return()=>setHigannaActive(false)},[game?.Code,lost])
  const g=game
  const myTurn=g&&g.Turn===g.Me&&!busy&&!recover&&!lost&&(!g.Code||online)
  const exchange=g?.Phase==='exchange'
  const waiting=g?.Phase==='waiting'
  const done=g?.Phase==='done'
  useEffect(()=>{if(done)playSound('finish')},[done])
  const anchor=selected[0]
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
      {playing?<><h1>{t('Higanna','හිඟන්නා')}<span aria-hidden="true">♣ <i>♦ ♥</i> ♠</span></h1>
        <small>{t('Round','අත')} {g.Round}</small><SoundButton/>
        <button className="icon-button" aria-label={t('Table menu','මේසයේ මෙනුව')} onClick={()=>showSettings(true)}><EllipsisVertical size={20}/></button></>:!g&&!restoring?<><div className="hg-title"><h1>{t('Higanna','හිඟන්නා')}</h1>
        <small>{t('3–10 players','ක්‍රීඩකයන් 3–10')}</small></div>
        <div className="hg-fan" aria-hidden="true"><Card card="QC"/><Card card="KH"/><Card card="AS"/></div></>:<>
      {voiceRoom?<VoiceControls voice={voice} capacity={humans.length}/>:<h1>{t('Higanna','හිඟන්නා')}</h1>}<small>{g?.Code|| (g?labels[0]:'3 – 5')}</small></>}</header>
    {playing&&voiceRoom&&<div className="hg-comms"><small>{g.Code}</small><VoiceControls voice={voice} capacity={humans.length}/></div>}
    {g?.Code&&<div className="hg-network" role="status">
      <span>{online?t('Table connected','මේසය සම්බන්ධයි'):t('Reconnecting…','නැවත සම්බන්ධ වෙමින්…')}</span>
      {online&&ping!==null&&<span>{ping} ms ping</span>}
      {moveLatency!==null&&<span>{moveLatency} ms {t('last play','අවසන් ක්‍රියාව')}</span>}
    </div>}
    {restoring?<p role="status">{t('Restoring your table…','මේසය නැවත ලබා ගනිමින්…')}</p>:!g?<section className="hg-setup">
      {screen==='menu'?<div className="hg-menu">
        {!!checkpoint&&<button disabled={busy} onClick={()=>act('restore')}><Play/><span>{t('Resume offline match','නැවත තරගයට')}<small>{t('On this device','මේ උපාංගයේ')}</small></span></button>}
        <button onClick={()=>{setMode(name?1:0);setScreen('create')}}>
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
                {[1,2,3,4].map(n=><option key={n}>{n}</option>)}
              </select>
            </label>
            {mode===2&&<label>{t('Bots','බොට්ලා')}
              <select value={bots} onChange={e=>setBots(Number(e.target.value))}>
                {Array.from({length:size-2},(_,i)=><option key={i}>{i+1}</option>)}
              </select>
            </label>}
          </div>
          <small>{t('Cards','කොළ')} {packs*54} · {t('People','මිනිසුන්')} {humansNeeded} · {t('Bots','බොට්ලා')} {size-humansNeeded}</small>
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
      <p>{t('Each pack has 54 cards including two wild Jokers. Two 3s and a Joker make three 3s. Jokers can fill gaps in suited runs. Alone, a Joker plays as 2 or the required locked rank. Give a Joker first during exchange.', 'හැම කුට්ටමකම ජෝකර් දෙකක් සමඟ කොළ 54ක් තියෙනවා. තුනේ කොළ දෙකකට ජෝකර් එකක් දැම්මොත් තුනේ කොළ තුනයි. එකම වංශයේ පෙළක අඩු කොළත් පුරවන්න පුළුවන්. තනි ජෝකර් එක 2 ලෙස හෝ ලොක් වුණු අංකය ලෙස ගන්නවා. හුවමාරුවේදී මුලින්ම ජෝකර් දෙන්න.')}</p>
      <p>{t('Play equal ranks or a suited run of 2 or more. Follow with the same count. Start your run above the previous high card. Any one suit works, e.g. 7♣ 8♣ → 10♠ J♠. Three consecutive singles lock the next rank. Passes last one turn.','එකම අංකයේ කාඩ් හෝ එකම වංශයේ අනුපිළිවෙළින් කාඩ් 2ක් හෝ වැඩි ගණනක් දාන්න. ඊළඟ ගොඩත් ඒ ගණනමයි. කලින් පෙළේ අන්තිම කොළයට වඩා ඉහළ ඕනෑම කොළයකින් පටන් ගන්න. ඔබේ පෙළ එකම වංශයකින් දාන්න. උදා. 7♣ 8♣ → 10♠ J♠. තනි කාඩ් තුනක් පිළිවෙළට වැටුණොත් ඊළඟ අංකය පමණයි. පාස් එක වාරයකටයි.')}</p>
      <p>{t('Finish first to become King. The last player gives their highest card to the King next deal. The King returns any card and the runner-up leads.','මුලින්ම කොළ ඉවර කරන කෙනා රජා. ඊළඟ අතේ හිඟන්නා වැඩිම කොළය රජාට දෙනවා. රජා කැමති කොළයක් ආපහු දෙනවා. දෙවැනියා අත පටන් ගන්නවා.')}</p></details>
    </section>:<>
      {done&&<h2 className="hg-outcome" data-last={g.Order.at(-1)===g.Me} data-place={g.Order.indexOf(g.Me)+1} role="status">{g.Order[0]===g.Me?t('You won the crown','ඔබ රජා වුණා!'):g.Order.at(-1)===g.Me?t('Last place · Try again','අවසන් ස්ථානය · නැවත උත්සාහ කරමු'):t('Your place','ඔබේ ස්ථානය')+' #'+(g.Order.indexOf(g.Me)+1)}</h2>}
      {!playing&&<div className={waiting?"hg-people hg-wait":"hg-people hg-ranking"}>{(done?g.Order:g.Players.map((_,i)=>i)).map(i=>{
        const p=g.Players[i],place=g.Order.indexOf(i)
        return <div key={i} data-speaking={voice.snapshot.speaking.includes(seats[i])} className={g.Turn===i&&!waiting&&!done?'active':''}>
          {done&&<span className="hg-medal">{place===0?<Crown/>:place===g.Players.length-1?<ArrowDownCircle/>:<Medal/>}</span>}
          <strong>{waiting&&i===0?'★ ':''}{p.Name||'…'} {i===g.Me&&p.Name!=='You'&&p.Name!=='ඔබ'?t(' (you)',' (ඔබ)'):''}</strong>
          <small>{place===0?t('King','රජා'):place===g.Players.length-1?t('Beggar','හිඟන්නා'):place>=0?'#'+(place+1):waiting?p.Bot?'✓ Bot':p.Ready?t('✓ Ready','✓ සූදානම්'):p.Name?t('Waiting','රැඳී සිටී'):t('Open','හිස්'):p.Count+' ▤'+(p.Bot?' Bot':p.AwayUntil?t(' Away',' ඉවතට'):'')}</small>
          {done&&p.Stats&&<details className="hg-stats"><summary>{p.Stats.Cards} {t('played','දැමූ කොළ')} · {p.Count} {t('left','ඉතිරි')} · {t('Details','විස්තර')}</summary>
            <dl>{[t('Plays','වාර'),t('Passes','පාස්'),t('Runs','පෙළ'),t('Sets','කට්ටල'),t('Jokers','ජෝකර්'),t('Largest play','විශාලම ගොඩ')].map((label,j)=><div key={label}><dt>{label}</dt><dd>{[p.Stats!.Moves,p.Stats!.Passed,p.Stats!.Runs,p.Stats!.Sets,p.Stats!.Jokers,p.Stats!.Largest][j]}</dd></div>)}</dl></details>}
        </div>
      })}</div>}
      {waiting||done?<section>
        <h2>{waiting?t('Room code','කාමර කේතය')+' '+g.Code:t('Round complete','අත අවසන්')}</h2>
        {done&&<p>{t('Your place','ඔබේ ස්ථානය')} {g.Order.indexOf(g.Me)+1}/{g.Order.length} · {t('Cards left','ඉතිරි කොළ')} {g.Hand.length}</p>}
        {waiting&&<>
          <small>{t('Ready','සූදානම්')} {readyCount}/{g.Players.length} · {t('Cards','කොළ')} {(g.Packs||1)*54}</small>
          <button className="button secondary" disabled={busy||lost} aria-pressed={!!g.Players[g.Me].Ready} onClick={()=>act(g.Players[g.Me].Ready?'unready':'ready')}>
            {g.Players[g.Me].Ready?t('Cancel ready','සූදානම අවලංගු කරන්න'):t('Ready','සූදානම්')}
          </button>
        </>}
        {g.Me===host?<button className="button primary" disabled={busy||lost||(waiting&&readyCount!==g.Players.length)} onClick={()=>act('start')}>{done?t('Next deal','ඊළඟ අත'):t('Start game','අරඹන්න')}</button>:<p>{t('Waiting for the host','හිමිකරු එනතුරු රැඳෙන්න')}</p>}
      </section>:<>
        <div className="hg-board">
        <TableMotion game={g}/><TableSeats game={g} speaking={voice.snapshot.speaking}/>
        <div className="hg-felt" data-turn={g.Turn===g.Me}>
          <small>{g.Last>=0?g.Players[g.Last].Name:t('New pile','අලුත් ගොඩක්')} {g.Passes>0&&' · '+t('Passed','පාස්')+' '+g.Passes}</small>
          <div className="hg-pile" key={played.join(',')} ref={el=>{
            if(!el||el.dataset.dealt||!played.length||document.hidden||document.documentElement.dataset.motion==='reduce'||matchMedia('(prefers-reduced-motion: reduce)').matches)return
            const seat=el.closest('.hg-board')?.querySelector('[data-seat="'+g.Last+'"]')
            if(!seat)return
            el.dataset.dealt='yes'
            const a=seat.getBoundingClientRect(),b=el.getBoundingClientRect()
            el.animate([{transform:'translate('+(a.x+a.width/2-b.x-b.width/2)+'px,'+(a.y+a.height/2-b.y-b.height/2)+'px) scale(.45) rotate(-12deg)',opacity:.45},{transform:'none',opacity:1}],{duration:280,easing:'ease-out'})
          }}>{pileCards(g.Pile,played).map(({value:c,id})=>isWild(id)
              ?<span className="hg-wild" key={id}><Paper id={id}/><b>{ranks[Math.floor(c/4)]}{'♣♦♥♠'[c%4]}</b></span>
              :<Paper id={id} key={id}/>
          )}</div>
        </div>
          <strong className="hg-turn" role="status">{g.Streak>=3?t('Locked to ','ලොක් වී ඇත ')+ranks[Math.floor(g.Pile[0]/4)+1]+' · ':''}{g.Turn===g.Me?t('Your turn','ඔබේ වාරය'):g.Players[g.Turn].Name+t("’s turn","ගේ වාරය")}</strong>
          {exchange&&<p>{g.Turn===g.Previous[0]?t('King gives one card of choice','රජා කැමති කාඩ් එකක් දෙන්න'):t('Give the king your highest card','රජාට වැඩිම කාඩ් එක දෙන්න')}</p>}
        </div>
        {g.Hand.length?<><div className="hg-rack">
        <div className="hg-tools">
          <button disabled={!selected.length} onClick={()=>{select([]);setOptions([]);report('')}}>{selected.length?t('Clear','ඉවත් කරන්න')+' ('+selected.length+')':t('Your hand','ඔබේ අත')+' · '+g.Hand.length}</button>
          <div role="group" aria-label={t('Sort by','පිළිවෙළ')}>
            <button aria-pressed={!bySuit} onClick={()=>sortBySuit(false)}>{t('Rank','අංකය')}</button>
            <button aria-pressed={bySuit} onClick={()=>sortBySuit(true)}>{t('Suit','වංශය')}</button>
          </div>
          <button className="hg-expand" hidden={exchange} aria-pressed={expanded} aria-label={expanded?t('Show table','මේසය බලන්න'):t('Expand hand','අත විශාල කරන්න')} onClick={()=>expand(!expanded)}>{expanded?<Minimize2 size={18}/>:<Maximize2 size={18}/>}</button>
        </div>
        {myTurn&&!exchange&&selected.length===1&&!isWild(anchor)&&g.Pile.length!==1&&<div className="hg-chosen">{[false,true].map(run=>{
          if(g.Pile.length&&run!==(Math.floor(g.Pile[0]/4)!==Math.floor(g.Pile[1]/4)))return null
          const group=extend(g.Hand,anchor,g.Pile.length,run)
          if(group.length<2||g.Pile.length&&group.length!==g.Pile.length)return null
          return <button key={String(run)} onClick={()=>{select(group);playSound('select')}}>{run?t('Run','පෙළ'):t('Set','ගොඩ')} × {group.length}</button>
        })}</div>}
        {selected.length>0&&<div className="hg-chosen">{selected.map(id=><button key={id} onClick={()=>{select(selected.filter(x=>x!==id));report('')}} aria-label={t('Remove ','ඉවත් කරන්න ')+(isWild(id)?jokerName(face(id)):cardName(cardId(face(id))))}>{isWild(id)?'JK':ranks[Math.floor(face(id)/4)]+'♣♦♥♠'[face(id)%4]} ×</button>)}</div>}
        <HigannaHand key={g.Round+'-'+bySuit} hand={g.Hand} pile={g.Pile} streak={g.Streak} selected={selected} suit={bySuit}
          enabled={!!myTurn} exchange={exchange} tribute={g.Me!==g.Previous[0]}
          label={c=>isWild(c)?jokerName(face(c)):cardName(cardId(face(c)))} render={c=><Paper id={c}/>}
          choose={c=>{playSound('select');report('');select(selected.includes(c)?selected.filter(x=>x!==c):exchange?[c]:[...selected,c])}}/>
        </div>
        <div className="hg-actions">
          <button className="button secondary" disabled={!myTurn||!g.Pile.length} onClick={()=>{expand(false);void act('pass')}}>{t('Pass','පාස්')}</button>
          <button className="button secondary" disabled={!myTurn} onClick={()=>{select(g.Hint);report(g.Hint.length?'':t('No match. Pass this turn.','ගැළපෙන කාඩ් නැහැ. පාස් කරන්න.'))}}><Lightbulb size={17}/>{t('Hint','ඉඟිය')}</button>
          <button className="button primary" disabled={!myTurn||!selected.length} onClick={()=>{expand(false);void act('play')}}>{exchange?t('Give','දෙන්න'):t('Play','දාන්න')} {selected.length||''}</button>
        </div></>:<p>{t('You finished. Watching the table…','ඔබේ කාඩ් අවසන්. තරගය නරඹන්න…')}</p>}
      </>}
    </>}
    {recover&&<Dialog title={t('Game interrupted','ක්‍රීඩාව නතර වුණා')} close={()=>{retry(false);finish()}}>
      <button className="button primary" onClick={()=>location.reload()}>{t('Reload to resume saved match','සුරැකි තරගයට නැවත පිවිසෙන්න')}</button>
    </Dialog>}
    {error&&<p role="alert">{error}</p>}
    {options.length>0&&<Dialog title={t('Choose Joker combination','ජෝකර් ගොඩ තෝරන්න')} close={()=>setOptions([])}>
      <div className="hg-options">{options.map((cards,i)=><button className="button secondary" key={i} onClick={()=>{setOptions([]);void act('play',cards)}} disabled={!myTurn}>
        <span>{cards.length>1?t(Math.floor(cards[0]/4)===Math.floor(cards[1]/4)?'Set':'Sequence',Math.floor(cards[0]/4)===Math.floor(cards[1]/4)?'ගොඩ':'පෙළ'):t('Single','තනි කොළය')}</span>
        <span>{cards.map(c=>ranks[Math.floor(c/4)]+'♣♦♥♠'[c%4]).join('  ')}</span>
      </button>)}</div>
    </Dialog>}
    {leaving&&<Dialog title={g?.Code&&waiting&&g.Me===0?t('Close for everyone?','සියල්ලන්ටම වසන්නද?'):t('Leave game?','ඉවත් වෙන්නද?')} close={()=>leave(false)}>
      {g?.Code&&!waiting&&<p>{t('A bot will play for you after 1 minute 20 seconds. Rejoin with this code to take back your seat.','විනාඩි 1යි තත්පර 20කට පසු බොට් කෙනෙක් ඔබ වෙනුවෙන් ගහනවා. මේ කේතයෙන් නැවත ඇවිත් අසුන ගන්න පුළුවන්.')} <strong>{g.Code}</strong></p>}
      <button className="button primary" disabled={busy} onClick={()=>act('leave')}>{t('Leave','ඉවත් වෙන්න')}</button>
      {error&&<p>{error}</p>}
    </Dialog>}
  </main>
}
