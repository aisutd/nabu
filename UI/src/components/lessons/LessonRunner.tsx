import { useState } from 'react'
import type { Lesson } from '../../data/lessons'
import { attemptsThisTurn, currentQuestion, emptyProgress, isReturningTurn, missedTurns, runLength } from '../../data/lesson_progress'
import type { LessonProgress } from '../../data/lesson_progress'
import { firstUnfinishedRank } from '../../data/lesson_map'
import { courseClaims, rankedBands } from '../../data/course_ranks'
import { readLedger } from '../../data/clay'
import { isMended, readTimeAway } from '../../data/time_away'
import type { LessonProgressStore } from '../../hooks/use_lesson_progress'
import { courseLessonHref, courseNames } from '../../data/courses'
import type { CourseId } from '../../data/courses'
import LessonShell from './LessonShell'
import LessonSummary from './LessonSummary'
import type { Completion } from './LessonSummary'
import QuestionActivity from './QuestionActivity'

export default function LessonRunner({ lesson, store, course = 'english' }: { lesson: Lesson; store: LessonProgressStore; course?: CourseId }) {
  const [busy, setBusy] = useState(false)
  const [completion, setCompletion] = useState<Completion | null>(null)
  const progress = store.progress[lesson.id] ?? emptyProgress()
  const claimed = courseClaims(course, readLedger().claimed)
  const english = course === 'english'
  const bands = rankedBands[course]
  const unfinished = firstUnfinishedRank(store.progress, claimed, bands)

  function afterAdvance(run: LessonProgress) {
    if (run.completed && !progress.completed) {
      const refresh = english ? readTimeAway().refresh.find((entry) => entry.lessonId === lesson.id) : undefined
      const repaired = !!refresh && isMended(refresh, run)
      const after = firstUnfinishedRank({ ...store.progress, [lesson.id]: run }, claimed, bands)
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

  const question = currentQuestion(progress, lesson)
  if (!question) return null
  const turn = progress.cursor
  const previous = attemptsThisTurn(progress, lesson, question).at(-1)

  // Keyed by turn as well, so a question coming back starts fresh.
  return <LessonShell lesson={lesson} cursor={turn} total={runLength(progress, lesson)} busy={busy} backHref={courseLessonHref(course, '')} courseName={courseNames[course]}>
    <QuestionActivity key={`${lesson.id}:${question.id}:${turn}`} question={question} previous={previous}
      missedBefore={missedTurns(progress, lesson, question, turn - 1)} returning={isReturningTurn(progress, lesson)}
      onAttempt={(attempt) => store.record(lesson, { ...attempt, position: turn })}
      onAdvance={() => afterAdvance(store.advance(lesson))}
      onSkip={(attempt) => afterAdvance(store.skip(lesson, { ...attempt, position: turn }))}
      onBusyChange={setBusy} />
  </LessonShell>
}
