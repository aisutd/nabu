import { useState } from 'react'
import type { Lesson } from '../../data/lessons'
import { emptyProgress } from '../../data/lesson_progress'
import type { LessonProgress } from '../../data/lesson_progress'
import { firstUnfinishedRank } from '../../data/lesson_map'
import { readLedger } from '../../data/clay'
import { isMended, readTimeAway } from '../../data/time_away'
import type { LessonProgressStore } from '../../hooks/use_lesson_progress'
import { courseNames } from '../../data/courses'
import type { CourseId } from '../../data/courses'
import LessonShell from './LessonShell'
import LessonSummary from './LessonSummary'
import type { Completion } from './LessonSummary'
import QuestionActivity from './QuestionActivity'

export default function LessonRunner({ lesson, store, course = 'english' }: { lesson: Lesson; store: LessonProgressStore; course?: CourseId }) {
  const [busy, setBusy] = useState(false)
  const [completion, setCompletion] = useState<Completion | null>(null)
  const progress = store.progress[lesson.id] ?? emptyProgress()
  const claimed = readLedger().claimed
  // Ranks, their locks and refresh lessons belong to the English climb. ASL lessons can share
  // an English lesson's ID, so they must not be judged by English ranks.
  const english = course === 'english'
  const unfinished = english ? firstUnfinishedRank(store.progress, claimed) : undefined

  function afterAdvance(run: LessonProgress) {
    if (run.completed && !progress.completed) {
      const refresh = english ? readTimeAway().refresh.find((entry) => entry.lessonId === lesson.id) : undefined
      const repaired = !!refresh && isMended(refresh, run)
      const after = english ? firstUnfinishedRank({ ...store.progress, [lesson.id]: run }, claimed) : undefined
      const rank = unfinished && after && after.number > unfinished.number ? after.name : undefined
      const cheer = lesson.questions.some(({ kind }) => kind === 'choice' || kind === 'sentence' || kind === 'text')
      setCompletion({ repaired, rank, cheer })
    }
    window.scrollTo({ top: 0, behavior: 'instant' })
  }

  if (progress.completed) return <LessonSummary lesson={lesson} progress={progress} completion={completion} unfinished={unfinished} course={course} onRestart={() => {
    setCompletion(null)
    store.restart(lesson)
  }} />

  const question = lesson.questions[progress.cursor]
  const previous = progress.attempts.filter((attempt) => attempt.questionId === question.id).at(-1)

  return <LessonShell lesson={lesson} cursor={progress.cursor} busy={busy} backHref={course === 'asl' ? '#/lesson/asl' : '#/lesson'} courseName={courseNames[course]}>
    <QuestionActivity key={`${lesson.id}:${question.id}`} question={question} previous={previous}
      onAttempt={(attempt) => store.record(lesson, attempt)}
      onAdvance={() => afterAdvance(store.advance(lesson))}
      onSkip={(attempt) => afterAdvance(store.skip(lesson, attempt))}
      onBusyChange={setBusy} />
  </LessonShell>
}
