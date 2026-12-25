import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Card, cardName, decodeDeckPreferences, faceAsset } from '../src/deck'
import { decodeSoundPreferences } from '../src/sound'

describe('OMI card faces', () => {
  it('renders all 52 distinct server IDs with accessible rank and suit names', () => {
    const deck = [...'SHDC'].flatMap(suit => ['A', 'K', 'Q', 'J', '10', '9', '8', '7', '6', '5', '4', '3', '2'].map(rank => rank + suit))
    expect(new Set(deck.map(cardName)).size).toBe(52)
    for (const id of deck) {
      const html = renderToStaticMarkup(<Card card={id} />)
      expect(html).toContain(`aria-label="${cardName(id)}"`)
      expect(html).toContain('class="classic-card-art"')
      expect(faceAsset(id)).toBeTruthy()
      expect(html).toContain(faceAsset(id))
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
  it('bundles distinct SVG files for all 32 cards and traditional backs', () => {
    const ids = [...'SHDC'].flatMap(suit => ['A','K','Q','J','10','9','8','7'].map(rank => rank+suit))
    expect(new Set(ids.map(faceAsset)).size).toBe(32)
    expect(faceAsset('back-red')).toBeTruthy()
    expect(faceAsset('back-blue')).toBeTruthy()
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

describe('Higanna jokers', () => {
  it('renders two distinct accessible jokers outside the OMI artwork', async () => {
    const {HigannaJoker} = await import('../src/HigannaJoker')
    const black = renderToStaticMarkup(<HigannaJoker id={52}/>)
    const red = renderToStaticMarkup(<HigannaJoker id={53}/>)
    expect(black).toContain('Black Joker')
    expect(red).toContain('Red Joker')
    expect(black).not.toEqual(red)
  })
})

describe('Higanna selection previews',()=>{
  it('recognises higher runs, wild gaps, duplicate packs and the single lock',async()=>{
    const {fits}=await import('../src/HigannaHand')
    expect(fits([28,32],[28],[16,20],0)).toBe(true)
    expect(fits([28,33],[28],[16,20],0)).toBe(false)
    expect(fits([28,36,106],[28,36],[1,5,9],0)).toBe(true)
    expect(fits([28,82],[28,82],[16,20],0)).toBe(false)
    expect(fits([28,82],[28,82],[16,17],0)).toBe(true)
    expect(fits([28,52],[28],[20],3)).toBe(false)
    expect(fits([28,52],[52],[20],3)).toBe(true)
  })
})
