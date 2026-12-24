import { memo, useState, type CSSProperties } from 'react'
import type { Suit } from './protocol'
import { sinhala } from './lang'

export const suits: Record<Suit, { symbol: string; name: string }> = {
  S: { symbol: '♠', name: 'Spades' }, H: { symbol: '♥', name: 'Hearts' },
  D: { symbol: '♦', name: 'Diamonds' }, C: { symbol: '♣', name: 'Clubs' },
}
const names: Record<string, string> = { A: 'Ace', K: 'King', Q: 'Queen', J: 'Jack' }
export function cardName(card: string) {
  const rank = card.slice(0, -1)
  return `${names[rank] ?? rank} of ${suits[card.at(-1) as Suit].name}`
}
type Pip = readonly [x: number, y: number]
const columns = (ys: number[]): Pip[] => ys.flatMap(y => [[23, y], [77, y]])
export const pips: Record<string, Pip[]> = {
  '7': [...columns([12, 50, 88]), [50, 31]],
  '8': [...columns([12, 50, 88]), [50, 31], [50, 69]],
  '9': [...columns([12, 37, 63, 88]), [50, 50]],
  '10': [...columns([12, 37, 63, 88]), [50, 24], [50, 76]],
}

// Original vector suit shapes keep the whole deck consistent across platforms.
const suitPaths: Record<Suit, string> = {
  S: 'M12 1C10 5 2 9 2 15Q2 21 9 19L11 17Q11 21 7 23H17Q13 21 13 17L15 19Q22 21 22 15C22 9 14 5 12 1Z',
  H: 'M12 23C9 19 1 13 1 7C1 -1 10 -1 12 5C14 -1 23 -1 23 7C23 13 15 19 12 23Z',
  D: 'M12 0L23 12L12 24L1 12Z',
  C: 'M12 1A6 6 0 0 1 17 10A6 6 0 1 1 14 19L17 23H7L10 19A6 6 0 1 1 7 10A6 6 0 0 1 12 1Z',
}
function SuitMark({ suit }: { suit: Suit }) {
  return <svg viewBox="0 0 24 24" width="100%" height="100%" aria-hidden="true" focusable="false"><path fill="currentColor" d={suitPaths[suit]} /></svg>
}

// Double-ended original court figures: tailored robes, engraved details, rank-specific
// headwear and objects, and a different robe palette and emblem for each suit.
function Court({ rank, suit }: { rank: string; suit: Suit }) {
  const colors: Record<Suit, [string, string]> = { S: ['#203b77','#b83830'], H: ['#b32335','#244e85'], D: ['#a72b32','#206d54'], C: ['#235e45','#283a77'] }
  const [robe, trim] = colors[suit]
  const gold = '#e9b633'
  const king = rank === 'K', queen = rank === 'Q'
  return <svg viewBox="0 0 80 144" className="court-art" aria-hidden="true" focusable="false">
    <rect x="1.5" y="1.5" width="77" height="141" rx="1" fill="#fffdf2" stroke="#25211c" strokeWidth="1.3"/>
    {[0, 180].map(rotation => <g key={rotation} transform={`rotate(${rotation} 40 72)`} stroke="#292321" strokeWidth="1.05" strokeLinejoin="round" strokeLinecap="round">
      <path fill={robe} d="M3 71V57Q7 43 24 40L33 37H49L60 42Q73 45 77 57V72Z"/>
      <path fill={trim} d="M5 52L24 43L39 67L55 43L75 52L66 72H15Z"/>
      <path fill={gold} d="M8 52L16 48L30 72H21ZM72 52L64 48L50 72H59Z"/>
      <path fill={gold} d="M23 42L32 37L40 49L48 37L57 42L42 62H38Z"/>
      <path fill="#fcf3d4" d="M32 39L40 50L48 39L46 32H34Z"/>
      <path fill={queen ? gold : '#60412c'} d="M24 15Q37 5 53 15L57 36L50 45L45 37H32L25 44L22 36Z"/>
      <path fill="#f5cf9d" d="M28 19Q40 12 52 19L50 29L53 33L48 35Q47 42 40 42Q32 42 29 35L27 32Z"/>
      <path fill="none" d="M31 24Q34 21 37 24M43 24Q46 21 49 24M34 27H35M45 27H46M40 26L39 32H42M36 36Q40 38 44 36"/>
      {king && <path fill="#51372b" d="M30 32L35 35L40 33L45 35L50 32L48 39L40 46L32 39Z"/>}
      {king ? <path fill={gold} d="M23 20L20 5L29 12L33 3L40 12L47 3L51 12L60 5L57 20Z"/>
        : queen ? <><path fill={gold} d="M24 18L22 8L31 13L40 3L49 13L58 8L56 18Z"/><path fill="#fff9e7" d="M23 19L19 39L25 45L28 22ZM57 19L61 39L55 45L52 22Z"/></>
        : <path fill={trim} d="M22 19Q21 9 30 8Q39 2 52 9L62 6L56 19Z"/>}
      <path fill={gold} d="M25 16H55V20H25Z"/>
      {[31,40,49].map(x => <circle key={x} cx={x} cy="18" r="1.7" fill={trim}/>)}
      {[0,1,2].map(n => <g key={n} fill="none" stroke={gold} strokeWidth="1.6">
        <path d={`M${7+n*5} 58l8 13M${73-n*5} 58l-8 13`}/>
      </g>)}
      <path fill="#f5cf9d" d="M51 64L55 54L63 56L62 63L56 68Z"/>
      {king ? <g><path fill="#e4e7df" d="M59 58L64 21L68 6L71 23L65 59Z"/><path stroke={gold} strokeWidth="3" d="M56 53L69 56"/></g>
        : queen ? <g><path fill="none" stroke="#32664a" strokeWidth="2" d="M59 58L65 26M63 44L72 38"/><path fill="#3c8458" d="M63 45Q73 35 75 41Q73 47 63 45Z"/><path fill="#c02c3a" d="M65 30Q55 25 60 19Q63 16 66 21Q70 15 74 20Q78 26 65 30Z"/><circle cx="66" cy="24" r="2" fill={gold}/></g>
        : <g><path fill={gold} d="M59 59L64 24L67 24L63 60Z"/><path fill="#d9dfda" d="M65 29L58 17L67 4L74 17Z"/></g>}
      <g transform="translate(7 8) scale(.44)" stroke="none" fill={suit === 'H' || suit === 'D' ? '#b82032' : '#161a1f'}><path d={suitPaths[suit]}/></g>
      <path fill={gold} d="M40 60L45 66L40 71L35 66Z"/><circle cx="40" cy="66" r="2" fill={trim}/>
    </g>)}
    <path d="M2 72H78" stroke="#292321" strokeWidth=".9"/>
  </svg>
}

