import type {Page} from 'playwright/test'

// Give local engine tests an existing session without spending the guest IP quota.
export async function namedGuest(page:Page){
  await page.addInitScript(()=>localStorage.setItem('omi.refresh.v1', JSON.stringify({token:'fixture',expires:Date.now()+3600000})))
  await page.route('**/api/v1/auth/refresh',route=>route.fulfill({json:{data:{
    player:{player_id:'d61d98a8-175c-4724-86ce-5fd2fc89b7cc',display_name:'Milan'},
    access_token:'fixture',refresh_token:'fixture',access_expires_at:new Date(Date.now()+900000).toISOString(),
    refresh_expires_at:new Date(Date.now()+3600000).toISOString()
  }}}))
  await page.route('**/api/v1/ws/ticket',route=>route.fulfill({json:{data:{ticket:'local',expires_at:new Date(Date.now()+30000).toISOString()}}}))
  await page.routeWebSocket('**/api/v1/ws?ticket=*',()=>{})
  await page.route('**/api/v1/rooms/current',route=>route.fulfill({status:404,json:{error:{code:'not_found'}}}))
}
