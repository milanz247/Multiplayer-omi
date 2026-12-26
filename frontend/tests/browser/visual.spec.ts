import { expect, test, type Page, type WebSocketRoute } from 'playwright/test'
import type { Game, Room } from '../../src/protocol'

const url = process.env.OMI_VISUAL_URL
test.use({ baseURL: url })
test.skip(!url, 'Set OMI_VISUAL_URL to a running development or integrated frontend.')

const uid = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const settings = { target_tokens: 10 as const, tie_bonus: 'accumulate' as const }
const roomId = uid(12)
const gameId = uid(13)
const players = ['Nimali', 'Kavi', 'Amal', 'Devi'].map((display_name, seat) => ({
  player_id: uid(seat + 20), display_name, seat, team: (seat % 2) as 0 | 1, connected: true,
  ready: seat !== 3, rematch_accepted: seat === 2,
}))
const hand = ['KS', 'QD', 'JC', '10H', '9S', '8D', '7H', 'AS']
type Scene = 'guest' | 'home' | 'lobby' | 'first-deal' | 'trump' | 'hand' | 'played' | 'paused' | 'result'
type Wire = { type: string; request_id: string; payload: { card_id?: string } }
type FixtureAction = (msg: Wire, ws: WebSocketRoute, state: Game, room: Room) => void | boolean
async function visualFixture(page: Page, scene: Scene, local: number, action?: FixtureAction) {
  const me = players[local]
  const now = Date.now()
  const isMatch = !['guest', 'home', 'lobby'].includes(scene)
  const phase: Game['public']['phase'] = scene === 'paused' ? 'PAUSED' : scene === 'result' ? 'MATCH_COMPLETED' :
    scene === 'first-deal' || scene === 'trump' ? 'SELECTING_TRUMP' : 'PLAYING'
  const count = phase === 'SELECTING_TRUMP' ? 4 : phase === 'MATCH_COMPLETED' ? 0 : 8
  const state: Game = {
    game_id: gameId, room_id: roomId, state_version: 1, rules_version: 'omi-1', started_at: new Date(now).toISOString(),
    turn_duration_ms: 45000,
    turn_deadline: phase !== 'PAUSED' && phase !== 'MATCH_COMPLETED' ? new Date(now + 40000).toISOString() : undefined,
    recovery_deadline: phase === 'PAUSED' ? new Date(now + 60000).toISOString() : undefined,
    completed_at: phase === 'MATCH_COMPLETED' ? new Date(now).toISOString() : undefined,
    players: players.map(p => ({ ...p, connected: scene !== 'paused' || p.seat !== (local + 1) % 4 })),
    public: {
      phase, dealer_seat: (local + 2) % 4, turn_seat: scene === 'first-deal' || scene === 'paused' ? (local + 1) % 4 : local,
      hand_number: 2, trick_number: count === 4 ? 1 : 3, trump_suit: count === 4 ? undefined : 'H',
      card_counts: [count, count, count, count], settings, tricks_won: [2, 1],
      current_trick: scene === 'played' ? [{ seat: (local + 2) % 4, card_id: 'AC' }, { seat: (local + 3) % 4, card_id: '10C' }] : [],
      scores: scene === 'result' ? [10, 7] : [4, 3],
      tie_bonus: 1, winning_team: scene === 'result' ? 0 : undefined,
    },
    private: { hand: hand.slice(0, count), legal_cards: count === 8 && phase === 'PLAYING' ? hand : [], can_select_trump: scene === 'trump' },
  }
  const room: Room = {
    room_id: roomId, room_code: '042791', host_player_id: me.player_id, room_version: 1, settings,
    status: isMatch ? scene === 'result' ? 'COMPLETED' : 'IN_PROGRESS' : 'WAITING',
    phase: isMatch ? phase : 'WAITING_FOR_PLAYERS', members: state.players, game_id: isMatch ? gameId : undefined,
  }
  if (scene !== 'guest') await page.addInitScript(() => {
    localStorage.setItem('omi.refresh.v1', JSON.stringify({ token: 'visual-fixture', expires: Date.now() + 3_600_000 }))
  })
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname
    switch (path) {
      case '/api/v1/club': {
        const action = route.request().postDataJSON().Action
        return route.fulfill({json:{data:action==='progress'?{games:23,wins:15,xp:530,today:1,best:4,streak:2}:
          players.map((p,i)=>({Name:p.display_name,ID:p.player_id,Games:20,Wins:15-i,Me:i===local,Friend:true}))}})
      }
      case '/api/v1/social':
        return route.fulfill({json:{data:route.request().postDataJSON().Action==='invites'?{count:0}:{people:[
          {ID:uid(21),Name:'Kavi',Incoming:true,Sent:true,Blocked:false,Muted:false,Online:true,Chat:true,Recent:true}
        ],notes:[]}}})
      case '/api/v1/auth/refresh':
        return route.fulfill({ json: { data: {
          player: me, access_token: 'visual-access', refresh_token: 'visual-refresh',
          access_expires_at: new Date(now + 900000).toISOString(), refresh_expires_at: new Date(now + 3600000).toISOString(),
        } } })
      case '/api/v1/ws/ticket':
        return route.fulfill({ json: { data: { ticket: 'visual-ticket', expires_at: new Date(now + 30000).toISOString() } } })
      case '/api/v1/rooms/current':
        if (scene === 'guest' || scene === 'home') break
        return route.fulfill({ json: { data: room } })
      case `/api/v1/games/${gameId}/state`:
        return route.fulfill({ json: { data: state } })
    }
    return route.fulfill({ status: 404, json: { error: { code: 'not_found' } } })
  })
  let serial = 100
  if (scene !== 'guest') await page.routeWebSocket('**/api/v1/ws?ticket=*', ws => {
    const emit = (type: string, payload: unknown, fields = {}) => ws.send(JSON.stringify({
      protocol_version: 1, type, event_id: uid(serial++), server_time: new Date().toISOString(), payload, ...fields,
    }))
    emit('connection.established', { player_id: me.player_id,
      access_expires_at: new Date(Date.now() + 900000).toISOString(), heartbeat_interval_ms: 15000 })
    if (scene !== 'home') {
      emit('room.updated', room, { room_id: roomId, room_version: room.room_version })
      if (isMatch) emit('game.state.snapshot', state, { room_id: roomId, game_id: gameId, state_version: state.state_version })
    }
    emit('connection.ready', {}, scene === 'home' ? {} : { room_id: roomId, room_version: room.room_version })
    ws.onMessage(raw => {
      const msg = JSON.parse(String(raw)) as Wire
      if (action?.(msg, ws, state, room)) return
      if (msg.type === 'ping') emit('pong', {}, { request_id: msg.request_id })
    })
  })
  await page.goto(scene === 'guest' || scene === 'home' ? '/' : '/table')
  if (isMatch && scene !== 'result') await expect(page.locator('.game-page')).toHaveAttribute('data-phase', phase)
  else if (scene === 'result') await expect(page.getByRole('heading', { name: local % 2 ? 'Defeat' : 'Victory' })).toBeVisible()
  else if (scene === 'lobby') await expect(page.getByTestId('room-code')).toHaveText('042791')
  else if (scene === 'guest') await expect(page.getByLabel('Display name')).toBeVisible()
  else await expect(page.getByRole('button', { name: 'Play games' })).toBeEnabled()
  return state
}

