import { useEffect } from 'react'
import type { ProgressMap } from '../../data/lesson_progress'
import type { Lesson } from '../../data/lessons'
import { activityStatus, aslActivityOf, courseLessonHref, courseLessons, nextAvailableAslLesson } from '../../data/courses'
import type { ActivityStatus, AslAvailability } from '../../data/courses'
import { tileStatus } from '../../data/lesson_map'
import useAslAvailability, { checkAslService } from '../../hooks/use_asl_availability'
import CourseSwitch from '../learner/CourseSwitch'

const activityNames = { fingerspelling: 'Fingerspelling', sentence: 'Sentence signing' }
const actionWords = { start: 'Start', resume: 'Resume', completed: 'Review', preview: 'Preview' }

export function AvailabilityBadge({ status }: { status: ActivityStatus }) {
  // Words carry the meaning; the border style only repeats it.
  const look = status.usable === 'no' ? 'border-warning bg-warning/15' : status.usable === 'yes' ? 'border-success bg-success/15' : 'border-dashed bg-card'
  return <span className={`inline-block rounded-full border px-3 py-1 text-xs font-extrabold ${look}`}>{status.label}</span>
}

function ActivityRow({ lesson, progress, known, isNext }: { lesson: Lesson; progress: ProgressMap; known: AslAvailability; isNext: boolean }) {
  const activity = aslActivityOf(lesson)
  const run = tileStatus(lesson, progress[lesson.id])
  const availability = activityStatus(activity, known)
  return (
    <li className={`flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border bg-card p-4 shadow-card sm:p-5 ${isNext ? 'border-action ring-4 ring-action/20' : ''}`}>
      <div className="min-w-0 basis-full sm:basis-auto sm:flex-1">
        <p className="text-xs font-extrabold tracking-wider text-muted-foreground uppercase">{isNext ? 'Next up · ' : ''}{activityNames[activity]}</p>
        <h2 className="mt-1 font-heading text-xl font-semibold">{lesson.title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{lesson.description}</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-sm font-bold">{run.kind === 'completed' ? 'Completed' : run.kind === 'resume' ? run.label.replace('Resume · ', 'In progress · ') : 'Not started'}</span>
          <AvailabilityBadge status={availability} />
        </div>
      </div>
      <a href={courseLessonHref('asl', lesson.id)} className="inline-flex min-h-11 items-center rounded-lg bg-action px-5 py-2 font-extrabold text-action-foreground">
        {actionWords[run.kind]}<span className="sr-only">: {lesson.title}</span>
      </a>
    </li>
  )
}

export default function AslActivityList({ progress }: { progress: ProgressMap }) {
  const known = useAslAvailability()
  const lessons = courseLessons('asl')
  const next = nextAvailableAslLesson(progress, known)
  const done = lessons.filter((lesson) => progress[lesson.id]?.completed).length

  // Ask once per visit whether the ASL service answers, so a stopped service is said plainly.
  useEffect(() => { void checkAslService() }, [])

  return (
    <div className="space-y-6 pb-6">
      <header className="space-y-4">
        <CourseSwitch shown="asl" opensList />
        <div>
          <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">ASL lessons</h1>
          <p className="mt-2 text-muted-foreground">Fingerspell letters and sign whole words with the camera. {done} of {lessons.length} done.</p>
        </div>
      </header>
      {known.service === 'down' && (
        <p role="status" className="rounded-lg border border-warning bg-warning/15 p-4 text-sm font-semibold">The ASL service isn’t running, so camera activities can’t start right now. Your progress is safe.</p>
      )}
      <ol className="grid gap-4">
        {lessons.map((lesson) => <ActivityRow key={lesson.id} lesson={lesson} progress={progress} known={known} isNext={lesson.id === next?.id} />)}
      </ol>
    </div>
  )
}
