import { useEffect, useState } from 'react'
import type { ProgressMap } from '../../data/lesson_progress'
import { bandCompletedCount, englishRanksV1 } from '../../data/lesson_map'
import type { RankBand } from '../../data/lesson_map'

// Matches --motion-banner in index.css: the old banner is removed once it has slid out.
const bannerMotionMs = 380
// Written out in full so Tailwind can find the class names.
const tierStripes = ['bg-(--path-1)', 'bg-(--path-2)', 'bg-(--path-3)', 'bg-(--path-4)', 'bg-(--path-5)', 'bg-(--path-6)', 'bg-(--path-7)']

type Shown = { current: RankBand; leaving: RankBand | null; direction: 'up' | 'down' | null }

function BannerCard({ band, progress, motion, locked, level }: { band: RankBand; progress: ProgressMap; motion: string; locked: boolean; level?: string }) {
  const rankCount = englishRanksV1.length
  const rankText = band.number <= rankCount ? `Rank ${band.number} of ${rankCount} · ${level ? `${level} · ` : ''}` : ''
  const done = bandCompletedCount(band, progress)
  return (
    // Text sits on the card colour; the tier colour is only the stripe, so contrast holds on every tier.
    <div className={`absolute inset-0 flex overflow-hidden rounded-xl border bg-card pr-36 shadow-card ${motion}`}>
      <span className={`w-2 shrink-0 ${tierStripes[Math.min(band.number, rankCount) - 1]}`} />
      <span className="min-w-0 px-3 py-2">
        <span className="block truncate font-heading text-lg leading-tight font-semibold">{band.name}</span>
        <span className="block truncate text-xs font-bold text-muted-foreground">{rankText}{locked ? 'Locked' : `${done} of ${band.total} complete`}</span>
      </span>
      <span className="rank-banner-meter absolute inset-x-2 bottom-0 h-0.5 bg-border">
        {!locked && <span className={`block h-full origin-left ${tierStripes[Math.min(band.number, rankCount) - 1]}`} style={{ width: `${band.total ? done / band.total * 100 : 0}%` }} />}
      </span>
    </div>
  )
}

// Visual only: the rank headings in the map say the same thing to screen readers,
// and announcing every scroll past a rank would be noise. Its third line is left free for the
// map's Next up link. levelName: the CEFR level a rank teaches (e.g. "A1").
export default function RankBanner({ band, progress, unlockedThrough, levelName }: { band: RankBand; progress: ProgressMap; unlockedThrough: number; levelName?: (rank: number) => string | undefined }) {
  const [shown, setShown] = useState<Shown>({ current: band, leaving: null, direction: null })
  // Adjusting state while rendering (React's pattern for "props changed") avoids a flash of the old name.
  if (shown.current !== band) setShown({ current: band, leaving: shown.current, direction: band.number > shown.current.number ? 'up' : 'down' })

  useEffect(() => {
    if (!shown.leaving) return
    const timer = window.setTimeout(() => setShown((state) => ({ ...state, leaving: null })), bannerMotionMs)
    return () => window.clearTimeout(timer)
  }, [shown.leaving])

  return (
    <div aria-hidden="true" data-rank-direction={shown.direction} className="pointer-events-none absolute inset-x-3 top-3 z-30 h-26 overflow-hidden rounded-xl">
      {shown.leaving && <BannerCard key={`leave-${shown.leaving.name}`} band={shown.leaving} progress={progress} locked={shown.leaving.number > unlockedThrough} level={levelName?.(shown.leaving.number)} motion="rank-banner-leave" />}
      <BannerCard key={shown.current.name} band={shown.current} progress={progress} locked={shown.current.number > unlockedThrough} level={levelName?.(shown.current.number)} motion={shown.direction ? 'rank-banner-enter' : ''} />
    </div>
  )
}
