import type { Lesson } from '../../data/lessons'
import { runLength } from '../../data/lesson_progress'
import type { ProgressMap } from '../../data/lesson_progress'
import { courseLessonHref, courseLessons } from '../../data/courses'
import type { CourseId } from '../../data/courses'
import { courseClaims, rankedBands } from '../../data/course_ranks'
import { climbPosition, withPassedLessons } from '../../data/lesson_map'
import { readLedger } from '../../data/clay'
import type { TabletMood } from '../../data/time_away'
import ClayTablet from './ClayTablet'
import NabuPortrait from './NabuPortrait'

type Props = {
  course?: CourseId
  progress: ProgressMap
  next?: Lesson
  mood: TabletMood
  daysAway: number
  hasPractised: boolean
  refreshLessons: Lesson[]
}

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? '' : 's'}`
}

// The tablet's mood in words, so the drawing is never the only signal.
function tabletWords(mood: TabletMood, daysAway: number, refreshCount: number) {
  if (mood === 'dried') return `Tablet: drying · ${plural(daysAway, 'day')} since you practised`
  if (mood === 'cracked') return refreshCount ? `Tablet: cracked · ${plural(refreshCount, 'lesson')} to refresh` : `Tablet: cracked · ${plural(daysAway, 'day')} away`
  if (mood === 'rehydrated') return 'Tablet: rehydrated · welcome back'
  return 'Tablet: soft'
}

export default function HomeProgressCard({ course = 'english', progress, next, mood, daysAway, hasPractised, refreshLessons }: Props) {
  // Lessons passed by jumping ahead fill the bar too.
  const bands = rankedBands[course]
  const claimed = courseClaims(course, readLedger().claimed)
  const position = climbPosition(withPassedLessons(progress, claimed, bands), next?.id, bands)
  const { band, rankCount, total, nextRankName, allDone } = position
  // Lessons waiting for a refresh don't count toward the bar until they're redone: that's the slip.
  const done = position.done - refreshLessons.filter((lesson) => band.lessonIds.includes(lesson.id)).length
  const refreshing = next !== undefined && refreshLessons.some((lesson) => lesson.id === next.id)
  const isRank = band.number <= rankCount
  const isNewLearner = Object.keys(progress).length === 0
  const cursor = next && !refreshing ? progress[next.id]?.cursor ?? 0 : 0
  const barText = allDone ? 'Every lesson finished' : `${done} of ${total} lessons · ${nextRankName ? `next: ${nextRankName}` : 'the top of the ziggurat'}`
  const actionLabel = refreshing ? 'Start refreshing' : allDone ? 'Review a lesson' : isNewLearner ? 'Start learning' : 'Continue learning'
  const actionLesson = next ?? courseLessons(course)[0]

  return (
    <section aria-label="Your climb" className="grid items-center gap-5 rounded-xl border bg-card p-5 shadow-card sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-8 sm:p-7">
      {/* Nabu holds his tablet: the tablet overlaps his hand at the lower right. */}
      <div className="relative mx-auto size-32 sm:size-40">
        <NabuPortrait className="absolute inset-0 size-full" />
        <ClayTablet mood={mood} className="absolute right-0 bottom-0 w-12 sm:w-14" />
      </div>
      <div className="min-w-0">
        <p className="text-xs font-extrabold tracking-wider text-muted-foreground uppercase">
          {allDone && !refreshing ? 'Top of the ziggurat' : isRank ? `Climbing · Rank ${band.number} of ${rankCount}` : 'Climbing · New lessons'}
        </p>
        <h2 className="mt-1 text-3xl font-semibold sm:text-4xl">{band.name}</h2>
        <progress value={done} max={total} aria-label={`Lessons finished in ${band.name}`} className="lesson-progress mt-4 block h-3 w-full" />
        <p className="mt-2 text-sm font-bold text-muted-foreground">{barText}</p>
        {hasPractised && <p className="mt-1 text-sm font-bold">{tabletWords(mood, daysAway, refreshLessons.length)}</p>}
        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3">
          <a href={courseLessonHref(course, actionLesson.id)} className="inline-flex min-h-11 items-center rounded-lg bg-action px-5 py-2 font-extrabold text-action-foreground focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-action">
            {actionLabel}<span className="sr-only">: {actionLesson.title}</span>
          </a>
          {next && (
            <p className="min-w-0 text-sm">
              <span className="block font-heading text-lg leading-tight font-semibold">{next.title}</span>
              <span className="text-muted-foreground">{refreshing ? 'Refresh to mend the tablet' : cursor ? `${cursor} of ${runLength(progress[next.id], next)} questions done` : next.duration}</span>
            </p>
          )}
        </div>
      </div>
    </section>
  )
}