const sizes = [
  [360, 800], [390, 844], [412, 915], [800, 360], [844, 390], [915, 412], [1280, 720], [1920, 1080],
]
test.describe('deterministic frontend visual fixtures', () => {
  test.use({ reducedMotion: 'reduce', serviceWorkers: 'block' })
  for (const [index, [width, height]] of sizes.entries()) {
    test(`@visual table ${width} × ${height}, seat ${index % 4}`, async ({ page }, info) => {
      await page.setViewportSize({ width, height })
      const local = index % 4
      await visualFixture(page, index === 3 || index === 4 ? 'played' : 'hand', local)
      const bottom = page.locator('.seat-bottom')
      await expect(bottom).toHaveAttribute('data-seat', String(local))
      for (const [offset, place] of ['bottom', 'right', 'top', 'left'].entries()) {
        await expect(page.locator(`.seat-${place}`)).toHaveAttribute('data-seat', String((local + offset) % 4))
      }
      await expect(page.locator('.hand-button:enabled')).toHaveCount(8)
      await expect(page.locator('.countdown-ring')).toHaveCount(1)
      await expect(page.locator('.seat-bottom .countdown-ring')).toBeVisible()
      await expect(page.locator('.backs .card-back')).toHaveCount(24)
      await expect.poll(() => page.locator('.hand .classic-card-art').evaluateAll(imgs => imgs.length === 8 && imgs.every(img => (img as HTMLImageElement).naturalWidth > 0))).toBe(true)
      const bounds = await page.locator('.hand-button').evaluateAll(buttons => buttons.map(button => {
        const { left, right, top, bottom } = button.getBoundingClientRect()
        return { left, right, top, bottom }
      }))
      expect(bounds.every(b => b.left >= 0 && b.right <= width && b.top >= 0 && b.bottom <= height)).toBe(true)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      if (width > height) expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1)).toBe(true)
      await page.screenshot({ path: info.outputPath('table.png') })
    })
  }
  for (const scene of ['guest', 'home', 'lobby', 'first-deal', 'trump', 'played', 'paused', 'result'] as const) {
    test(`@visual ${scene}`, async ({ page }, info) => {
      await page.setViewportSize({ width: 390, height: 844 })
      await visualFixture(page, scene, 0)
      if (scene === 'trump') await expect(page.getByRole('button', { name: 'Spades', exact: true })).toBeEnabled()
      if (scene === 'played') await expect(page.locator('.trick .card-face')).toHaveCount(2)
      if (scene === 'paused') await expect(page.locator('.hand-button:enabled')).toHaveCount(0)
      if (scene === 'home') {
        await page.getByRole('button', { name: 'Mute sound' }).click()
        await page.reload()
        await expect(page.getByRole('button', { name: 'Enable sound' })).toBeVisible()
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await page.screenshot({ path: info.outputPath(`${scene}.png`) })
    })
  }
})

