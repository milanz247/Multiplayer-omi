// Recompute from the deadline on return, never replay hidden ticks.
export function visibleInterval(run: () => void, ms: number) {
  let timer: ReturnType<typeof setInterval> | undefined
  function schedule() {
    clearInterval(timer)
    if (!document.hidden) timer = setInterval(run, ms)
  }
  function resume() {
    schedule()
    if (!document.hidden) run()
  }
  schedule()
  document.addEventListener('visibilitychange', resume)
  return () => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', resume)
  }
}
