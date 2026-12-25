import type { Suit, Settings } from './protocol'

export const ranks = ['7','8','9','10','J','Q','K','A'] as const
export const suits = ['S','H','D','C'] as const
export const practiceDeck = suits.flatMap(suit => ranks.map(rank => rank + suit))
export type Play = { seat: number; card_id: string }
export type Practice = {
  phase: 'trump' | 'playing' | 'collecting' | 'hand-end' | 'complete';
  dealer: number; turn: number; handNumber: number; trickNumber: number;
  hands: string[][]; reserve: string[][]; trump?: Suit; trumpTeam?: number;
  current: Play[]; last: Play[]; winner?: number; tricks: [number,number];
  scores: [number,number]; carry: number; settings: Settings; summary?: {winner: number | null; tokens: number};
}
const cardSuit = (card: string) => card.at(-1) as Suit
const strength = (card: string) => ranks.indexOf(card.slice(0,-1) as typeof ranks[number])
export function legalCards(hand: string[], trick: Play[]) {
  const sameSuit = trick.length ? hand.filter(card => cardSuit(card) === cardSuit(trick[0].card_id)) : []
  return sameSuit.length ? sameSuit : [...hand]
}
function handSort(cards:string[]) {
  return [...cards].sort((a,b)=>suits.indexOf(cardSuit(a))-suits.indexOf(cardSuit(b)) || strength(b)-strength(a))
}
export function winningPlay(trick: Play[], trump: Suit): Play {
  const lead = cardSuit(trick[0].card_id)
  const value = (card:string) => strength(card) + (cardSuit(card) === trump ? 16 : cardSuit(card) === lead ? 8 : -16)
  return trick.reduce((winner, next) => value(next.card_id) > value(winner.card_id) ? next : winner)
}
export function dealPractice(settings: Settings, prior?: Practice, random:()=>number = Math.random): Practice {
  const deck = [...practiceDeck]
  for(let i=deck.length-1;i>0;i--) {const j=Math.floor(random()*(i+1)); [deck[i],deck[j]]=[deck[j],deck[i]]}
  const dealer = prior ? (prior.dealer+1)%4 : 3
  const turn = (dealer+1)%4
  const hands:string[][]=[[],[],[],[]], reserve:string[][]=[[],[],[],[]]
  let cursor=0
  for (const batch of [hands,reserve]) for(let offset=0;offset<4;offset++) {
    batch[(turn+offset)%4]=handSort(deck.slice(cursor,cursor+4));cursor+=4
  }
  return {phase:'trump', dealer,turn,handNumber:(prior?.handNumber??0)+1,trickNumber:1,hands,reserve,current:[],last:[],
    tricks:[0,0],scores:prior?[...prior.scores]:[0,0],carry:prior?.carry??0,settings}
}
export function selectPracticeTrump(state:Practice,seat:number,suit:Suit):Practice {
  if(state.phase!=='trump'||state.turn!==seat||!suits.includes(suit)) return state
  return {...state,phase:'playing',trump:suit,trumpTeam:seat%2,
    hands:state.hands.map((hand,i)=>handSort([...hand,...state.reserve[i]])),reserve:[[],[],[],[]]}
}
export function botTrump(hand:string[]):Suit {
  return [...suits].sort((a,b)=> trumpValue(hand,b)-trumpValue(hand,a))[0]
}
function trumpValue(hand:string[],suit:Suit) {
  return hand.filter(card=>cardSuit(card)===suit).reduce((sum,card)=>sum+10+strength(card),0)
}
export function botCard(hand:string[],trick:Play[],trump:Suit,seat:number):string {
  const legal=legalCards(hand,trick)
  const cost=(card:string)=>strength(card)+(cardSuit(card)===trump?9:0)
  const low=[...legal].sort((a,b)=>cost(a)-cost(b))
  if(!trick.length) {
    const nonTrump=legal.filter(card=>cardSuit(card)!==trump).sort((a,b)=>strength(b)-strength(a))
    return nonTrump[0]??low.at(-1)!
  }
  const winner=winningPlay(trick,trump)
  if(winner.seat%2===seat%2) return low[0]
  return low.find(card=>winningPlay([...trick,{seat,card_id:card}],trump).seat===seat)??low[0]
}
export function playPractice(state:Practice,seat:number,card:string):Practice {
  if(state.phase!=='playing'||state.turn!==seat||!state.trump||!legalCards(state.hands[seat],state.current).includes(card)) return state
  const hands=state.hands.map((hand,i)=>i===seat?hand.filter(c=>c!==card):hand)
  const current=[...state.current,{seat,card_id:card}]
  if(current.length!==4) return {...state,hands,current,turn:(seat+1)%4}
  const winner=winningPlay(current,state.trump).seat
  const tricks:[number,number]=[...state.tricks]
  tricks[winner%2]++
  return {...state,hands,current,winner,tricks,phase:'collecting',turn:winner}
}
export function collectPractice(state:Practice):Practice {
  if(state.phase!=='collecting') return state
  if(state.trickNumber<8) return {...state,phase:'playing',current:[],last:state.current,trickNumber:state.trickNumber+1}
  const [a,b]=state.tricks
  const winner=a===b?null:a>b?0:1
  const scores:[number,number]=[...state.scores]
  let carry=state.carry,tokens=0
  if(winner===null) carry=state.settings.tie_bonus==='single'?1:carry+1
  else {tokens=(state.tricks[winner]===8?3:winner===state.trumpTeam?1:2)+carry;scores[winner]+=tokens;carry=0}
  return {...state,phase:scores.some(score=>score>=state.settings.target_tokens)?'complete':'hand-end',scores,carry,
    current:[],last:state.current,summary:{winner,tokens}}
}

// Evaluate only public trick cards and the bot's own hand.
export function strategy(hand:string[],trick:Play[],trump:Suit,seat:number,level:string){
  const legal=legalCards(hand,trick)
  if(level==='easy')return legal[Math.floor(Math.random()*legal.length)]
  if(level==='normal')return botCard(hand,trick,trump,seat)
  const cost=(c:string)=>strength(c)+(cardSuit(c)===trump?10:0)
  const cheap=legal.slice().sort((a,b)=>cost(a)-cost(b))
  if(!trick.length){
    const ace=legal.find(c=>strength(c)===7&&cardSuit(c)!==trump)
    if(ace)return ace
    if(level==='expert'){
      const singleton=cheap.find(c=>cardSuit(c)!==trump&&legal.filter(x=>cardSuit(c)===cardSuit(x)).length===1)
      if(singleton)return singleton
    }
    return cheap[0]
  }
  const lead=winningPlay(trick,trump)
  if(lead.seat%2===seat%2)return cheap[0]
  const wins=cheap.filter(card_id=>winningPlay([...trick,{seat,card_id}],trump).seat===seat)
  if(level==='expert'&&trick.length<3&&wins.length&&cardSuit(wins[0])!==trump)return wins.at(-1)!
  return wins[0]??cheap[0]
}