test('duo room creation and mobile lobby', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await visualFixture(page, 'home', 0)
  const duoRoom: Room = {
    room_id: roomId, room_code: '042791', host_player_id: players[0].player_id,
    room_version: 1, settings, status: 'WAITING', phase: 'WAITING_FOR_PLAYERS',
    mode: 'duo', members: [players[0], ...players.slice(2).map(p => ({ ...p, bot: true, ready: true }))],
  }
  let sent: unknown
  await page.route('**/api/v1/rooms', route => {
    sent = route.request().postDataJSON()
    return route.fulfill({ json: { data: { action: { room_id: roomId, room_version: 1, duplicate: false }, room: duoRoom } } })
  })
  await page.route('**/api/v1/rooms/current', route => sent ? route.fulfill({ json: { data: duoRoom } }) : route.fallback())
  await page.getByRole('button',{name:'Play games'}).click()
  await page.getByRole('button',{name:'Omi',exact:true}).click()
  await page.getByRole('button', { name: 'Create room', exact: true }).click()
  const choice = page.getByRole('button', { name: /2 \+ 2 Bots/ })
  await choice.click()
  await expect(choice).toHaveAttribute('aria-pressed', 'true')
  await page.screenshot({ path: info.outputPath('duo-mode.png') })
  await page.getByRole('button', { name: 'Create room', exact: true }).last().click()
  await expect(page.getByTestId('room-code')).toHaveText('042791')
  expect(sent).toMatchObject({ mode: 'duo' })
  await expect(page.locator('.lobby-bot')).toHaveCount(2)
  await expect(page.getByRole('button', { name: 'Start match' })).toBeDisabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: info.outputPath('duo-lobby.png') })
})

