import { memo } from 'react'
import type { Suit } from './protocol'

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
const columns = (ys: number[]): Pip[] => ys.flatMap(y => [[24, y], [76, y]])
export const pips: Record<string, Pip[]> = {
  '7': [...columns([14, 50, 86]), [50, 32]],
  '8': [...columns([14, 50, 86]), [50, 32], [50, 68]],
  '9': [...columns([14, 38, 62, 86]), [50, 50]],
  '10': [...columns([14, 38, 62, 86]), [50, 26], [50, 74]],
}
const courts = import.meta.glob<string>('./assets/court-*.webp', { query: '?url&no-inline', import: 'default', eager: true })

export const Card = memo(function Card({ card, className = '' }: { card?: string; className?: string }) {
  if (!card) return <span className={`card card-back ${className}`} aria-hidden="true"><span className="back-stamp"><span>✥</span></span></span>
  const rank = card.slice(0, -1)
  const suit = card.at(-1) as Suit
  const { symbol } = suits[suit]
  const art = courts[`./assets/court-${rank.toLowerCase()}.webp`]
  return <span className={`card card-face ${'HD'.includes(suit) ? 'card-red' : ''} ${className}`} role="img" aria-label={cardName(card)}>
    <span className="card-corner" aria-hidden="true">{rank}<small>{symbol}</small></span>
    <span className="card-field" aria-hidden="true">
      {pips[rank] ? pips[rank].map(([x, y]) =>
        <span className={`pip ${y > 50 ? 'pip-inverted' : ''}`} style={{ left: `${x}%`, top: `${y}%` }} key={`${x}:${y}`}>{symbol}</span>)
        : art ? <img className="court-art" src={art} alt="" decoding="async" />
        : <span className="ace-emblem">{rank === 'A' ? symbol : rank}</span>}
    </span>
    <span className="card-corner card-opposite" aria-hidden="true">{rank}<small>{symbol}</small></span>
  </span>
})
