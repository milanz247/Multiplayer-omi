import {test,expect} from 'playwright/test'

test.use({reducedMotion:'reduce',serviceWorkers:'block'})
test('guest practice deals and plays a hand with three bots at mobile dimensions',async({page})=>{
  await page.setViewportSize({width:390,height:844})
  await page.goto('/')
  await page.getByRole('button',{name:/Test Play/}).click()
  await page.getByRole('button',{name:'Start practice'}).click()
  await expect(page.locator('.hand-button')).toHaveCount(4)
  await page.getByRole('button',{name:'Spades',exact:true}).click()
  await page.getByRole('button',{name:/Confirm/}).click()
  await expect(page.locator('.hand-button')).toHaveCount(8)
  await expect.poll(()=>page.locator('.hand .classic-card-art').evaluateAll(imgs=>imgs.every(img=>(img as HTMLImageElement).naturalWidth>0))).toBe(true)
  for(let i=0;i<8;i++){
    const card=page.locator('.hand-button.legal').first()
    await expect(card).toBeEnabled({timeout:15_000})
    await card.click({position:{x:8,y:18}})
  }
  await expect(page.locator('.game-info')).toContainText('Hand 2',{timeout:15_000})
})

for(const [width,height] of [[320,640],[390,844],[844,390],[1280,720]]){
  test(`practice cards stay on screen at ${width} × ${height}`,async({page})=>{
    await page.setViewportSize({width,height})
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