test('mobile handover restores committed card and retries the same request ID', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const requests: Wire[] = []
  let serial = 900
  await visualFixture(page, 'hand', 0, (msg, ws, game, room) => {
    if (msg.type !== 'game.card.play') return
    requests.push(msg)
    if (requests.length === 1) {
      // Commit the first request but lose its acknowledgement and broadcast.
      game.state_version++
      room.room_version++
      const card = msg.payload.card_id!
      game.private = { ...game.private, hand: game.private.hand.filter(c => c !== card), legal_cards: [] }
      game.public = { ...game.public, turn_seat: 1, card_counts: [7,8,8,8], current_trick: [{ seat: 0, card_id: card }] }
      return
    }
    ws.send(JSON.stringify({
      protocol_version: 1, type: 'action.ack', event_id: uid(serial++), request_id: msg.request_id,
      server_time: new Date().toISOString(), payload: { room_id: roomId, game_id: gameId,
        room_version: room.room_version, state_version: game.state_version, duplicate: true },
    }))
  })
  await page.getByRole('button', { name: 'Jack of Clubs', exact: true }).click()
  await expect.poll(() => requests.length).toBe(1)
  await expect(page.locator(".trick .sending-card")).toHaveCount(1)
  await context.setOffline(true)
  await page.evaluate(() => dispatchEvent(new Event('offline')))
  await expect(page.locator('.hand-button:enabled')).toHaveCount(0)
  await context.setOffline(false)
  await page.evaluate(() => dispatchEvent(new Event('online')))
  await expect.poll(() => requests.length).toBe(2)
  expect(requests[1]).toEqual(requests[0])
  await expect(page.locator('.hand-slot[data-card-id="JC"]')).toHaveCount(0)
  await expect(page.locator(".trick .sending-card")).toHaveCount(0)
  await expect(page.locator('.trick .card-face')).toHaveCount(1)
  await expect(page.locator('.game-latency')).toBeVisible()
  await expect(page.locator('.hand-error')).not.toContainText('unknown')
})

test('silent socket is replaced without an operating-system offline event', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  let pings = 0
  await visualFixture(page, 'hand', 0, msg => {
    if (msg.type === 'ping') return ++pings === 1 // First transport silently loses pong.
  })
  await expect.poll(() => pings, { timeout: 12000 }).toBeGreaterThanOrEqual(2)
  await expect(page.locator('.game-latency')).toBeVisible()
  await expect(page.locator('.hand-button:enabled')).toHaveCount(8)
  expect(await page.evaluate(() => navigator.onLine)).toBe(true)
})

test('mobile profile allows name and avatar selection and saves both', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await visualFixture(page, 'home', 0)
  let submitted: unknown
  await page.route('**/api/v1/players/me', async route => {
    submitted = route.request().postDataJSON()
    return route.fulfill({ json: { data: { ...players[0], display_name: 'Milan', avatar_id: 'portrait-08' } } })
  })
  await page.locator('.profile-trigger').click()
  await page.getByRole('button',{name:'Edit profile',exact:true}).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: 'Portrait 08' })).toBeVisible()
  await dialog.getByLabel('Display name').fill('Milan')
  await dialog.getByRole('button', { name: 'Portrait 08' }).click()
  await expect(dialog.getByRole('button', { name: 'Portrait 08' })).toHaveAttribute('aria-pressed', 'true')
  await expect(dialog.locator('.profile-preview .avatar')).toHaveAttribute('data-avatar-id', 'portrait-08')
  await dialog.getByRole('button', { name: 'Save profile' }).click()
  await expect(dialog).not.toBeVisible()
  expect(submitted).toEqual({ display_name: 'Milan', avatar_id: 'portrait-08' })
  await expect(page.locator('.guest-id')).toContainText('Milan')
  await expect(page.locator('.guest-id .avatar')).toHaveAttribute('data-avatar-id', 'portrait-08')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
})

