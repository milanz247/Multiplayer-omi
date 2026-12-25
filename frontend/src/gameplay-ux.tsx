import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { say } from './garden'

const suitOrder = ['S', 'H', 'D', 'C']
const rankOrder = ['A', 'K', 'Q', 'J', '10', '9', '8', '7']

// Sort a presentation copy. Never change the authoritative hand or legal cards.
export function sortHand(cards: readonly string[]): string[] {
  return [...cards].sort((a, b) =>
    suitOrder.indexOf(a.slice(-1)) - suitOrder.indexOf(b.slice(-1)) ||
    rankOrder.indexOf(a.slice(0, -1)) - rankOrder.indexOf(b.slice(0, -1)))
}

export function turnProgress(deadline: string, durationMs: number, offset: number, now: number) {
  const remaining = Math.max(0, Date.parse(deadline) - now - offset)
  return { seconds: Math.ceil(remaining / 1000), fraction: Math.min(1, remaining / Math.max(1, durationMs)) }
}

export type TurnTiming = { deadline: string; durationMs: number; offset: number }

export function CountdownRing({ deadline, durationMs, offset }: TurnTiming) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 100)
    return () => clearInterval(interval)
  }, [])
  const { fraction, seconds } = turnProgress(deadline, durationMs, offset, now)
  const tone = seconds <= 5 ? 'urgent' : seconds <= 10 ? 'warning' : 'normal'
  return <span className={`countdown-ring countdown-${tone}`} role="timer" aria-label={say(`${seconds} seconds remaining`,`තත්පර ${seconds} ඉතිරියි`)}>
    <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
      <circle className="countdown-track" cx="50" cy="50" r="46" pathLength="100"/>
      <circle className="countdown-progress" cx="50" cy="50" r="46" pathLength="100"
        strokeDasharray={`${fraction * 100} 100`} transform="rotate(-90 50 50)"/>
    </svg>
    <span className="countdown-number" aria-hidden="true">{seconds}<small>s</small></span>
  </span>
}

const hapticKey = 'omi.haptics'
let sessionHaptics = true
function getHaptics() {
  try { return localStorage.getItem(hapticKey) !== 'off' } catch { return sessionHaptics }
}
export function hapticsSupported() {
  return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function'
}
export function vibrateFeedback(kind: 'turn' | 'card' | 'kapothi') {
  if (!getHaptics() || !hapticsSupported() || typeof document === 'undefined' || document.visibilityState !== 'visible') return
  try { navigator.vibrate(kind === 'turn' ? [28, 45, 28] : kind === 'kapothi' ? [40, 55, 40, 55, 65] : 24) } catch { /* unsupported device or denied */ }
}
export function useTurnHaptic(key?: string) {
  const last = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!key || last.current === key) return
    last.current = key
    vibrateFeedback('turn')
  }, [key])
}
export function HapticSettings() {
  const [enabled, setEnabled] = useState(getHaptics)
  if (!hapticsSupported()) return null
  return <label className="haptic-setting">
    <span><strong>{say('Vibration', 'කම්පනය')}</strong><small>{say('Turn and card feedback', 'වාරය සහ කාඩ් ප්‍රතිචාර')}</small></span>
    <input type="checkbox" checked={enabled} onChange={event => {
      const value = event.currentTarget.checked
      setEnabled(value)
      sessionHaptics = value
      try { localStorage.setItem(hapticKey, value ? 'on' : 'off') } catch { /* storage unavailable */ }
      if (value) vibrateFeedback('card')
    }}/>
  </label>
}

export function isKapothi(tricks: readonly number[], winner: number | null | undefined): winner is 0 | 1 {
  return (winner === 0 || winner === 1) && tricks[winner] === 8 && tricks[1 - winner] === 0
}

// Small, non-blocking celebration. It never postpones a server turn or hides controls.
export function KapothiCelebration({ won, tokens, persistent = false }: { won: boolean; tokens: number; persistent?: boolean }) {
  useEffect(() => { if (won) vibrateFeedback('kapothi') }, [won])
  return <div className={`kapothi-celebration ${won ? 'kapothi-won' : 'kapothi-lost'} ${persistent ? 'kapothi-persistent' : ''}`} role="status">
    {won && <div className="kapothi-sparks" aria-hidden="true">{Array.from({ length: 12 }, (_, i) =>
      <span key={i} style={{ '--spark-angle': `${i * 30}deg`, '--spark-delay': `${i % 3 * 60}ms` } as CSSProperties}/>)}</div>}
    <div className="kapothi-medal" aria-hidden="true">{won ? '♠' : '8'}</div>
    <div><strong>{say('Kapothi!', 'කපෝති!')}</strong><small>{won ? say('Your team won all 8 tricks', 'ඔබේ කණ්ඩායම වට 8ම දිනුවා') : say('Opponents won all 8 tricks', 'ප්‍රතිවාදීන් වට 8ම දිනුවා')}</small></div>
    <span className="kapothi-tokens">+{tokens}<small>{say('tokens', 'ලකුණු')}</small></span>
  </div>
}
