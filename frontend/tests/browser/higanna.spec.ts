import {test,expect} from 'playwright/test'

test.use({reducedMotion:'reduce'})
test('Higanna offline uses a full deck and plays a legal lead',async({page},info)=>{
  await page.setViewportSize({width:360,height:780})
  await page.goto('/')
  await page.getByRole('button',{name:/Higanna/}).click()
  await page.getByRole('button',{name:/^New match/}).click()
  await page.getByRole('combobox',{name:'Players',exact:true}).selectOption('3')
  await page.getByText('Play with bots').click()
  await expect(page.locator('.hg-hand button')).toHaveCount(18,{timeout:12000})
  await expect(page.locator('.voice-join')).toHaveCount(0)
  const first=page.locator('.hg-hand button').first()
  const label=await first.getAttribute('aria-label')
  await first.click()
  await page.getByRole('button',{name:'Suit',exact:true}).click()
  await expect(page.locator('.hg-hand [aria-pressed=true]')).toHaveAttribute('aria-label',label!)
  await page.getByRole('button',{name:/Clear/}).click()
  await expect(page.locator('.hg-hand [aria-pressed=true]')).toHaveCount(0)
  await page.getByText('Hint',{exact:true}).click()
  await page.screenshot({path:info.outputPath('lead.png')})
  await page.getByRole('button',{name:/^Play [1-9]/}).click()
  await expect.poll(()=>page.locator('.hg-hand button').count()).toBeLessThan(18)
  await expect(page.getByText('Your turn')).toBeVisible({timeout:10000})
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})

for(const mixed of [true,false])test('Higanna private table '+(mixed?'mixed':'online'),async({browser})=>{
  test.skip(process.env.OMI_E2E_DISPOSABLE!=='1','Requires isolated server')
  const pages=await Promise.all(Array.from({length:mixed?2:5},()=>browser.newPage()))
  try{
    for(const [i,page] of pages.entries()){
      await page.goto('/')
      await page.getByLabel('Display name').fill('Higanna '+i)
      await page.getByText('Enter the card room').click()
      await expect(page.getByRole('button',{name:'Create room'})).toBeVisible()
      await page.getByRole('button',{name:/Higanna/}).click()
      await page.getByRole('button',{name:i===0?/^New match/:/^Join room/}).click()
      if(i===0){
        await page.getByText(mixed?'Mixed':'Online',{exact:true}).click()
        await page.getByRole('combobox',{name:'Players',exact:true}).selectOption(mixed?'10':'5')
        await page.getByRole('combobox',{name:'Packs',exact:true}).selectOption('2')
        if(mixed)await page.getByRole('combobox',{name:'Bots',exact:true}).selectOption('8')
        await page.getByText('Create table').click()
      }else{
        const code=(await pages[0].locator('.hg h2').innerText()).slice(-6)
        await page.getByLabel('Room code').fill(code)
        await page.getByText('Join or resume').click()
        await expect(page.locator('.hg h2')).toContainText(code)
      }
    }
    await expect(pages[0].getByText('Start game')).toBeDisabled()
    await Promise.all(pages.map(page=>page.getByRole('button',{name:'Ready',exact:true}).click()))
    await pages[0].getByText('Start game').click()
    await expect(pages[0].locator('.hg-hand button')).toHaveCount(mixed?11:22)
    // Synthetic media source, real signaling and WebRTC peer connections.
    for(const page of pages){
      await page.evaluate(()=>{
        const audio = new AudioContext()
        const destination = audio.createMediaStreamDestination()
        navigator.mediaDevices.getUserMedia = async()=>destination.stream
      })
      await expect(page.locator('.hg-network').getByText('Table connected',{exact:true})).toBeVisible()
      await page.locator('.voice-join').click()
    }
    for(const page of pages){
      await expect(page.locator('.voice-status')).toHaveText('Voice · '+pages.length+'/'+pages.length,{timeout:30000})
    }
    await pages[0].getByLabel('Mute microphone',{exact:true}).click()
    await expect(pages[0].getByLabel('Unmute microphone',{exact:true})).toBeVisible()
    await pages[0].locator('.hg-hand button').first().click()
    await pages[0].getByRole('button',{name:/^Play [1-9]/}).click()
    await expect(pages[1].getByText('Your turn')).toBeVisible()
    await pages[1].getByText('Pass',{exact:true}).click()
    await expect(pages[mixed?0:2].getByText('Your turn')).toBeVisible({timeout:25000})
    await pages[0].getByLabel('Leave voice chat').click()
    await expect(pages[0].locator('.voice-join')).toBeVisible()
    await expect(pages[1].locator('.voice-status')).toHaveText('Voice · '+(pages.length-1)+'/'+pages.length)
  }finally{await Promise.all(pages.map(page=>page.close()))}
})

test('Higanna offline deals four packs to ten seats',async({page})=>{
  await page.setViewportSize({width:320,height:680})
  await page.goto('/')
  await page.getByRole('button',{name:/Higanna/}).click()
  await page.getByRole('button',{name:/^New match/}).click()
  await page.getByRole('combobox',{name:'Players',exact:true}).selectOption('10')
  await page.getByRole('combobox',{name:'Packs',exact:true}).selectOption('4')
  await page.getByText('Play with bots').click()
  await expect(page.locator('.hg-hand button')).toHaveCount(22,{timeout:15000})
  await expect(page.locator('.hg-people strong')).toHaveCount(10)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})

test('Higanna keeps selection and actions accessible across a 72-card hand',async({page})=>{
  await page.setViewportSize({width:320,height:568})
  await page.goto('/')
  await page.getByRole('button',{name:/Higanna/}).click()
  await page.getByRole('button',{name:/^New match/}).click()
  await page.getByRole('combobox',{name:'Players'}).selectOption('3')
  await page.getByRole('combobox',{name:'Packs'}).selectOption('4')
  await page.getByText('Play with bots').click()
  const hand=page.locator('.hg-hand button')
  await expect(hand).toHaveCount(72,{timeout:15000})
  await hand.first().click()
  await page.getByRole('button',{name:'Expand hand'}).click()
  await hand.last().click()
  await expect(page.locator('.hg-chosen button')).toHaveCount(2)
  await expect(page.getByRole('button',{name:'Play 2'})).toBeInViewport({ratio:1})
  await page.locator('.hg-chosen button').first().click()
  await page.getByRole('button',{name:'Show table'}).click()
  await expect(hand.last()).toHaveAttribute('aria-pressed','true')
  await expect(page.locator('.hg-turn')).toBeInViewport()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})
