import { useEffect, useState } from 'react'
import type { ProgressMap } from '../../data/lesson_progress'
import { courseLessonHref, courseLessons } from '../../data/courses'
import { buildAslCourse, courseCounts, itemHref, itemStatus, itemTitle, nextAslItem, readPracticeProgress } from '../../data/asl_catalog'
import type { TabletMood } from '../../data/time_away'
import useAslAvailability, { checkAslService } from '../../hooks/use_asl_availability'
import useAslCatalog from '../../hooks/use_asl_catalog'
import { AvailabilityBadge } from '../lessons/AslActivityList'
import ClayTablet from './ClayTablet'
import NabuPortrait from './NabuPortrait'

// Home's card when ASL is the chosen course. ASL has no ziggurat ranks yet, so it shows
// activities done and the next one, which skips anything known to be unavailable. Without
// the catalog it still counts and continues the original lessons.
export default function AslProgressCard({ progress, mood }: { progress: ProgressMap; mood: TabletMood }) {
  const known = useAslAvailability()
  const catalog = useAslCatalog()
  const [practice] = useState(readPracticeProgress)
  const units = buildAslCourse(catalog.status === 'ready' ? catalog.units : null, courseLessons('asl'))
  const checks = { lessonRuns: progress, practice, known }
  const { done, total } = courseCounts(units, checks)
  const next = nextAslItem(units, checks)
  const started = done > 0 || Object.keys(progress).length > 0
  const actionLabel = !next ? 'Review an activity' : started ? 'Continue learning' : 'Start learning'
  const targetHref = next ? itemHref(next) : courseLessonHref('asl', '')

  useEffect(() => { void checkAslService() }, [])

  return (
    <section aria-label="Your ASL progress" className="grid items-center gap-5 rounded-xl border bg-card p-5 shadow-card sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-8 sm:p-7">
      <div className="relative mx-auto size-32 sm:size-40">
        <NabuPortrait className="absolute inset-0 size-full" />
        <ClayTablet mood={mood} className="absolute right-0 bottom-0 w-12 sm:w-14" />
      </div>
      <div className="min-w-0">
        <p className="text-xs font-extrabold tracking-wider text-muted-foreground uppercase">Learning ASL</p>
        <h2 className="mt-1 text-3xl font-semibold sm:text-4xl">Fingerspelling and signs</h2>
        <progress value={done} max={Math.max(total, 1)} aria-label="ASL activities done" className="lesson-progress mt-4 block h-3 w-full" />
        <p className="mt-2 text-sm font-bold text-muted-foreground">{next ? `${done} of ${total} activities done` : 'Every ASL activity done'}</p>
        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3">
          <a href={targetHref} className="inline-flex min-h-11 items-center rounded-lg bg-action px-5 py-2 font-extrabold text-action-foreground">
            {actionLabel}{next && <span className="sr-only">: {itemTitle(next)}</span>}
          </a>
          {next && (
            <div className="min-w-0 text-sm">
              <span className="block font-heading text-lg leading-tight font-semibold">{itemTitle(next)}</span>
              <AvailabilityBadge status={itemStatus(next, known)} />
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
