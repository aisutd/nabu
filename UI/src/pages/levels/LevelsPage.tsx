import { useSyncExternalStore } from 'react'
import { levelProgress, rankRange } from '../../data/cefr'
import type { LevelProgress } from '../../data/cefr'
import { courseLessonHref, courseNames, isCourseId } from '../../data/courses'
import type { CourseId } from '../../data/courses'
import { courseClaims, rankedBands } from '../../data/course_ranks'
import { readLedger } from '../../data/clay'
import useCourse from '../../hooks/use_course'
import useLessonProgress from '../../hooks/use_lesson_progress'

function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}
function getHash() { return window.location.hash }

// "#/levels/spanish" shows Spanish; plain "#/levels" shows the course chosen with the switch.
export default function LevelsPage() {
  const hash = useSyncExternalStore(subscribe, getHash)
  const chosen = useCourse()
  const fromRoute = hash.split('/')[2]
  const course = isCourseId(fromRoute) ? fromRoute : chosen
  return <CourseLevels key={course} course={course} />
}

// Words carry the status; the border style only repeats it.
const statusWords: Record<LevelProgress['status'], string> = {
  current: 'You’re here',
  done: 'Complete',
  ahead: 'Coming up',
  'not-built': 'Not built yet',
}

function CourseLevels({ course }: { course: CourseId }) {
  const { progress } = useLessonProgress(course)
  const levels = levelProgress(course, rankedBands[course], progress, courseClaims(course, readLedger().claimed))
  const built = levels.filter((level) => level.status !== 'not-built')
  const first = built[0]?.level.name
  const last = built.at(-1)?.level.name
  const reach = !first ? 'no levels yet' : first === last ? first : `${first} to ${last}`

  return (
    <div className="space-y-6 pb-6">
      <a href={courseLessonHref(course, '')} className="inline-flex min-h-11 items-center text-sm font-bold text-muted-foreground hover:text-foreground">← Back to lessons</a>
      <header>
        <p className="text-xs font-extrabold tracking-wider text-muted-foreground uppercase">{courseNames[course]}</p>
        <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">CEFR levels</h1>
        <p className="mt-2 max-w-2xl text-muted-foreground">
          The CEFR (Common European Framework of Reference) is the scale most language courses use, from first steps to fluent.
          Nabu’s {courseNames[course]} lessons cover {reach} so far.
        </p>
        {course === 'asl' && <p className="mt-2 max-w-2xl text-sm text-muted-foreground">The CEFR includes sign languages too. The ASL climb teaches the alphabet and a first phrase, which is the first step.</p>}
      </header>
      <ol className="grid gap-3" aria-label="CEFR levels, first to last">
        {levels.map((item) => <LevelCard key={item.level.id} item={item} />)}
      </ol>
    </div>
  )
}

function LevelCard({ item }: { item: LevelProgress }) {
  const { level, ranks, done, total, status } = item
  const look = status === 'current' ? 'border-2 border-primary shadow-card'
    : status === 'not-built' ? 'border-dashed' : 'shadow-card'
  return (
    <li className={`flex flex-wrap items-start gap-4 rounded-xl border bg-card p-4 sm:p-5 ${look}`} aria-current={status === 'current' ? 'step' : undefined}>
      <span className={`grid min-h-14 min-w-16 place-items-center rounded-lg border-2 px-2 font-heading text-xl font-semibold ${status === 'not-built' ? 'border-dashed text-muted-foreground' : 'border-progress-fill-edge'}`}>{level.name}</span>
      <div className="min-w-0 flex-1 basis-56">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="font-heading text-xl leading-tight font-semibold">{level.label}</h2>
          <span className={`rounded-full border px-3 py-0.5 text-xs font-extrabold ${status === 'current' ? 'border-primary bg-primary text-primary-foreground' : status === 'not-built' ? 'border-dashed text-muted-foreground' : ''}`}>
            {status === 'done' ? '✓ ' : ''}{statusWords[status]}
          </span>
        </div>
        <p className={`mt-1 text-sm ${status === 'not-built' ? 'text-muted-foreground' : ''}`}>{level.canDo}</p>
        {total > 0 && (
          <div className="mt-3">
            <p className="text-xs font-bold text-muted-foreground">{rankRange(ranks)} · {ranks.map((band) => band.name).join(', ')} · {done} of {total} lessons</p>
            <progress value={done} max={total} aria-label={`${level.name}: lessons done`} className="lesson-progress mt-2 block h-2 w-full" />
          </div>
        )}
      </div>
    </li>
  )
}
