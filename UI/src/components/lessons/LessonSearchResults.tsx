import type { ProgressMap } from '../../data/lesson_progress'
import { lessonHref } from '../../data/learner_dashboard'
import { firstUnfinishedRank, rankPrerequisite, tileStatus } from '../../data/lesson_map'
import { readLedger } from '../../data/clay'
import type { MapLesson } from '../../data/lesson_map'

type Props = { results: MapLesson[]; progress: ProgressMap }

export default function LessonSearchResults({ results, progress }: Props) {
  if (!results.length) return null
  const unfinished = firstUnfinishedRank(progress, readLedger().claimed)
  return (
    <ol aria-label="Matching lessons" className="divide-y overflow-hidden rounded-xl border bg-card shadow-card">
      {results.map(({ lesson, unit }) => {
        const status = tileStatus(lesson, progress[lesson.id])
        const prerequisite = rankPrerequisite(lesson.id, unfinished)
        const row = 'flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 sm:px-5'
        const details = <>
          <span className="min-w-0 flex-1">
            <span className="block font-heading text-lg leading-tight font-semibold">{lesson.title}</span>
            <span className="mt-1 block text-sm text-muted-foreground">Unit {unit.number} · {unit.title} · {lesson.category}</span>
          </span>
          {prerequisite
            ? <span className="text-sm font-bold text-muted-foreground">Locked · Complete {prerequisite.name}</span>
            : <span className={`text-sm font-extrabold ${status.kind === 'completed' ? 'text-foreground' : 'text-action'}`}>{status.label}</span>}
        </>
        return (
          <li key={lesson.id}>
            {prerequisite ? <div className={row}>{details}</div> : (
              <a href={lessonHref(lesson.id)} className={`${row} hover:bg-secondary focus-visible:outline-4 focus-visible:-outline-offset-4 focus-visible:outline-action`}>{details}</a>
            )}
          </li>
        )
      })}
    </ol>
  )
}