const backColors = ['#a52838', '#234b89', '#21634c', '#282c32']
const faceStyles = ['classic','ivory','contrast'] as const
const patterns = ['lattice','rosette','diamonds'] as const
type Face = typeof faceStyles[number]
type Pattern = typeof patterns[number]
type DeckPrefs = { face: Face; color: string; pattern: Pattern }
const defaults: DeckPrefs = { face: 'classic', color: backColors[0], pattern: 'lattice' }
export function decodeDeckPreferences(raw: string | null): DeckPrefs {
  try {
    const data = JSON.parse(raw ?? 'null')
    return {
      face: faceStyles.includes(data?.face) ? data.face : defaults.face,
      color: typeof data?.color === 'string' && /^#[0-9a-f]{6}$/i.test(data.color) ? data.color : defaults.color,
      pattern: patterns.includes(data?.pattern) ? data.pattern : defaults.pattern,
    }
  } catch { return { ...defaults } }
}
function readDeck() {
  try { return decodeDeckPreferences(localStorage.getItem('omi.deck')) } catch { return { ...defaults } }
}
let preferences = readDeck()
function applyDeck(value: DeckPrefs) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.dataset.deckFace = value.face
  root.dataset.deckPattern = value.pattern
  root.style.setProperty('--deck-back-color', value.color)
}
applyDeck(preferences)

