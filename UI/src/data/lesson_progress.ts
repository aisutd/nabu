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
  // The turn this was answered on (the run's cursor then). A question missed earlier comes back
  // on a later turn, and each turn starts fresh. Older saved answers have none: their turn is
  // the question's place in the lesson, which is where they were answered.
  position?: number
}
// retry: questions missed on an earlier turn, asked again after the lesson's own questions, in
// the order they were missed. `passed` is never saved: the map sets it on lessons below a rank's
// finished top lesson.
export type LessonProgress = { cursor: number; completed: boolean; attempts: Attempt[]; retry?: string[]; passed?: boolean }
export type ProgressMap = Record<string, LessonProgress>
export const progressKey = 'nabu.english-lessons.v1'
export const handwritingPassScore = 90
// A question missed on this many turns has its answer shown, and the lesson moves on.
export const missesBeforeReveal = 3
export const emptyProgress = (): LessonProgress => ({ cursor: 0, completed: false, attempts: [] })

// courseLessons: the lessons of the course being read (English unless another course is given).
export function parseProgress(raw: string | null, courseLessons: Lesson[] = lessons): ProgressMap {
  try {
    const value: unknown = JSON.parse(raw ?? '{}')
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    const output: ProgressMap = {}
    for (const lesson of courseLessons.filter((item) => item.status === 'ready')) {
      const item = (value as Record<string, unknown>)[lesson.id] as LessonProgress | undefined
      if (item && Array.isArray(item.retry) && item.retry.length > 0) {
        const run = parseRunWithRetries(item, lesson)
        if (run) output[lesson.id] = run
        continue
      }
      const longestCursor = lesson.questions.length + (lesson.removedQuestionCount ?? 0)
      if (!item || !Number.isInteger(item.cursor) || item.cursor < 0 || item.cursor > longestCursor || typeof item.completed !== 'boolean' || !Array.isArray(item.attempts)) continue
      // A run that had reached questions since removed from the end has nothing left to do.
      const reachedRemovedQuestions = Boolean(lesson.removedQuestionCount) && item.cursor >= lesson.questions.length
      const finishedBeforeExpansion = item.completed && item.cursor === lesson.previousQuestionCount
      if (!finishedBeforeExpansion && !reachedRemovedQuestions && item.completed !== (item.cursor === lesson.questions.length)) continue
      const attempts = validAttempts(item.attempts, lesson)
      if (finishedBeforeExpansion || reachedRemovedQuestions) output[lesson.id] = { cursor: lesson.questions.length, completed: true, attempts }
      else output[lesson.id] = { cursor: item.cursor, completed: item.completed, attempts }
    }
    return output
  } catch { return {} }
}

function validAttempts(saved: Attempt[], lesson: Lesson): Attempt[] {
  const knownIds = new Set([...lesson.questions.map((question) => question.id), ...Object.values(lesson.replacedQuestionIds ?? {})])
  return saved.filter((attempt) => attempt && knownIds.has(attempt.questionId) && Array.isArray(attempt.answerIds) && attempt.answerIds.every((id) => typeof id === 'string') && typeof attempt.answer === 'string' && (attempt.correct === null || typeof attempt.correct === 'boolean') && typeof attempt.skipped === 'boolean' && typeof attempt.createdAt === 'string' && (attempt.position === undefined || (Number.isInteger(attempt.position) && attempt.position >= 0)))
}

// A run with questions coming back: every one must still be in the lesson, and the cursor must
// fit the longer run. Anything else is dropped rather than guessed at.
function parseRunWithRetries(item: LessonProgress, lesson: Lesson): LessonProgress | null {
  const questionIds = new Set(lesson.questions.map((question) => question.id))
  const retry = item.retry ?? []
  if (!retry.every((id) => typeof id === 'string' && questionIds.has(id))) return null
  const total = lesson.questions.length + retry.length
  if (!Number.isInteger(item.cursor) || item.cursor < 0 || item.cursor > total || typeof item.completed !== 'boolean' || !Array.isArray(item.attempts)) return null
  if (item.completed !== (item.cursor === total)) return null
  return { cursor: item.cursor, completed: item.completed, attempts: validAttempts(item.attempts, lesson), retry: [...retry] }
}

