import {describe,it,expect} from 'vitest'
import {botCard,botTrump,collectPractice,dealPractice,legalCards,playPractice,practiceDeck,selectPracticeTrump,winningPlay,type Practice} from '../src/practice-engine'
const settings={target_tokens:5,tie_bonus:'accumulate'} as const
describe('local Omi practice',()=>{
  it('deals two batches without overlap; only active trump chooser may select',()=>{
    const s=dealPractice(settings,undefined,()=>0.5)
    expect(s.hands.map(h=>h.length)).toEqual([4,4,4,4])
    expect(new Set([...s.hands.flat(),...s.reserve.flat()]).size).toBe(32)
    expect(new Set([...s.hands.flat(),...s.reserve.flat()])).toEqual(new Set(practiceDeck))
    expect(selectPracticeTrump(s,1,'S')).toBe(s)
    const dealt=selectPracticeTrump(s,s.turn,'S')
    expect(dealt.hands.map(h=>h.length)).toEqual([8,8,8,8])
    expect(dealt.reserve.flat()).toEqual([])
  })
  it('enforces follow suit and trump resolution, and rejects out-of-turn plays',()=>{
    const lead=[{seat:0,card_id:'AH'}]
    expect(legalCards(['7H','AS'],lead)).toEqual(['7H'])
    expect(winningPlay([...lead,{seat:1,card_id:'7S'},{seat:2,card_id:'KH'}],'S').seat).toBe(1)
    const s=selectPracticeTrump(dealPractice(settings),0,'S')
    expect(playPractice(s,1,s.hands[1][0])).toBe(s)
    expect(playPractice(s,0,'2H')).toBe(s)
  })
  it('awards base tokens, tie carries and kapothi correctly',()=>{
    const base={...dealPractice(settings),phase:'collecting',trickNumber:8,trumpTeam:0,tricks:[5,3],carry:1} as Practice
    expect(collectPractice(base).scores).toEqual([2,0])
    expect(collectPractice({...base,tricks:[3,5]}).scores).toEqual([0,3])
    expect(collectPractice({...base,tricks:[0,8]}).scores).toEqual([0,4])
    expect(collectPractice({...base,tricks:[4,4]}).carry).toBe(2)
    expect(collectPractice({...base,tricks:[4,4],settings:{...settings,tie_bonus:'single'}}).carry).toBe(1)
  })
  it('plays 100 seeded complete matches across both targets and tie rules',()=>{
    for(const target_tokens of [5,10] as const) for(const tie_bonus of ['accumulate','single'] as const) for(let run=1;run<=25;run++){
      let seed=12345+run
      const rng=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296}
      let s=dealPractice({target_tokens,tie_bonus},undefined,rng), rounds=0, played=new Set<string>()
      while(s.phase!=='complete'&&rounds++<5000){
        if(s.phase==='trump') {
          expect(s.hands[s.turn].length).toBe(4)
          s=selectPracticeTrump(s,s.turn,botTrump(s.hands[s.turn]))
        }else if(s.phase==='playing'){
          const card=botCard(s.hands[s.turn],s.current,s.trump!,s.turn)
          expect(legalCards(s.hands[s.turn],s.current)).toContain(card)
          expect(played.has(card)).toBe(false);played.add(card)
          const next=playPractice(s,s.turn,card);expect(next).not.toBe(s);s=next
        }else if(s.phase==='collecting'){
          expect(s.current).toHaveLength(4)
          s=collectPractice(s)
          if(s.phase==='hand-end'||s.phase==='complete'){
            expect(played.size).toBe(32)
            expect(s.tricks[0]+s.tricks[1]).toBe(8)
            expect(s.hands.every(hand=>hand.length===0)).toBe(true)
          }
        }else{
          const old=s;s=dealPractice(s.settings,old,rng);expect(s.dealer).toBe((old.dealer+1)%4);played=new Set()
        }
      }
      expect(s.phase).toBe('complete')
      expect(Math.max(...s.scores)).toBeGreaterThanOrEqual(target_tokens)
    }
  })
})