function BackArt() {
  return <svg className="deck-back-art" viewBox="0 0 80 116" preserveAspectRatio="none" aria-hidden="true" focusable="false">
    <rect x="0" y="0" width="80" height="116" rx="5" fill="#fffdf6"/>
    <rect x="4" y="4" width="72" height="108" rx="3" fill="currentColor"/>
    <g fill="none" stroke="#fff8e9" strokeWidth=".65">
      <rect x="7" y="7" width="66" height="102" rx="2"/><rect x="9" y="9" width="62" height="98" rx="1"/>
      <g className="back-pattern pattern-lattice">
        {Array.from({length: 7}, (_, y) => Array.from({length: 4}, (_, x) => <g key={`${x}:${y}`} transform={`translate(${16+x*16} ${16+y*14})`}>
          <path d="M0 -7Q7 -7 7 0Q7 7 0 7Q-7 7 -7 0Q-7 -7 0 -7ZM0 -5L5 0L0 5L-5 0Z"/><circle r="1.2"/>
        </g>))}
      </g>
      <g className="back-pattern pattern-rosette">
        {[0,180].map(rotation => <g key={rotation} transform={`rotate(${rotation} 40 58)`}>
          {[0,1,2,3,4,5,6,7].map(n => <ellipse key={n} cx="40" cy="23" rx="9" ry="14" transform={`rotate(${n*45} 40 36)`}/>)}
          <circle cx="40" cy="36" r="18"/><circle cx="40" cy="36" r="9"/><path d="M10 12Q40 20 70 12M10 55Q40 45 70 55"/>
        </g>)}
      </g>
      <g className="back-pattern pattern-diamonds">
        {Array.from({length: 7}, (_, y) => Array.from({length: 4}, (_, x) => <path key={`${x}:${y}`} d={`M${16+x*16} ${9+y*14}l7 7 -7 7 -7 -7Z`}/>))}
        <path d="M40 23L65 58L40 93L15 58Z"/>
      </g>
      <circle cx="40" cy="58" r="10" fill="currentColor"/><circle cx="40" cy="58" r="8"/>
      {[0,45,90,135].map(n => <ellipse key={n} cx="40" cy="58" rx="2.4" ry="7" transform={`rotate(${n} 40 58)`}/>)}
    </g>
  </svg>
}

export const Card = memo(function Card({ card, className = '' }: { card?: string; className?: string }) {
  if (!card) return <span className={`card card-back ${className}`} aria-hidden="true"><BackArt /></span>
  const rank = card.slice(0, -1)
  const suit = card.at(-1) as Suit
  return <span className={`card card-face ${'HD'.includes(suit) ? 'card-red' : ''} ${className}`} role="img" aria-label={cardName(card)}>
    <span className="card-corner" aria-hidden="true">{rank}<small><SuitMark suit={suit}/></small></span>
    <span className={`card-field ${'KQJ'.includes(rank) ? 'court-field' : ''}`} aria-hidden="true">
      {pips[rank] ? pips[rank].map(([x, y]) =>
        <span className={`pip ${y > 50 ? 'pip-inverted' : ''}`} style={{ left: `${x}%`, top: `${y}%` }} key={`${x}:${y}`}><SuitMark suit={suit}/></span>)
        : 'KQJ'.includes(rank) ? <Court rank={rank} suit={suit}/>
        : <span className="ace-emblem"><SuitMark suit={suit}/></span>}
    </span>
    <span className="card-corner card-opposite" aria-hidden="true">{rank}<small><SuitMark suit={suit}/></small></span>
  </span>
})

const label = (en: string, si: string) => sinhala ? si : en
export function DeckSettings() {
  const [value, set] = useState(preferences)
  function change(next: DeckPrefs) {
    preferences = next
    set(next)
    applyDeck(next)
    try { localStorage.setItem('omi.deck', JSON.stringify(next)) } catch { /* session only */ }
  }
  return <fieldset className="deck-settings">
    <legend>{label('Playing cards','කාඩ් කුට්ටම')}</legend>
    <div className="deck-preview"><Card card="AS"/><Card card="7H"/><Card card="KC"/><Card/></div>
    <label className="field">{label('Card face','කාඩ් මුහුණ')}
      <select value={value.face} onChange={event => change({...value, face: event.target.value as Face})}>
        <option value="classic">{label('Classic white','සුදු')}</option><option value="ivory">{label('Warm ivory','ඇත්දළ')}</option><option value="contrast">{label('High contrast','වැඩි පැහැදිලිකම')}</option>
      </select>
    </label>
    <label className="field">{label('Back pattern','පිටුපස රටාව')}
      <select value={value.pattern} onChange={event => change({...value, pattern: event.target.value as Pattern})}>
        <option value="lattice">{label('Classic lattice','දැල් රටාව')}</option><option value="rosette">{label('Rosette','මල් රටාව')}</option><option value="diamonds">{label('Diamonds','දියමන්ති රටාව')}</option>
      </select>
    </label>
    <div className="deck-colors" role="group" aria-label={label('Card back color','කාඩ් පිටුපස වර්ණය')}>
      {backColors.map((color,i) => <button key={color} type="button" aria-label={[label('Red','රතු'),label('Blue','නිල්'),label('Green','කොළ'),label('Black','කළු')][i]} aria-pressed={value.color === color} style={{'--swatch':color} as CSSProperties} onClick={() => change({...value,color})}/>)}
      <label className="deck-custom-color">{label('Custom','වෙනත්')}<input type="color" value={value.color} onChange={event => change({...value,color:event.target.value})}/></label>
    </div>
    <button type="button" className="text-button" onClick={() => change({...defaults})}>{label('Reset deck','පෙරනිමි කාඩ්')}</button>
  </fieldset>
}
