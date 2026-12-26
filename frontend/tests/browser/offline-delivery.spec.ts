import {test, expect} from 'playwright/test'

test('mobile shell defers the engine and explicit download survives an offline reload', async ({page,context})=>{
  await page.setViewportSize({width:360,height:780})
  await page.goto('/')
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller,undefined,{timeout:20000})
  const cached=()=>page.evaluate(async()=>{
    const name=(await caches.keys()).find(key=>key.startsWith('omi-shell-'))!
    return (await (await caches.open(name)).keys()).map(req=>new URL(req.url).pathname)
  })
  const shell=await cached()
  expect(shell.some(path=>path.endsWith('.wasm'))).toBe(false)
  expect(shell.length).toBeLessThan(30)
  await expect(page.locator('.brand-fan img')).toHaveCount(3)
  await expect.poll(()=>page.locator('.brand-fan img').evaluateAll(images=>images.every(img=>(img as HTMLImageElement).naturalWidth>0))).toBe(true)
  await page.locator('.hub-settings').click()
  await page.getByText('Offline games',{exact:true}).click()
  await page.getByText('Download for offline play').click()
  await expect(page.getByText('Ready offline')).toBeVisible({timeout:30000})
  const full=await cached()
  expect(full.some(path=>path.endsWith('.wasm'))).toBe(true)
  expect(full.some(path=>path.startsWith('/api/')||path.endsWith('.gz'))).toBe(false)
  await context.setOffline(true)
  await page.goto('/practice')
  await page.getByRole('button',{name:'Start practice'}).click()
  await expect(page.locator('.hand-button')).toHaveCount(4)
  await page.goto('/')
  await page.reload()
  await page.getByRole('button',{name:'Play games'}).click()
  for(const name of ['304','29','28','Bluff','Crazy Eights','Rummy']){
    await page.getByRole('button',{name,exact:true}).click()
    await page.getByRole('button',{name:/Play with bots/}).click()
    await expect(page.locator('.extra-seats span')).toHaveCount(4)
    await expect(page.locator('.extra-cards button').first()).toBeEnabled()
    if(name==='304'){
      await page.getByRole('button',{name:'Bid',exact:true}).click()
      await expect(page.locator('.extra-seats [data-turn=true]')).toContainText('Amal')
      await expect(page.locator('.extra-seats [data-turn=true]')).toContainText('You',{timeout:12000})
    }
    await page.locator('.extras .text-button').first().click()
    await page.locator('.extras .text-button').first().click()
  }
  await page.getByRole('button',{name:/Higanna/}).click()
  await page.getByRole('button',{name:/^New match/}).click()
  await page.getByRole('combobox',{name:'Players',exact:true}).selectOption('3')
  await page.getByText('Play with bots').click()
  await expect(page.locator('.hg-hand button')).toHaveCount(18,{timeout:12000})
})
