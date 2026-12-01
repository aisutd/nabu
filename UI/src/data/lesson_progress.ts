import { lessons } from './lessons'
import type { Lesson, Question } from './lessons'
import type { SpeakingResult } from '../api/speaking'
import type { NeuralResult } from '../api/pronounciation'

export type Attempt = {
  questionId: string
  answerIds: string[]
  answer: string
  correct: boolean | null
  skipped: boolean
  createdAt: string
  handwriting?: { similarity: number }
  speaking?: {
    recordingId: string
    heard: string | null
    expected: string | null
    match: boolean | null
    hasResult: boolean
    checks: SpeakingResult['checks']
    neural?: NeuralResult
  }
}
// `passed` is never saved: the map sets it on lessons below a rank's finished top lesson.
export type LessonProgress = { cursor: number; completed: boolean; attempts: Attempt[]; passed?: boolean }
export type ProgressMap = Record<string, LessonProgress>
export const progressKey = 'nabu.english-lessons.v1'
export const handwritingPassScore = 90
export const emptyProgress = (): LessonProgress => ({ cursor: 0, completed: false, attempts: [] })

// courseLessons: the lessons of the course being read (English unless another course is given).
export function parseProgress(raw: string | null, courseLessons: Lesson[] = lessons): ProgressMap {
  try {
    const value: unknown = JSON.parse(raw ?? '{}')
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    const output: ProgressMap = {}
    for (const lesson of courseLessons.filter((item) => item.status === 'ready')) {
      const item = (value as Record<string, unknown>)[lesson.id] as LessonProgress | undefined
      if (!item || !Number.isInteger(item.cursor) || item.cursor < 0 || item.cursor > lesson.questions.length || typeof item.completed !== 'boolean' || !Array.isArray(item.attempts)) continue
      const finishedBeforeExpansion = item.completed && item.cursor === lesson.previousQuestionCount
      if (!finishedBeforeExpansion && item.completed !== (item.cursor === lesson.questions.length)) continue
      const knownIds = new Set([...lesson.questions.map((question) => question.id), ...Object.values(lesson.replacedQuestionIds ?? {})])
      const attempts = item.attempts.filter((attempt) => attempt && knownIds.has(attempt.questionId) && Array.isArray(attempt.answerIds) && attempt.answerIds.every((id) => typeof id === 'string') && typeof attempt.answer === 'string' && (attempt.correct === null || typeof attempt.correct === 'boolean') && typeof attempt.skipped === 'boolean' && typeof attempt.createdAt === 'string')
      output[lesson.id] = { cursor: finishedBeforeExpansion ? lesson.questions.length : item.cursor, completed: item.completed, attempts }
    }
    return output
  } catch { return {} }
}

export function canContinueQuestion(question: Question, attempt?: Attempt | null): boolean {
  if (!attempt || attempt.skipped || attempt.questionId !== question.id) return false
  if (question.kind === 'handwriting') {
    const score = attempt.handwriting?.similarity
    return typeof score === 'number' && score >= handwritingPassScore && score <= 100 && attempt.answer === question.letter
  }
  if (question.kind === 'signing') return attempt.correct === true && attempt.answer === question.letter
  if (question.kind !== 'speaking') return attempt.correct === true
  const speech = attempt.speaking
  const expected = question.word.trim().toLowerCase()
  return speech?.match === true &&
    typeof speech.heard === 'string' && speech.heard.trim().toLowerCase() === expected &&
    typeof speech.expected === 'string' && speech.expected.trim().toLowerCase() === expected
}

export function advanceProgress(progress: LessonProgress, lesson: Lesson, allowSkip = false): LessonProgress {
  const question = lesson.questions[progress.cursor]
  const latest = progress.attempts.filter((attempt) => attempt.questionId === question?.id).at(-1)
  if (!question) return progress
  const explicitlySkipped = allowSkip && (question.kind === 'speaking' || question.kind === 'signing' || question.kind === 'handwriting') && latest?.skipped === true
  if (!explicitlySkipped && !canContinueQuestion(question, latest)) return progress
  const cursor = Math.min(progress.cursor + 1, lesson.questions.length)
  return { ...progress, cursor, completed: cursor === lesson.questions.length }
}

export function lessonSummary(progress: LessonProgress, lesson: Lesson) {
  const latest = lesson.questions.map((question) => {
    const oldId = lesson.replacedQuestionIds?.[question.id]
    return progress.attempts.findLast((attempt) => attempt.questionId === question.id || attempt.questionId === oldId)
  })
  return {
    attempts: progress.attempts.filter((attempt) => !attempt.skipped).length,
    reviewed: latest.filter((attempt) => attempt && !attempt.skipped).length,
    skipped: latest.filter((attempt) => attempt?.skipped).length,
  }
}