test.describe('phone rotation and inset layouts', () => {
  test.use({ reducedMotion: 'reduce', serviceWorkers: 'block', hasTouch: true })
  for (const [width, height, top, bottom] of [
    [320, 640, 0, 0], [360, 780, 24, 16], [375, 812, 44, 34],
    [390, 844, 47, 34], [393, 852, 59, 34], [412, 915, 24, 24],
    [414, 896, 44, 34], [430, 932, 59, 34], [440, 956, 62, 34],
  ]) {
    test(`rotate at ${width} × ${height}`, async ({ page }, info) => {
      await page.setViewportSize({ width, height })
      await visualFixture(page, 'trump', 0)
      // Chromium on desktop reports zero device insets. Reserve equivalent space.
      await page.addStyleTag({ content: `
        .app {padding:${top}px 0 ${bottom}px}
        @media (orientation:landscape) {.app {padding:0 ${top}px ${Math.min(21,bottom)}px}}
      ` })
      for (const landscape of [false, true]) {
        if (landscape) await page.setViewportSize({ width:height, height:width })
        await page.getByRole('button', { name: landscape ? 'Clubs' : 'Spades', exact:true }).tap()
        const confirm = page.locator('.confirm-suit')
        await expect(confirm).toBeEnabled()
        await confirm.tap({trial:true})
        await page.locator(".voice-join").tap({trial:true})
        const visible = await page.locator('.hand-button,.trump-picker,.game-right button').evaluateAll(nodes => {
          const style = getComputedStyle(document.querySelector('.app')!)
          return nodes.every(node => {
            const rect = node.getBoundingClientRect()
            return rect.left >= parseFloat(style.paddingLeft) && rect.right <= innerWidth - parseFloat(style.paddingRight)
              && rect.top >= parseFloat(style.paddingTop) && rect.bottom <= innerHeight - parseFloat(style.paddingBottom)
          })
        })
        expect(visible).toBe(true)
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        await page.screenshot({path:info.outputPath(landscape ? 'wide.png' : 'tall.png')})
      }
    })
  }
})

test('Sinhala guest menu remains usable on a narrow phone and after rotation', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('omi.language', 'si'))
  await page.setViewportSize({width:320,height:640})
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('lang','si')
  await page.getByRole('textbox').fill('කමල්')
  await expect(page.locator('.home-signin button')).toBeEnabled()
  for (const [width,height] of [[320,640],[640,320],[412,915],[915,412]]) {
    await page.setViewportSize({width,height})
    await expect(page.locator('.practice-entry')).toHaveCount(0)
    await expect(page.locator('.home-signin')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  await page.locator('.hub-settings').click()
  await expect(page.locator('.hub details').first()).toBeVisible()
})

test('Team B sees its own live tricks first and keeps tokens across deals', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 })
  let dealNext!: () => void
  await visualFixture(page, 'hand', 1, (msg, ws, game) => {
    if (msg.type !== 'game.card.play') return
    const next = (changes: Partial<Game['public']>) => {
      game.state_version++
      Object.assign(game.public, changes)
      ws.send(JSON.stringify({
        protocol_version: 1, type: 'game.state.snapshot', event_id: uid(500 + game.state_version),
        server_time: new Date().toISOString(), game_id: game.game_id, room_id: game.room_id,
        state_version: game.state_version, payload: game,
      }))
    }
    next({ tricks_won: [2, 2], trick_number: 5 })
    dealNext = () => next({ scores: [4, 5], hand_number: 3, trick_number: 1, tricks_won: [0, 0], tie_bonus: 0 })
    return true
  })
  const board = page.getByRole('table', { name:'Match score' })
  await expect(board.getByRole('columnheader')).toHaveText(['Us', 'Them'])
  await expect(board.getByRole('row', { name:/Tricks/ }).getByRole('cell')).toHaveText(['1','2'])
  await page.getByRole('button', { name: 'Jack of Clubs', exact: true }).click()
  await expect(page.getByTestId('tricks-1')).toHaveText('2')
  await expect(page.getByTestId('score-1')).toHaveText('3')
  dealNext()
  await expect(page.getByTestId('score-1')).toHaveText('5')
  await expect(page.getByTestId('tricks-1')).toHaveText('0')
  await expect(page.getByTestId('score-0')).toHaveText('4')
})

