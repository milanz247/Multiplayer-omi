import {useOfflineAssets} from './pwa'
import {save,saved} from './offline'
import {z} from 'zod'
import {practiceDeck} from './practice-engine'
import { useEffect, useState } from 'react'
import { m, useReducedMotion } from 'motion/react'
import { say } from './garden'
import { tr } from './lang'
import { strategy, winningPlay, botTrump, collectPractice, dealPractice, legalCards, playPractice, selectPracticeTrump, type Practice } from './practice-engine'
import { relativeSeat, type Game, type Settings, type Suit } from './protocol'
import { Hand, PlayerSeat, PlayFeedback, Score, TrumpPicker, useTrickCollection } from './table'
import { Card, Dialog, FieldSettings, Icon, Mark, SoundButton, SoundSettings, suits } from './ui'
import { playSound, stopSounds } from './sound'
import { KapothiCelebration, isKapothi, useTurnHaptic, vibrateFeedback } from './gameplay-ux'

function resumePractice():Practice|undefined {
  const seat=z.int().min(0).max(3), card=z.enum(practiceDeck)
  const plays=z.array(z.object({seat,card_id:card})).max(4)
  const hands=z.array(z.array(card).max(8)).length(4)
  const pair=z.tuple([z.int(),z.int()])
  const result=z.object({phase:z.enum(['playing','trump','collecting','hand-end']),turn:seat,dealer:seat,
    handNumber:z.int(),trickNumber:z.int(),hands,reserve:hands,current:plays,last:plays,
    scores:pair,tricks:pair,carry:z.int(),winner:seat.optional(),trump:z.enum(['S','H','D','C']).optional(),
    trumpTeam:seat.optional(),summary:z.object({winner:seat.nullable(),tokens:z.int()}).optional(),
    settings:z.object({target_tokens:z.union([z.literal(5),z.literal(10)]),tie_bonus:z.enum(['single','accumulate'])})}).safeParse(saved('practice'))
  if(!result.success)return
  const s=result.data
  if(s.phase==='collecting'&&(s.winner===undefined||s.current.length!==4))return
  if(s.phase==='playing'&&(!s.trump||!s.hands[s.turn].length))return
  if(s.phase==='trump'&&s.hands.some(h=>h.length!==4))return
  return s
}
function players(name?:string, avatarId?:string):Game['players'] {
  return [name || tr('You'), say('Nimal','නිමල්'), say('Amali','අමාලි'), say('Kasun','කසුන්')].map((display_name,seat)=>({
    player_id:'practice-'+seat,display_name,avatar_id:seat===0?avatarId:undefined,seat,team:seat%2 as 0|1,ready:true,connected:true,rematch_accepted:false,
  }))
}
export function PracticePage({home,name,avatarId}:{home:()=>void;name?:string;avatarId?:string}) {
  useOfflineAssets(true, 'practice')
  const [tips,coach]=useState<string[]>([])
  const [level,setLevel]=useState('normal')
  const [settings,setSettings]=useState<Settings>({target_tokens:5,tie_bonus:'accumulate'})
  const [checkpoint]=useState(resumePractice)
  const [match,setMatch]=useState<Practice>()
  const [menu,setMenu]=useState<'settings'|'leave'|'last'>()
  useEffect(()=>{if(match)save('practice',match.phase==='complete'?null:match)},[match])
  const reduced=useReducedMotion()
  const people=players(name,avatarId)
  const trickRef=useTrickCollection(match?.phase==='collecting'?match.winner??undefined:undefined)
  const kapothi=match?.summary && isKapothi(match.tricks,match.summary.winner) ? {won:match.summary.winner===0,tokens:match.summary.tokens} : undefined
  useTurnHaptic(match && match.turn===0 && ['trump','playing'].includes(match.phase) ? `practice:${match.handNumber}:${match.trickNumber}:${match.current.length}:${match.phase}` : undefined)
  const start=()=>{coach([]);playSound('deal');setMatch(dealPractice(settings))}
  useEffect(()=>()=>stopSounds(),[])
  useEffect(()=>{
    if(!match||menu||match.phase==='complete')return
    const state=match
    let action:(()=>Practice)|undefined
    let sound:Parameters<typeof playSound>[0]='slide'
    let delay=reduced?220:620
    if (state.phase==='trump'&&state.turn!==0) {
      action=()=>selectPracticeTrump(state,state.turn,botTrump(state.hands[state.turn]));sound='deal'
    }else if(state.phase==='playing'&&state.turn!==0&&state.trump){
      action=()=>{
        return playPractice(state,state.turn,strategy(state.hands[state.turn],state.current,state.trump!,state.turn,level))
      }
    }else if(state.phase==='collecting'){
      action=()=>collectPractice(state);sound='collect';delay=reduced?850:1150
    }else if(state.phase==='hand-end'){
      action=()=>dealPractice(state.settings,state);sound='deal';delay=isKapothi(state.tricks,state.summary?.winner) ? 2600 : 1800
    }
    if(!action)return
    const timer=setTimeout(()=>{playSound(sound);setMatch(old=>old===state?action!():old)},delay)
    return ()=>clearTimeout(timer)
  },[match,menu,reduced,level])
  function select(suit:Suit) { if(!match||match.turn!==0||match.phase!=='trump')return;playSound('deal');setMatch(old=>old&&selectPracticeTrump(old,0,suit)) }
  function play(card:string) { if(!match||match.turn!==0||match.phase!=='playing'||!legalCards(match.hands[0],match.current).includes(card))return;if(match.current.length===3&&match.trump){
    const best=strategy(match.hands[0],match.current,match.trump,0,'expert')
    const wins=(card_id:string)=>winningPlay([...match.current,{seat:0,card_id}],match.trump!).seat%2===0
    if(!wins(card)&&wins(best))coach(old=>[say('Last seat could win with ','අවසන් අසුනේ ජය ගත හැකි කොළය ')+best,...old])
  }
  playSound('slide');vibrateFeedback('card');setMatch(old=>old&&playPractice(old,0,card)) }
  if(!match)return <main className="shell practice-setup">
    <button className="icon-button" aria-label={tr('Return home')} onClick={home}><Icon name="back"/></button>
    <div className="practice-setup-heading"><Mark/><h1>{say('Test Play','පුහුණු තරගය')}</h1><p>{say('Play Omi with three computer players. No room or internet connection required once the app is loaded.','බොට් ක්‍රීඩකයන් තිදෙනෙකු සමඟ ඕමි ගහමු. යෙදුම විවෘත වූ පසු කාමරයක් හෝ අන්තර්ජාලය අවශ්‍ය නැහැ.')}</p></div>
    <div className="practice-roster">{people.map((person,i)=><span key={person.player_id}><strong>{person.display_name}</strong><small>{i===0?say('You','ඔබ'):i===2?say('Partner · Bot','හවුල්කරු · බොට්'):say('Opponent · Bot','ප්‍රතිවාදී · බොට්')}</small></span>)}</div>
    {checkpoint&&<button className="button secondary full" onClick={()=>{setSettings(checkpoint.settings);setMatch(checkpoint)}}>{say('Resume practice','පුහුණුව දිගටම කරමු')} · {checkpoint.scores.join(' – ')}</button>}
    <label>{say('Practice bots','පුහුණු බොට්ලා')} <select value={level} onChange={e=>setLevel(e.target.value)}>
      <option value="easy">Beginner</option><option value="normal">Intermediate</option><option value="hard">Advanced</option><option value="expert">Expert</option>
    </select></label>
    <FieldSettings value={settings} change={setSettings}/>
    <button className="button primary full" onClick={start}>{say('Start practice','පුහුණුව අරඹන්න')}</button>
  </main>
  if(match.phase==='complete')return <main className="shell result-page practice-result">
    <Mark/><Card card={match.scores[0]>=match.settings.target_tokens?'AS':undefined}/>
    {kapothi&&<KapothiCelebration {...kapothi} persistent/>}
    <h1>{match.scores[0]>=match.settings.target_tokens?tr('Victory'):tr('Defeat')}</h1>
    <p>{say('Practice match complete','පුහුණු තරගය අවසන්')}</p>
    <p>Final hand · {match.tricks[0]}/8 tricks · Missed fourth-seat wins {tips.length}</p>
    {tips.slice(0,4).map((tip,i)=><small key={i}>{tip}</small>)}
    <Score tokens={match.scores} tricks={match.tricks} target={match.settings.target_tokens} carry={0} final/>
    <button className="button primary full" onClick={start}>{say('Play again','නැවත ගහමු')}</button>
    <button className="button secondary full" onClick={home}>{tr('Return home')}</button>
  </main>
  const myTurn=match.turn===0&&match.phase==='playing'
  const choosing=match.phase==='trump'
  const collecting=match.phase==='collecting'
  const legal=myTurn?legalCards(match.hands[0],match.current):[]
  const turnActive=match.phase==='playing'||choosing
  const status=choosing?(match.turn===0?tr('Choose trump'):tr('Waiting for trump')):collecting?match.winner===0?say('You won the trick','ඔබ වටය දිනුවා'):say(`${people[match.winner!].display_name} won the trick`,`${people[match.winner!].display_name} වටය දිනුවා`):match.phase==='hand-end'?say('Next hand…','ඊළඟ අත…'):myTurn?tr('Your turn'):say(`${people[match.turn].display_name} is playing`,`${people[match.turn].display_name} ගහනවා`)
  return <m.main className="shell game-page practice-page" data-phase={choosing?'SELECTING_TRUMP':'PLAYING'} initial={{opacity:0}} animate={{opacity:1}}>
    <div className="game-top">
      <div className="game-info"><span className="practice-tag">{say('Practice','පුහුණුව')}</span><span>{tr('Hand')} {match.handNumber} · {tr('trick')} {match.trickNumber}/8</span>
        <div className="trump-label">{match.trump?<><strong className={'HD'.includes(match.trump)?'suit-red':''}>{suits[match.trump].symbol}</strong>{tr(suits[match.trump].name)}</>:tr('Trump pending')}</div>
      </div>
      <Score mine={0} tokens={match.scores} tricks={match.tricks} target={match.settings.target_tokens} carry={match.carry}/>
      <div className="game-right"><SoundButton/><button className="icon-button" aria-label={tr('Table menu')} onClick={()=>setMenu('settings')}><Icon name="menu"/></button></div>
    </div>
    <div className="felt-table">
      <div className="felt-ring" aria-hidden="true"/>
      <button className="board-tool board-back" aria-label={tr('Return home')} onClick={()=>setMenu('leave')}><Icon name="back"/></button>
      <button className="board-tool board-eye" aria-label={say('Last trick','පසුගිය වටය')} disabled={!match.last.length} onClick={()=>setMenu('last')}>
        <svg viewBox="0 0 32 24" width="26" fill="none" stroke="currentColor" strokeWidth="2.3"><path d="M2 12Q16 -7 30 12Q16 31 2 12Z"/><circle cx="16" cy="12" r="4"/></svg>
      </button>
      {people.slice(1).map(person=><PlayerSeat key={person.player_id} player={person} bot place={relativeSeat(0,person.seat)} count={match.hands[person.seat].length} turn={turnActive&&match.turn===person.seat} dealer={match.dealer===person.seat} winner={collecting&&match.winner===person.seat} deal={String(match.handNumber)}/>)}
      <div ref={trickRef} className={`trick ${collecting?`collect-to-${relativeSeat(0,match.winner!)}`:''}`} aria-label={say('Current trick','වත්මන් වටය')}>
        {match.current.map(({seat,card_id},i)=><div key={`${match.handNumber}:${card_id}`} className={`trick-card trick-${relativeSeat(0,seat)} ${collecting&&seat===match.winner?'winner-card':''}`}><div className={i===match.current.length-1?'fly-card':''}><Card card={card_id}/></div></div>)}
      </div>
      {choosing&&<div className="trump-overlay">{match.turn===0?<TrumpPicker key={match.handNumber} disabled={!!menu} select={select}/>:<div className="table-message"><strong>{tr('Choosing trump')}</strong><small>{people[match.turn].display_name}</small></div>}</div>}
      {match.phase==='hand-end'&&kapothi&&<KapothiCelebration key={match.handNumber} {...kapothi}/>}
      {match.phase==='hand-end'&&!kapothi&&match.summary&&<div className="hand-summary" role="status">{match.summary.winner===null?tr('Hand tied · 4–4'):`${match.summary.winner===0?say('We win','අපි දිනුවා'):say('They win','එයාලා දිනුවා')} · +${match.summary.tokens}`}</div>}
    </div>
    <div className="hand-area">
      <div className="local-rail"><PlayerSeat player={people[0]} place="bottom" me count={0} turn={turnActive&&match.turn===0} dealer={match.dealer===0} winner={collecting&&match.winner===0}/><PlayFeedback tone={collecting?'winner':myTurn||choosing&&match.turn===0?'turn':'waiting'}>{status}</PlayFeedback></div>
      <Hand key={match.handNumber} hand={match.hands[0]} legal={legal} disabled={!!menu||!myTurn} choose={play} dealKey={String(match.handNumber)}/>
    </div>
    {menu&&<Dialog title={menu==='settings'?tr('Settings'):menu==='last'?say('Last trick','පසුගිය වටය'):say('Leave practice?','පුහුණුවෙන් යන්නද?')} close={()=>setMenu(undefined)}>
      {menu==='settings'?<><SoundSettings/>{tips.length>0&&<p>{tips[0]}</p>}<button className="button secondary" onClick={()=>setMenu('leave')}>{tr('Return home')}</button></>:menu==='last'?<div className="last-cards">{match.last.map(move=><div key={move.seat}><Card card={move.card_id}/><small>{people[move.seat].display_name}</small></div>)}</div>:<><p>{say('Resume on this device from Practice.','මේ උපාංගයෙන් නැවත පුහුණුවට එන්න.')}</p><button className="button primary" onClick={home}>{tr('Return home')}</button><button className="button secondary" onClick={()=>setMenu(undefined)}>{say('Keep playing','දිගටම ගහමු')}</button></>}
    </Dialog>}
  </m.main>
}
