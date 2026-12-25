// Only local engines may write here. Never persist online private snapshots.
export function saved(key:string) {
  try { return JSON.parse(localStorage.getItem('omi.offline.v1.'+key)??'null') }
  catch { return null }
}
export function save(key:string,state:unknown) {
  try {
    if(state) localStorage.setItem('omi.offline.v1.'+key,JSON.stringify(state))
    else localStorage.removeItem('omi.offline.v1.'+key)
    return true
  } catch { return false }
}
