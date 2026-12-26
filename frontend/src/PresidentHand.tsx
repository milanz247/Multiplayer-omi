import {useMemo,useState,useRef,type ReactNode} from 'react'
import {m} from 'motion/react'
import {Grip, Layers, Move, Check} from 'lucide-react'
import {say as t} from './garden'
import {vibrateFeedback} from './gameplay-ux'

const face=(id:number)=>id%52
const rank=(id:number)=>Math.floor(face(id)/4)
export function fits(hand:number[],picked:number[],pile:number[],equal:boolean){
  if(!picked.length||picked.length>4||new Set(picked).size!==picked.length)return false
  const r=rank(picked[0])
  if(!picked.every(c=>hand.includes(c)&&rank(c)===r))return false
  const available=hand.filter(c=>rank(c)===r).length
  if(!pile.length||available>=4)return true
  return available>=pile.length&&picked.length<=pile.length&&(r>rank(pile[0])||equal&&r===rank(pile[0]))
}
type Props={hand:number[];pile:number[];equal:boolean;selected:number[];exchange:boolean;tax:number;enabled:boolean;suit:boolean;render:(id:number)=>ReactNode;label:(id:number)=>string;choose:(id:number)=>void}
export function PresidentHand({hand,pile,equal,selected,exchange,tax,enabled,suit,render,label,choose}:Props){
  const [custom,order]=useState<number[]>([])
  const [editing,edit]=useState(false)
  const [fan,overlap]=useState(false)
  const [source,pick]=useState<number>()
  const drag=useRef<number|undefined>(undefined)
  const [drop,mark]=useState<number>()
  const moved=useRef(false)
  const {groups}=useMemo(()=>{
    const groups=Array.from({length:52},()=>[] as number[])
    for(const c of hand)groups[face(c)].push(c)
    return {groups}
  },[hand])
  const cards=useMemo(()=>{
    const sorted=[...hand].sort((a,b)=>suit?(face(a)%4-face(b)%4)||face(a)-face(b):face(a)-face(b))
    if(!custom.length)return sorted
    const held=new Set(hand),ordered=new Set(custom)
    return [...custom.filter(c=>held.has(c)),...sorted.filter(c=>!ordered.has(c))]
  },[hand,suit,custom])
  function move(from:number,to:number){
    const next=cards.slice()
    const index=next.indexOf(to)
    if(index<0||!next.includes(from))return
    next.splice(next.indexOf(from),1)
    next.splice(index,0,from)
    order(next);pick(undefined)
  }
  return <>
    <div className="hg-arrange">
      <button aria-pressed={fan} onClick={()=>overlap(!fan)}>{fan?<Grip size={15}/>:<Layers size={15}/>}{fan?t('Grid','පේළි'):t('Overlap','ළං කරන්න')}</button>
      {custom.length>0&&<button onClick={()=>{order([]);pick(undefined)}}>{t('Reset','යළි සකසන්න')}</button>}
      <button aria-pressed={editing} onClick={()=>{edit(!editing);pick(undefined)}}>{editing?<Check size={15}/>:<Move size={15}/>}{editing?t('Done','හරි'):t('Arrange','සකසන්න')}</button>
    </div>
    <div className="hg-hand" role="group" aria-label={t('Your hand','ඔබේ අත')} data-fan={fan} data-edit={editing}>
      {cards.map((c,i)=>{
        const chosen=selected.includes(c)
        const valid=chosen||editing||!enabled||(exchange?selected.length<tax:fits(hand,[...selected,c],pile,equal))
        const copies=groups[face(c)]
        return <m.button layout={editing||cards.length<=24?"position":false} transition={{duration:.16}} key={c} data-id={c} data-fit={valid} data-moving={source===c} data-drop={drop===c}
          disabled={!editing&&!enabled} aria-label={label(c)} aria-pressed={chosen}
          onPointerDown={e=>{if(editing){drag.current=c;moved.current=false;e.currentTarget.setPointerCapture(e.pointerId)}}}
          onPointerMove={e=>{
            if(!editing||drag.current!==c)return
            const el=e.currentTarget.parentElement!, rect=el.getBoundingClientRect()
            if(e.clientY<rect.top+24)el.scrollTop-=12
            if(e.clientY>rect.bottom-24)el.scrollTop+=12
            const target=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>('[data-id]')
            mark(target&&el.contains(target)&&Number(target.dataset.id)!==c?Number(target.dataset.id):undefined)
          }}
          onPointerCancel={()=>{drag.current=undefined;pick(undefined);mark(undefined)}}
          onPointerUp={e=>{
            if(drag.current!==c)return
            const target=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>('[data-id]')
            if(target&&e.currentTarget.parentElement?.contains(target)&&Number(target.dataset.id)!==c){
              moved.current=true;move(c,Number(target.dataset.id))
            }
            drag.current=undefined;mark(undefined)
          }}
          onClick={e=>{
            if(editing&&e.detail&&moved.current){moved.current=false;return}
            if(editing){if(source===undefined)pick(c);else move(source,c);return}
            vibrateFeedback('card');choose(c)
          }}>
          <span className="hg-dealt" style={{animationDelay:Math.min(i,18)*22+'ms'}}>{render(c)}</span>
          {copies.length>1&&<small className="hg-copy">{copies.indexOf(c)+1}/{copies.length}</small>}
        </m.button>
      })}
    </div>
  </>
}
