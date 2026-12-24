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
// CC0 traditional English-pattern faces bundled locally; one asset per server card ID.
const artwork = import.meta.glob<string>('./assets/classic/*.svg', { query: '?url&no-inline', import: 'default', eager: true })
export function faceAsset(card: string) { return artwork[`./assets/classic/${card}.svg`] }
const backColors = ['#a52838', '#234b89', '#21634c', '#282c32']
const faceStyles = ['classic','ivory','contrast'] as const
const patterns = ['lattice','rosette','diamonds','classic-red','classic-blue'] as const
type Face = typeof faceStyles[number]
type Pattern = typeof patterns[number]
type DeckPrefs = { face: Face; color: string; pattern: Pattern }
const defaults: DeckPrefs = { face: 'classic', color: backColors[0], pattern: 'classic-red' }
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
  if (!card) return <span className={`card card-back ${className}`} aria-hidden="true"><BackArt /><img className="classic-back classic-back-red" src={faceAsset("back-red")} alt="" draggable={false}/><img className="classic-back classic-back-blue" src={faceAsset("back-blue")} alt="" draggable={false}/></span>
  return <span className={`card card-face ${className}`} role="img" aria-label={cardName(card)}>
    <img className="classic-card-art" src={faceAsset(card)} alt="" draggable={false} decoding="async" />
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
        <option value="classic-red">{label("Traditional red","සාම්ප්‍රදායික රතු")}</option><option value="classic-blue">{label("Traditional blue","සාම්ප්‍රදායික නිල්")}</option><option value="lattice">{label('Classic lattice','දැල් රටාව')}</option><option value="rosette">{label('Rosette','මල් රටාව')}</option><option value="diamonds">{label('Diamonds','දියමන්ති රටාව')}</option>
      </select>
    </label>
    <div className="deck-colors" role="group" aria-label={label('Card back color','කාඩ් පිටුපස වර්ණය')}>
      {backColors.map((color,i) => <button key={color} type="button" aria-label={[label('Red','රතු'),label('Blue','නිල්'),label('Green','කොළ'),label('Black','කළු')][i]} aria-pressed={value.color === color} style={{'--swatch':color} as CSSProperties} onClick={() => change({...value,color,pattern:["classic-red","classic-blue"].includes(value.pattern) ? "lattice" : value.pattern})}/>)}
      <label className="deck-custom-color">{label('Custom','වෙනත්')}<input type="color" value={value.color} onChange={event => change({...value,color:event.target.value,pattern:["classic-red","classic-blue"].includes(value.pattern) ? "lattice" : value.pattern})}/></label>
    </div>
    <button type="button" className="text-button" onClick={() => change({...defaults})}>{label('Reset deck','පෙරනිමි කාඩ්')}</button>
  </fieldset>
}
