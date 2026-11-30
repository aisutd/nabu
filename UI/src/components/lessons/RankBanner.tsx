import { useEffect, useState } from 'react'
import type { ProgressMap } from '../../data/lesson_progress'
import { bandCompletedCount, englishRanksV1 } from '../../data/lesson_map'
import type { RankBand } from '../../data/lesson_map'

// Matches --motion-banner in index.css: the old banner is removed once it has slid out.
const bannerMotionMs = 380
// Written out in full so Tailwind can find the class names.
const tierStripes = ['bg-(--path-1)', 'bg-(--path-2)', 'bg-(--path-3)', 'bg-(--path-4)', 'bg-(--path-5)', 'bg-(--path-6)', 'bg-(--path-7)']

type Shown = { current: RankBand; leaving: RankBand | null; changed: boolean }

function BannerCard({ band, progress, motion, locked }: { band: RankBand; progress: ProgressMap; motion: string; locked: boolean }) {
  const rankCount = englishRanksV1.length
  const rankText = band.number <= rankCount ? `Rank ${band.number} of ${rankCount} · ` : ''
  return (
    // Text sits on the card colour; the tier colour is only the stripe, so contrast holds on every tier.
    <div className={`absolute inset-0 flex overflow-hidden rounded-xl border bg-card pr-24 shadow-card ${motion}`}>
      <span className={`w-2 shrink-0 ${tierStripes[Math.min(band.number, rankCount) - 1]}`} />
      <span className="min-w-0 px-3 py-2">
        <span className="block truncate font-heading text-lg leading-tight font-semibold">{band.name}</span>
        <span className="block text-xs font-bold text-muted-foreground">{rankText}{locked ? 'Locked' : `${bandCompletedCount(band, progress)} of ${band.total} complete`}</span>
      </span>
    </div>
  )
}

// Visual only: the rank headings in the map say the same thing to screen readers,
// and announcing every scroll past a rank would be noise.
export default function RankBanner({ band, progress, unlockedThrough }: { band: RankBand; progress: ProgressMap; unlockedThrough: number }) {
  const [shown, setShown] = useState<Shown>({ current: band, leaving: null, changed: false })
  // Adjusting state while rendering (React's pattern for "props changed") avoids a flash of the old name.
  if (shown.current !== band) setShown({ current: band, leaving: shown.current, changed: true })

  useEffect(() => {
    if (!shown.leaving) return
    const timer = window.setTimeout(() => setShown((state) => ({ ...state, leaving: null })), bannerMotionMs)
    return () => window.clearTimeout(timer)
  }, [shown.leaving])

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-x-3 top-3 z-30 h-16 overflow-hidden rounded-xl">
      {shown.leaving && <BannerCard key={`leave-${shown.leaving.name}`} band={shown.leaving} progress={progress} locked={shown.leaving.number > unlockedThrough} motion="rank-banner-leave" />}
      <BannerCard key={shown.current.name} band={shown.current} progress={progress} locked={shown.current.number > unlockedThrough} motion={shown.changed ? 'rank-banner-enter' : ''} />
    </div>
  )
}
