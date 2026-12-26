import {namedGuest} from './namedGuest'
import {test,expect} from 'playwright/test'

test.use({reducedMotion:'reduce',serviceWorkers:'block'})
test('guest practice deals and plays a hand with three bots at mobile dimensions',async({page})=>{
  await page.setViewportSize({width:390,height:844})
  await namedGuest(page)
  await page.goto('/')
  await page.getByRole('button',{name:'Play games'}).click()
  await page.getByRole('button',{name:'Omi',exact:true}).click()
  await expect(page.locator('.hub-Omi .button')).toHaveCount(4)
  await page.getByRole('button',{name:'Practice with bots'}).click()
  await page.getByRole('button',{name:'Start practice'}).click()
  await expect(page.locator('.hand-button')).toHaveCount(4)
  await page.getByRole('button',{name:'Spades',exact:true}).click()
  await page.getByRole('button',{name:/Confirm/}).click()
  await expect(page.locator('.hand-button')).toHaveCount(8)
  await expect.poll(()=>page.locator('.hand .classic-card-art').evaluateAll(imgs=>imgs.every(img=>(img as HTMLImageElement).naturalWidth>0))).toBe(true)
  for(let i=0;i<8;i++){
    const card=page.locator('.hand-button.legal').first()
    await expect(card).toBeEnabled({timeout:15_000})
    const counts = await page.locator('.live-tricks td').allTextContents()
    expect(counts.map(Number).reduce((a,b)=>a+b,0)).toBe(i)
    await card.click({position:{x:8,y:18}})
    await expect(page.locator('.hand-button')).toHaveCount(7-i)
  }
  await expect(page.locator('.game-info')).toContainText('Hand 2',{timeout:15_000})
})

for(const [width,height] of [[320,640],[390,844],[844,390],[1280,720]]){
  test(`practice cards stay on screen at ${width} × ${height}`,async({page})=>{
    await page.setViewportSize({width,height})
    await namedGuest(page)
  await page.goto('/practice')
    await page.getByRole('button',{name:'Start practice'}).click()
    await page.getByRole('button',{name:'Spades',exact:true}).click()
    await page.getByRole('button',{name:/Confirm/}).click()
    await expect(page.locator('.hand-button')).toHaveCount(8)
    await expect.poll(()=>page.locator('.hand-button').evaluateAll(buttons=>buttons.every(button=>{
      const rect=button.getBoundingClientRect()
      return rect.left>=0&&rect.right<=innerWidth&&rect.top>=0&&rect.bottom<=innerHeight
    }))).toBe(true)
  })
}

test('long press previews an unplayable and a playable card without playing it', async ({page}) => {
  await page.setViewportSize({width:390,height:844})
  await namedGuest(page)
  await page.goto('/practice')
  await page.getByRole('button',{name:'Start practice'}).click()
  const cdp = await page.context().newCDPSession(page)
  const hold = async (locator: ReturnType<typeof page.locator>) => {
    await locator.scrollIntoViewIfNeeded()
    const bounds = await locator.boundingBox()
    if (!bounds) throw new Error('card bounds unavailable')
    await cdp.send('Input.dispatchTouchEvent', {type:'touchStart',touchPoints:[{x:bounds.x + bounds.width * .18,y:bounds.y + bounds.height * .4}]})
    await page.waitForTimeout(620)
    await cdp.send('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]})
    await expect(page.locator('dialog[open] .card-preview-art .card-face')).toBeVisible()
    await page.getByRole('button',{name:'Done',exact:true}).click()
  }
  await expect(page.locator('.hand-button')).toHaveCount(4)
  await hold(page.locator('.card-gesture').last())
  await expect(page.locator('.hand-button')).toHaveCount(4)
  await page.getByRole('button',{name:'Spades',exact:true}).click()
  await page.getByRole('button',{name:/Confirm/}).click()
  await expect(page.locator('.hand-button')).toHaveCount(8)
  await hold(page.locator('.card-gesture').last())
  await expect(page.locator('.hand-button')).toHaveCount(8)
  await page.locator('.hand-button.legal').last().click()
  await expect(page.locator('.hand-button')).toHaveCount(7)
})

test('practice restores a dealt hand',async({page})=>{
  await namedGuest(page)
  await page.goto('/practice')
  await page.getByText('Start practice').click()
  const hand=page.locator('.hand-slot')
  await expect(hand).toHaveCount(4)
  const ids=()=>hand.evaluateAll(nodes=>nodes.map(n=>n.getAttribute('data-card-id')))
  const before=await ids()
  await page.reload()
  await page.getByText(/Resume practice/).click()
  await expect(hand).toHaveCount(4)
  expect(await ids()).toEqual(before)
})

test('drag a legal card to the table once',async({page})=>{
  await namedGuest(page)
  await page.goto('/practice')
  await page.getByText('Start practice').click()
  await page.getByRole('button',{name:'Spades',exact:true}).click()
  await page.getByRole('button',{name:/Confirm/}).click()
  const cards=page.locator('.hand-button')
  await expect(cards).toHaveCount(8)
  const from=await cards.last().boundingBox()
  const target=await page.locator('.felt-table').boundingBox()
  if(!from||!target)throw Error('missing card or table')
  await page.mouse.move(from.x+from.width/2,from.y+from.height/2)
  await page.mouse.down()
  await page.mouse.move(target.x+target.width/2,target.y+target.height/2,{steps:30})
  await page.mouse.up()
  await expect(cards).toHaveCount(7)
})
