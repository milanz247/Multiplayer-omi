import {useMemo,useState,useRef,type ReactNode} from 'react'
import {m} from 'motion/react'
import {Grip, Layers, Move, Check} from 'lucide-react'
import {say as t} from './garden'
import {vibrateFeedback} from './gameplay-ux'

const face=(id:number)=>id%54
const rank=(id:number)=>Math.floor(face(id)/4)
const wild=(id:number)=>face(id)>=52

// Preview only. Match physical copies to slots without enumerating subsets.
export function fits(hand:number[],picked:number[],pile:number[],streak:number){
  const n=pile.length||picked.length
  if(picked.length>n)return false
  const real=picked.filter(c=>!wild(c))
  const high=pile.length?rank(pile[pile.length-1]):-1
  const run=pile.length>1&&rank(pile[0])!==rank(pile[1])
  if(!run){
    for(let r=high+1;r<13;r++){
      if(streak>=3&&r!==high+1)break
      if(real.every(c=>rank(c)===r)&&hand.filter(c=>wild(c)||rank(c)===r).length>=n)return true
    }
  }
  if(n<2||(!run&&pile.length)||new Set(real.map(face)).size!==real.length)return false
  const available=new Set(hand.map(face))
  const jokers=hand.filter(wild).length
  const suit=real.length?face(real[0])%4:0
  for(let size=n;size<=(pile.length?n:13);size++){
    for(let first=high+1;first+size<=13;first++){
      if(!real.every(c=>face(c)%4===suit&&rank(c)>=first&&rank(c)<first+size))continue
      let need=0
      for(let i=first;i<first+size;i++)if(!available.has(i*4+suit))need++
      if(need<=jokers&&size-real.length>=picked.length-real.length)return true
    }
  }
  return false
}

type Props={hand:number[];pile:number[];streak:number;selected:number[];exchange:boolean;tribute:boolean;enabled:boolean;suit:boolean;render:(id:number)=>ReactNode;label:(id:number)=>string;choose:(id:number)=>void}
export function HigannaHand({hand,pile,streak,selected,exchange,tribute,enabled,suit,render,label,choose}:Props){
  const [custom,order]=useState<number[]>([])
  const [editing,edit]=useState(false)
  const [fan,overlap]=useState(false)
  const [source,pick]=useState<number>()
  const drag=useRef<number|undefined>(undefined)
  const [drop,mark]=useState<number>()
  const moved=useRef(false)
  const {groups,highest}=useMemo(()=>{
    const groups=Array.from({length:54},()=>[] as number[])
    for(const c of hand)groups[face(c)].push(c)
    return {groups,highest:Math.max(...hand.map(rank))}
  },[hand])
  const cards=useMemo(()=>{
    const sorted=[...hand].sort((a,b)=>suit&&!wild(a)&&!wild(b)?(face(a)%4-face(b)%4)||face(a)-face(b):face(a)-face(b))
    if(!custom.length)return sorted
    const held=new Set(hand),ordered=new Set(custom)
    return [...custom.filter(c=>held.has(c)),...sorted.filter(c=>!ordered.has(c))]
  },[hand,suit,custom])
  // Every physical copy has the same legal face. Compute hints once per face.
  const validFaces=useMemo(()=>groups.map(copies=>{
    const c=copies[0]
    return !copies.length||!enabled||editing||(exchange?!tribute||rank(c)===highest:fits(hand,[...selected,c],pile,streak))
  }),[groups,enabled,editing,exchange,tribute,highest,hand,selected,pile,streak])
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
        const valid=chosen||validFaces[face(c)]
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