// ---- One run through a lesson: its own questions, then the ones coming back ----

export function runLength(run: LessonProgress | undefined, lesson: Lesson): number {
  return lesson.questions.length + (run?.retry?.length ?? 0)
}

export function currentQuestion(run: LessonProgress, lesson: Lesson): Question | undefined {
  const id = [...lesson.questions.map((question) => question.id), ...(run.retry ?? [])][run.cursor]
  return lesson.questions.find((question) => question.id === id)
}

// True when the current turn is a question coming back after a miss.
export function isReturningTurn(run: LessonProgress, lesson: Lesson): boolean {
  return run.cursor >= lesson.questions.length
}

function turnOf(attempt: Attempt, lesson: Lesson): number {
  return attempt.position ?? lesson.questions.findIndex((question) => question.id === attempt.questionId)
}

export function attemptsThisTurn(run: LessonProgress, lesson: Lesson, question: Question): Attempt[] {
  return run.attempts.filter((attempt) => attempt.questionId === question.id && turnOf(attempt, lesson) === run.cursor)
}

// A real wrong answer. Nothing heard, no hand seen, or a skip isn't a miss: those are about
// the microphone or camera, so the learner can simply try again.
export function isMiss(question: Question, attempt?: Attempt | null): boolean {
  if (!attempt || attempt.skipped || attempt.questionId !== question.id || canContinueQuestion(question, attempt)) return false
  switch (question.kind) {
    case 'handwriting': return typeof attempt.handwriting?.similarity === 'number'
    case 'signing': return attempt.answer.trim() !== ''
    case 'speaking': return attempt.speaking?.match === false && Boolean(attempt.speaking.heard?.trim())
    case 'sentence-signing': return false
    default: return attempt.correct === false
  }
}

// How many turns (up to and including `throughTurn`) this question was missed on.
export function missedTurns(run: LessonProgress, lesson: Lesson, question: Question, throughTurn: number): number {
  const turns = new Set(run.attempts
    .filter((attempt) => attempt.questionId === question.id && isMiss(question, attempt))
    .map((attempt) => turnOf(attempt, lesson))
    .filter((turn) => turn <= throughTurn))
  return turns.size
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
  const expected = comparableSpeech(question.word)
  return speech?.match === true &&
    typeof speech.heard === 'string' && comparableSpeech(speech.heard) === expected &&
    typeof speech.expected === 'string' && comparableSpeech(speech.expected) === expected
}

// The speech checker hears words, not punctuation: “¿Cómo estás?” comes back as “cómo estás”.
// This makes the same comparison key it does: one form of each accented letter, one kind of
// apostrophe, punctuation trimmed from the ends of each word, lower case. Accents still count.
export function comparableSpeech(text: string): string {
  return text.normalize('NFC').replace(/[‘’ʼ]/g, '\'').split(/\s+/)
    .map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').toLowerCase())
    .filter(Boolean)
    .join(' ')
}

// Moves past the current turn once it's settled: answered right, skipped (speaking, signing and
// handwriting only), or missed. A miss comes back at the end of the run, until it has been
// missed on `missesBeforeReveal` turns; then its answer was shown and the lesson moves on.
export function advanceProgress(progress: LessonProgress, lesson: Lesson, allowSkip = false): LessonProgress {
  const question = currentQuestion(progress, lesson)
  if (!question) return progress
  const latest = attemptsThisTurn(progress, lesson, question).at(-1)
  const explicitlySkipped = allowSkip && (question.kind === 'speaking' || question.kind === 'signing' || question.kind === 'handwriting') && latest?.skipped === true
  let retry = progress.retry ?? []
  if (!explicitlySkipped && !canContinueQuestion(question, latest)) {
    if (!isMiss(question, latest)) return progress
    if (missedTurns(progress, lesson, question, progress.cursor) < missesBeforeReveal) retry = [...retry, question.id]
  }
  const total = lesson.questions.length + retry.length
  const cursor = Math.min(progress.cursor + 1, total)
  return { ...progress, cursor, completed: cursor === total, ...(retry.length ? { retry } : {}) }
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
