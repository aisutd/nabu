import { useState } from 'react'
import type { Lesson } from '../../data/lessons'
import { emptyProgress } from '../../data/lesson_progress'
import type { LessonProgress } from '../../data/lesson_progress'
import { climbPosition } from '../../data/lesson_map'
import { readLedger } from '../../data/clay'
import { isMended, readTimeAway } from '../../data/time_away'
import type { LessonProgressStore } from '../../hooks/use_lesson_progress'
import LessonShell from './LessonShell'
import LessonSummary from './LessonSummary'
import type { Completion } from './LessonSummary'
import QuestionActivity from './QuestionActivity'

export default function LessonRunner({ lesson, store }: { lesson: Lesson; store: LessonProgressStore }) {
  const [busy, setBusy] = useState(false)
  const [completion, setCompletion] = useState<Completion | null>(null)
  const progress = store.progress[lesson.id] ?? emptyProgress()

  function afterAdvance(run: LessonProgress) {
    if (run.completed && !progress.completed) {
      const refresh = readTimeAway().refresh.find((entry) => entry.lessonId === lesson.id)
      const repaired = !!refresh && isMended(refresh, run)
      const before = climbPosition(store.progress)
      const after = climbPosition({ ...store.progress, [lesson.id]: run })
      const firstFinish = !readLedger().claimed[lesson.id]
      const rank = firstFinish && !after.allDone && after.band.number > before.band.number ? after.band.name : undefined
      setCompletion({ repaired, rank })
    }
    window.scrollTo({ top: 0, behavior: 'instant' })
  }

  if (progress.completed) return <LessonSummary lesson={lesson} progress={progress} completion={completion} onRestart={() => {
    setCompletion(null)
    store.restart(lesson)
  }} />
  const question = lesson.questions[progress.cursor]
  const previous = progress.attempts.filter((attempt) => attempt.questionId === question.id).at(-1)

  return <LessonShell lesson={lesson} cursor={progress.cursor} busy={busy}>
    <QuestionActivity key={`${lesson.id}:${question.id}`} question={question} previous={previous}
      onAttempt={(attempt) => store.record(lesson, attempt)}
      onAdvance={() => afterAdvance(store.advance(lesson))}
      onSkip={(attempt) => afterAdvance(store.skip(lesson, attempt))}
      onBusyChange={setBusy} />
  </LessonShell>
}
