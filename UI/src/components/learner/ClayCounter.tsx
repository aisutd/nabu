import { useEffect, useState } from 'react'
import useLearnerPreferences from '../../hooks/use_learner_preferences'
import useClay from '../../hooks/use_clay'

// How long "+10" stays beside the counter after clay lands.
const gainVisibleMs = 2500

// A ball of clay: kiln colours, with a pale highlight so it reads as round, not a flat dot.
export function ClayBall({ className = '' }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className}>
      <circle cx="12" cy="12" r="9" fill="var(--clay-ball)" stroke="var(--clay-edge)" strokeWidth="2" />
      <ellipse cx="9" cy="8.5" rx="3" ry="2" fill="var(--clay-highlight)" />
    </svg>
  )
}

type Gain = { amount: number; balance: number }

// The summary's live message already announces new clay, so this counter stays quiet
// for screen readers apart from its label. It's also the way into the shop.
export default function ClayCounter({ className = '' }: { className?: string }) {
  const balance = useClay()
  const { reducedMotion } = useLearnerPreferences()
  const [lastBalance, setLastBalance] = useState(balance)
  const [gain, setGain] = useState<Gain | null>(null)
  // Adjusting state while rendering (React's pattern for "props changed"): a rise shows "+N".
  if (balance !== lastBalance) {
    setLastBalance(balance)
    setGain(balance > lastBalance ? { amount: balance - lastBalance, balance } : null)
  }

  useEffect(() => {
    if (!gain) return
    const timer = window.setTimeout(() => setGain(null), gainVisibleMs)
    return () => window.clearTimeout(timer)
  }, [gain])

  return (
    <a href="#/shop" data-clay-counter className={`min-h-11 items-center gap-1.5 rounded-full border bg-card py-1 pr-3 pl-2 shadow-card hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 ${className}`}>
      <span className="sr-only">Clay: </span>
      <ClayBall className="size-6 shrink-0" />
      <span className="font-heading text-lg leading-none font-semibold">{balance}</span>
      <span className="sr-only"> balls. Open the shop</span>
      {/* The sidebar sits outside the app's reduced-motion wrapper, so the setting is checked here too. */}
      {gain && <span key={gain.balance} aria-hidden="true" className={`text-sm font-extrabold text-clay-text ${reducedMotion ? '' : 'clay-gain'}`}>+{gain.amount}</span>}
    </a>
  )
}
