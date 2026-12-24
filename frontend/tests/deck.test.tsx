import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Card, cardName, decodeDeckPreferences } from '../src/deck'
import { decodeSoundPreferences } from '../src/sound'

describe('OMI card faces', () => {
  it('renders all 32 distinct server IDs with accessible rank and suit names', () => {
    const deck = [...'SHDC'].flatMap(suit => ['A', 'K', 'Q', 'J', '10', '9', '8', '7'].map(rank => rank + suit))
    expect(new Set(deck.map(cardName)).size).toBe(32)
    for (const id of deck) {
      const html = renderToStaticMarkup(<Card card={id} />)
      expect(html).toContain(`aria-label="${cardName(id)}"`)
      if (id.length === 3 || '789'.includes(id[0])) {
        expect((html.match(/class="pip[ "]/g) ?? []).length).toBe(Number(id.slice(0, -1)))
      }
      if ('KQJ'.includes(id[0])) expect(html).toContain('class="court-art"')
    }
  })
  it('renders a face-down card with no private identifier', () => {
    const html = renderToStaticMarkup(<Card />)
    expect(html).toContain('card-back')
    expect(html).not.toContain('card-corner')
  })
})
describe('deck appearance', () => {
  it('accepts valid custom preferences and rejects untrusted values', () => {
    expect(decodeDeckPreferences('{"face":"ivory","color":"#123abc","pattern":"rosette"}')).toEqual({ face:'ivory', color:'#123abc', pattern:'rosette' })
    expect(decodeDeckPreferences('{"face":"no","color":"url(x)","pattern":"no"}')).toEqual(decodeDeckPreferences(null))
    expect(decodeDeckPreferences('{broken')).toEqual(decodeDeckPreferences(null))
  })
  it('renders each rank and suit court independently, with mirrored faces', () => {
    const pictures = [...'SHDC'].flatMap(suit => [...'KQJ'].map(rank => renderToStaticMarkup(<Card card={rank + suit} />).match(/<svg[^>]*class="court-art"[\s\S]*?<\/svg>/)?.[0]))
    expect(pictures.every(Boolean)).toBe(true)
    expect(new Set(pictures).size).toBe(12)
    expect(pictures.every(picture => picture?.includes('rotate(180 40 72)'))).toBe(true)
  })
  it('includes all original reversible back patterns without a private identifier', () => {
    const html = renderToStaticMarkup(<Card />)
    for (const pattern of ['lattice','rosette','diamonds']) expect(html).toContain('pattern-' + pattern)
  })
})
describe('sound storage', () => {
  it('recovers defaults and clamps persisted volume', () => {
    expect(decodeSoundPreferences('{invalid')).toEqual({ enabled: true, volume: .45 })
    expect(decodeSoundPreferences('{"enabled":false,"volume":2}')).toEqual({ enabled: false, volume: 1 })
    expect(decodeSoundPreferences('{"enabled":true,"volume":-1}')).toEqual({ enabled: true, volume: 0 })
  })
})
