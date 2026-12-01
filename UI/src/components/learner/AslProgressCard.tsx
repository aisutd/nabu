import { useEffect } from 'react'
import type { ProgressMap } from '../../data/lesson_progress'
import { activityStatus, aslActivityOf, courseLessonHref, courseLessons, nextAvailableAslLesson } from '../../data/courses'
import type { TabletMood } from '../../data/time_away'
import useAslAvailability, { checkAslService } from '../../hooks/use_asl_availability'
import { AvailabilityBadge } from '../lessons/AslActivityList'
import ClayTablet from './ClayTablet'
import NabuPortrait from './NabuPortrait'

// Home's card when ASL is the chosen course. ASL has no ziggurat ranks yet, so it shows
// activities done and the next one, which skips anything known to be unavailable.
export default function AslProgressCard({ progress, mood }: { progress: ProgressMap; mood: TabletMood }) {
  const known = useAslAvailability()
  const lessons = courseLessons('asl')
  const done = lessons.filter((lesson) => progress[lesson.id]?.completed).length
  const next = nextAvailableAslLesson(progress, known)
  const target = next ?? lessons[0]
  const started = lessons.some((lesson) => progress[lesson.id])
  const actionLabel = !next ? 'Review an activity' : started ? 'Continue learning' : 'Start learning'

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
        <progress value={done} max={lessons.length} aria-label="ASL activities done" className="lesson-progress mt-4 block h-3 w-full" />
        <p className="mt-2 text-sm font-bold text-muted-foreground">{next ? `${done} of ${lessons.length} activities done` : 'Every ASL activity done'}</p>
        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3">
          <a href={courseLessonHref('asl', target.id)} className="inline-flex min-h-11 items-center rounded-lg bg-action px-5 py-2 font-extrabold text-action-foreground">
            {actionLabel}<span className="sr-only">: {target.title}</span>
          </a>
          {next && (
            <div className="min-w-0 text-sm">
              <span className="block font-heading text-lg leading-tight font-semibold">{next.title}</span>
              <AvailabilityBadge status={activityStatus(aslActivityOf(next), known)} />
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
