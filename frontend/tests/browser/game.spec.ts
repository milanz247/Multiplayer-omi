import { expect, test, type Page } from 'playwright/test'
import type { Game, Packet } from '../../src/protocol'

const url = process.env.OMI_E2E_URL
const isolated = process.env.OMI_E2E_DISPOSABLE === '1'
test.use({ reducedMotion: 'reduce', serviceWorkers: 'block' })


function monitor(page: Page) {
  let game: Game | undefined
  const events = new Set<string>()
  const counts = {frames: 0, packets: 0}
  page.on('websocket', socket => {
    if (!new URL(socket.url()).pathname.endsWith('/api/v1/ws')) return
    socket.on('framereceived', frame => {
      if (typeof frame.payload !== 'string') return
      const wire = JSON.parse(frame.payload) as Packet | Packet[]
      counts.frames++
      counts.packets += Array.isArray(wire) ? wire.length : 1
      for (const packet of Array.isArray(wire) ? wire : [wire]) {
        if (packet.type === 'game.state.snapshot') game = packet.payload as Game
        events.add(packet.type)
      }
    })
  })
  return { game: () => game, events, counts }
}

test('four independent browsers play a complete match and rematch', async ({ browser }) => {
  test.setTimeout(300_000)
  test.skip(!url || !isolated, 'Set OMI_E2E_URL and OMI_E2E_DISPOSABLE=1 for an isolated integrated server.')
  const sizes = [{ width: 360, height: 800 }, { width: 390, height: 844 }, { width: 412, height: 915 },
    { width: 844, height: 390 }, { width: 915, height: 412 }]
  const contexts = await Promise.all(sizes.map(viewport => browser.newContext({ viewport })))
  try {
    const pages = await Promise.all(contexts.map(context => context.newPage()))
    const watches = pages.map(monitor)
    const tokens: string[] = []
    const ids: string[] = []
    for (const [i, page] of pages.entries()) {
      await page.goto('/')
      await page.getByLabel('Display name').fill(`Omi Browser ${i}`)
      const response = page.waitForResponse(r => r.url().split('?')[0].endsWith('/auth/guest') && r.ok())
      await page.getByRole('button', { name: 'Enter the card room' }).click()
      const auth = (await (await response).json()).data
      tokens[i] = auth.access_token
      ids[i] = auth.player.player_id
      await expect(page.getByText('Connected', { exact: true })).toBeVisible()
    }
    expect(new Set(ids).size).toBe(5)
    const host = pages[0]
    await host.getByRole('button',{name:'Play games'}).click()
  await host.getByRole('button',{name:'Omi',exact:true}).click()
  await host.getByRole('button', { name: 'Create room' }).click()
    await host.getByRole('button', { name: '5 tokens' }).click()
    await host.getByRole('dialog').getByRole('button', { name: 'Create room' }).click()
    const code = (await host.getByTestId('room-code').textContent())!
    for (const [offset, page] of pages.slice(1).entries()) {
      // Reload rotates the guest credentials. Keep the current access token
      // so the outsider check proves authorization, not expired authentication.
      const refreshed = page.waitForResponse(r => r.url().split('?')[0].endsWith('/auth/refresh') && r.ok())
      await page.goto('/?join=' + code)
      tokens[offset + 1] = (await (await refreshed).json()).data.access_token
      await expect(page.getByLabel('Six-digit room code')).toHaveValue(code)
      await page.getByRole('dialog').getByRole('button', { name: 'Join room' }).click()
      if (page === pages[4]) await expect(page.getByRole('alert')).toHaveText('All four seats are taken.')
      else await expect(page.getByTestId('room-code')).toHaveText(code)
    }
    const players = pages.slice(0, 4)
    await expect(host.getByText('4 of 4 seated · 5 tokens to win')).toBeVisible()
    await expect(players[1].getByRole('button', { name: 'Start match' })).toHaveCount(0)
    await host.getByRole('button', { name: 'Assign seats' }).click()
    await host.getByLabel('Seat 1 · Team A').selectOption(ids[0])
    await host.getByRole('button', { name: 'Save seats' }).click()
    for (const page of players) await page.getByRole('button', { name: 'I’m ready' }).click()
    await host.getByRole('button', { name: 'Start match' }).click()
    await expect.poll(() => watches.slice(0, 4).map(w => w.game()?.private.hand.length)).toEqual([4, 4, 4, 4])
    const initial = watches[0].game()!
    expect(initial.players.every(player => player.team === player.seat % 2)).toBe(true)
    expect(new Set(watches.slice(0, 4).flatMap(w => w.game()!.private.hand)).size).toBe(16)
    const outside = await contexts[4].request.get(`/api/v1/games/${initial.game_id}/state`, { headers: { Authorization: `Bearer ${tokens[4]}` } })
    expect(outside.status()).toBe(404)
    // Use real peer connections and isolated synthetic tracks in all four seats.
    for (const page of players) {
      await page.evaluate(() => {
        const ac = new AudioContext()
        const out = ac.createMediaStreamDestination()
        const oscillator = ac.createOscillator()
        oscillator.connect(out)
        oscillator.start()
        navigator.mediaDevices.getUserMedia = async () => out.stream
      })
      await page.locator('.voice-join').click()
    }
    await Promise.all(players.map(page => expect(page.locator('.voice-status')).toHaveText('Voice · 4/4', {timeout:20000})))
    await Promise.all(players.map(page => page.getByLabel('Leave voice chat',{exact:true}).click()))
    const restoreIndex = ids.indexOf(initial.players.find(p => p.seat === initial.public.turn_seat)!.player_id)
    const hand = watches[restoreIndex].game()!.private.hand
    await contexts[restoreIndex].setOffline(true)
    await expect(players[restoreIndex].getByText('Offline · reconnecting when online')).toBeVisible()
    await contexts[restoreIndex].setOffline(false)
    await expect.poll(() => watches[restoreIndex].game()!.state_version).toBeGreaterThan(initial.state_version)
    expect(watches[restoreIndex].game()!.private.hand).toEqual(hand)
    await expect(players[restoreIndex].getByRole('button', { name: 'Spades', exact: true })).toBeEnabled()
    await players[restoreIndex].getByRole('button', { name: 'Spades', exact: true }).click()
    await players[restoreIndex].getByRole('button', { name: /^Confirm/ }).click()
    await expect.poll(() => watches.slice(0, 4).map(w => w.game()?.private.hand.length)).toEqual([8, 8, 8, 8])
    for (const viewport of [...sizes, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
      await host.setViewportSize(viewport)
      expect(await host.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await expect(host.locator('.felt-table')).toBeVisible()
      // The socket receives the deal before the hand finishes moving. Check all eight hit targets once settled.
      await expect.poll(async () => host.locator(".hand-button").evaluateAll(buttons =>
        buttons.filter(button => {
          const rect = button.getBoundingClientRect()
          return rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth
        }).length), {timeout: 2500, message: "Hand at " + viewport.width}).toBe(8)
    }
    await host.setViewportSize(sizes[0])
    for (const page of players) {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await expect(page.locator('.felt-table')).toBeVisible()
    }
    for (let turn = 0; turn < 650; turn++) {
      const snapshot = watches[0].game()!
      if (snapshot.public.phase === 'MATCH_COMPLETED') break
      const index = ids.indexOf(snapshot.players.find(p => p.seat === snapshot.public.turn_seat)!.player_id)
      if (snapshot.public.phase === 'SELECTING_TRUMP') {
        await players[index].getByRole('button', { name: 'Spades', exact: true }).click()
        await players[index].getByRole('button', { name: /^Confirm/ }).click()
      } else {
        await players[index].locator('button.hand-button:enabled').first().click({ position: { x: 8, y: 18 } })
      }
      await expect.poll(() => watches[0].game()!.state_version).toBeGreaterThan(snapshot.state_version)
    }
    await expect.poll(() => watches[0].game()?.public.phase).toBe('MATCH_COMPLETED')
    expect(watches[0].events.has('game.trick.completed')).toBe(true)
    expect(watches[0].events.has('game.score.updated')).toBe(true)
    const timings = await players[0].evaluate(() => ['omi.ping','omi.play'].map(name => performance.getEntriesByName(name,'measure').at(-1)?.duration))
    expect(timings).toEqual([expect.any(Number),expect.any(Number)])
    console.log('Omi profile', JSON.stringify({counts:watches[0].counts,pingMs:timings[0],playMs:timings[1]}))
    for (const page of players) await page.getByRole('button', { name: 'Vote for rematch' }).click()
    await expect.poll(() => watches[0].game()?.game_id).not.toBe(initial.game_id)
    expect(watches[0].game()?.public.scores).toEqual([0, 0])
  } finally { await Promise.all(contexts.map(context => context.close())) }
})
