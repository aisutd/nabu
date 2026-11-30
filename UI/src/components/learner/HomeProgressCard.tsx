import type { Lesson } from '../../data/lessons'
import { lessons } from '../../data/lessons'
import type { ProgressMap } from '../../data/lesson_progress'
import { lessonHref } from '../../data/learner_dashboard'
import { climbPosition } from '../../data/lesson_map'
import NabuPortrait from './NabuPortrait'

// Nabu's clay tablet in its "soft" (practised recently) state. Time away will add
// dried, cracked and rehydrated versions; until then this is the only one.
function ClayTablet({ className = '' }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 64 80" className={className}>
      <rect x="3" y="3" width="58" height="74" rx="10" fill="var(--kiln-2)" stroke="var(--kiln-5)" strokeWidth="3" />
      {/* Rows of wedge marks, like cuneiform pressed into wet clay. */}
      {[18, 32, 46, 60].map((y) => (
        <g key={y} fill="var(--kiln-5)">
          {[14, 26, 38, 50].slice(0, y === 60 ? 2 : 4).map((x) => <path key={x} d={`M${x - 4} ${y - 3}h8l-4 7z`} />)}
        </g>
      ))}
    </svg>
  )
}

type Props = { progress: ProgressMap; next?: Lesson }

export default function HomeProgressCard({ progress, next }: Props) {
  const position = climbPosition(progress, next?.id)
  const { band, rankCount, done, total, nextRankName, allDone } = position
  const isRank = band.number <= rankCount
  const isNewLearner = Object.keys(progress).length === 0
  const cursor = next ? progress[next.id]?.cursor ?? 0 : 0
  const barText = allDone ? 'Every lesson finished' : `${done} of ${total} lessons · ${nextRankName ? `next: ${nextRankName}` : 'the top of the ziggurat'}`
  const actionLabel = allDone ? 'Review a lesson' : isNewLearner ? 'Start learning' : 'Continue learning'
  const actionLesson = next ?? lessons[0]

  return (
    <section aria-label="Your climb" className="grid items-center gap-5 rounded-xl border bg-card p-5 shadow-card sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-8 sm:p-7">
      {/* Nabu holds his tablet: the tablet overlaps his hand at the lower right. */}
      <div className="relative mx-auto size-32 sm:size-40">
        <NabuPortrait className="absolute inset-0 size-full" />
        <ClayTablet className="absolute right-0 bottom-0 w-12 sm:w-14" />
      </div>
      <div className="min-w-0">
        <p className="text-xs font-extrabold tracking-wider text-muted-foreground uppercase">
          {allDone ? 'Top of the ziggurat' : isRank ? `Climbing · Rank ${band.number} of ${rankCount}` : 'Climbing · New lessons'}
        </p>
        <h2 className="mt-1 text-3xl font-semibold sm:text-4xl">{band.name}</h2>
        <progress value={done} max={total} aria-label={`Lessons finished in ${band.name}`} className="lesson-progress mt-4 block h-3 w-full" />
        <p className="mt-2 text-sm font-bold text-muted-foreground">{barText}</p>
        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3">
          <a href={lessonHref(actionLesson.id)} className="inline-flex min-h-11 items-center rounded-lg bg-action px-5 py-2 font-extrabold text-action-foreground focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-action">
            {actionLabel}<span className="sr-only">: {actionLesson.title}</span>
          </a>
          {next && (
            <p className="min-w-0 text-sm">
              <span className="block font-heading text-lg leading-tight font-semibold">{next.title}</span>
              <span className="text-muted-foreground">{cursor ? `${cursor} of ${next.questions.length} questions done` : next.duration}</span>
            </p>
          )}
        </div>
      </div>
    </section>
  )
}