test('Games library opens only Omi and President and keeps navigation separate',async({page},info)=>{
  await page.setViewportSize({width:345,height:768})
  await visualFixture(page,'home',0)
  await expect(page.locator('.hub-tabs button')).toHaveCount(0)
  await page.screenshot({path:info.outputPath('new-home.png')})
  await page.getByRole('button',{name:'Play games'}).click()
  const grid=page.locator('.game-grid')
  await expect(grid.locator('button')).toHaveCount(2)
  await page.screenshot({path:info.outputPath('games.png'),fullPage:true})
  for(const name of ['Omi','President / Scum']){
    await grid.getByRole('button',{name,exact:true}).click()
    await expect(page.getByRole('heading',{name,exact:true}).first()).toBeVisible()
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
    await page.getByRole('button',{name:/Back/}).first().click()
    await expect(grid).toBeVisible()
  }
  const back=()=>page.getByRole('button',{name:'Back',exact:true}).first().click()
  await back()
  await page.locator('.profile-trigger').click()
  await expect(page.locator('.stats-panel progress')).toHaveAttribute('value','130')
  await page.getByRole('button',{name:'Rankings'}).click()
  await expect(page.locator('.podium>div')).toHaveCount(3)
  await back()
  await back()
  for(const name of ['Credits','Help']){
    await page.getByRole('button',{name,exact:true}).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.getByRole('dialog').getByText('Back',{exact:true}).click()
  }
  await page.getByRole('button',{name:'Join room'}).click()
  await expect(page.getByLabel('Six-digit room code')).toBeVisible()
})

for(const lang of ['si','en'])test('settings layout stays clear of navigation '+lang,async({page},info)=>{
  await page.addInitScript(lang=>localStorage.setItem('omi.language',lang),lang)
  await page.setViewportSize({width:320,height:640})
  await page.goto('/')
  await page.locator('.hub-settings').click()
  await expect(page.locator('.hub-settings')).toHaveCount(0)
  const title=page.locator('.settings-page h1')
  await expect(title).toBeVisible()
  const appearance=page.locator('.settings-page details').nth(1)
  await appearance.locator('summary').click()
  for(const [width,height] of [[320,640],[360,800],[390,844],[412,915],[844,390]]){
    await page.setViewportSize({width,height})
    await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}))
    await expect.poll(()=>page.evaluate(()=>{
      const header=document.querySelector('.site-header')!.getBoundingClientRect()
      const page=document.querySelector('.settings-page')!.getBoundingClientRect()
      const title=document.querySelector('.settings-page h1')!.getBoundingClientRect()
      return title.top>=header.bottom-1 && Math.abs(page.left+page.right-innerWidth)<3 && document.documentElement.scrollWidth<=innerWidth
    })).toBe(true)
    if(width===360)await page.screenshot({path:info.outputPath('settings.png')})
  }
})

test('guest restores the same ID and photo on reload',async({page})=>{
  test.skip(process.env.OMI_E2E_DISPOSABLE!=='1','Requires isolated server')
  await page.setViewportSize({width:360,height:780})
  await page.goto('/')
  const signup=page.waitForResponse(r=>r.url().endsWith('/auth/guest')&&r.ok())
  await page.getByLabel('Display name').fill('   ')
  await expect(page.locator('.guest-entry button')).toBeDisabled()
  await page.getByLabel('Display name').fill('Guest photo')
  await page.getByRole('button',{name:'Enter the card room'}).click()
  const first=(await (await signup).json()).data.player
  await page.locator('.profile-trigger').click()
  await page.getByRole('button',{name:'Edit profile',exact:true}).click()
  const editor=page.locator('.profile-editor')
  const image=await page.evaluate(()=>{
    const canvas=document.createElement('canvas')
    canvas.width=400
    canvas.height=300
    canvas.getContext('2d')!.fillRect(0,0,400,300)
    return canvas.toDataURL().split(',')[1]
  })
  await editor.locator('input[type=file]').setInputFiles({name:'photo.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')})
  await expect(editor.locator('.player-photo')).toBeVisible()
  await editor.getByRole('button',{name:'Save profile'}).click()
  await expect(page.locator('.guest-id img.player-photo')).toBeVisible()
  const refresh=page.waitForResponse(r=>r.url().endsWith('/auth/refresh')&&r.ok())
  await page.reload()
  expect((await (await refresh).json()).data.player.player_id).toBe(first.player_id)
  await expect(page.locator('.profile-trigger img.player-photo')).toBeVisible()
})

test('practice deep link requires a guest name',async({page})=>{
  await page.goto('/practice')
  await expect(page.getByLabel('Display name')).toBeVisible()
  await expect(page.getByText('Start practice')).toHaveCount(0)
})
