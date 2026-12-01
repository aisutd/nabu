import { activityStatus, aslActivityOf, courseLessonHref, lessonStatus } from './courses'
import type { ActivityStatus, AslAvailability } from './courses'
import type { Lesson } from './lessons'
import type { ProgressMap } from './lesson_progress'

// The ASL course is built from the backend's exercise catalog (GET /asl-api/exercises):
//   { units: [{ title, questions: [{ id, exercise_id, prompt, kind, model_supports_targets }] }] }
// A question's `id` never changes, so progress is saved by it, never by its position: the
// catalog can be reordered or grow without moving anyone's progress. Several questions may
// share one `exercise_id` (the same check used in different places); that is expected.

export type CatalogKind = 'fingerspelling' | 'word-signing'
export type CatalogQuestion = { id: string; exerciseId: string; prompt: string; kind: CatalogKind; modelSupportsTargets: boolean }
export type CatalogUnit = { title: string; questions: CatalogQuestion[] }

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function parseQuestion(value: unknown): CatalogQuestion | null {
  if (!isRecord(value)) return null
  const { id, exercise_id: exerciseId, prompt, kind, model_supports_targets: supports } = value
  if (typeof id !== 'string' || !id.trim() || typeof exerciseId !== 'string' || !exerciseId.trim()) return null
  if (typeof prompt !== 'string' || !prompt.trim()) return null
  if (kind !== 'fingerspelling' && kind !== 'word-signing') return null
  // Anything but an explicit true counts as "the model can't check this", so nothing is credited by mistake.
  return { id, exerciseId, prompt: prompt.trim(), kind, modelSupportsTargets: supports === true }
}

// Returns null when the reply isn't a catalog at all. Broken questions are skipped, and a
// question ID seen earlier in the catalog is skipped too, so one ID always means one item.
export function parseCatalog(value: unknown): CatalogUnit[] | null {
  if (!isRecord(value) || !Array.isArray(value.units)) return null
  const seenIds = new Set<string>()
  const units: CatalogUnit[] = []
  for (const rawUnit of value.units) {
    if (!isRecord(rawUnit) || typeof rawUnit.title !== 'string' || !Array.isArray(rawUnit.questions)) continue
    const questions: CatalogQuestion[] = []
    for (const rawQuestion of rawUnit.questions) {
      const question = parseQuestion(rawQuestion)
      if (!question || seenIds.has(question.id)) continue
      seenIds.add(question.id)
      questions.push(question)
    }
    const title = rawUnit.title.trim()
    if (title && questions.length) units.push({ title, questions })
  }
  return units
}

// ---- Practice progress: one record per finished catalog question ----

// Kept apart from the lesson progress (nabu.asl-lessons.v1), which only knows the fixed
// lessons and drops anything else when it saves.
export const practiceProgressKey = 'nabu.asl-practice.v1'
export type PracticeRecord = { firstDoneAt: string; lastDoneAt: string }
export type PracticeProgress = Record<string, PracticeRecord>

// Time away reads these dates, so a damaged one is dropped rather than read as a day.
function isDateText(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value))
}

// Records for questions the catalog no longer lists are kept, so they come back if the question does.
export function parsePracticeProgress(raw: string | null): PracticeProgress {
  try {
    const value: unknown = JSON.parse(raw ?? '{}')
    if (!isRecord(value)) return {}
    const output: PracticeProgress = {}
    for (const [questionId, record] of Object.entries(value)) {
      if (isRecord(record) && isDateText(record.firstDoneAt) && isDateText(record.lastDoneAt)) {
        output[questionId] = { firstDoneAt: record.firstDoneAt, lastDoneAt: record.lastDoneAt }
      }
    }
    return output
  } catch {
    return {}
  }
}

// Only called after the backend graded a submitted draft "complete".
export function recordPracticeDone(progress: PracticeProgress, questionId: string, now: Date): PracticeProgress {
  const at = now.toISOString()
  const firstDoneAt = progress[questionId]?.firstDoneAt ?? at
  return { ...progress, [questionId]: { firstDoneAt, lastDoneAt: at } }
}

export function readPracticeProgress(): PracticeProgress {
  try { return parsePracticeProgress(localStorage.getItem(practiceProgressKey)) } catch { return {} }
}

export function savePracticeProgress(progress: PracticeProgress): boolean {
  try {
    localStorage.setItem(practiceProgressKey, JSON.stringify(progress))
    return true
  } catch {
    return false
  }
}

// Clay is keyed by ID; the prefix keeps a question ID from ever matching a lesson ID.
export function practiceClayId(questionId: string): string {
  return `asl-practice:${questionId}`
}

// ---- Addresses: "#/lesson/asl/practice/<question id>" ----

const practiceRoutePrefix = 'practice/'

export function practiceHref(questionId: string): string {
  return courseLessonHref('asl', `${practiceRoutePrefix}${encodeURIComponent(questionId)}`)
}

// Takes the lesson part of an ASL address; returns the question ID, or null for an ordinary lesson.
export function parsePracticeId(lessonId: string): string | null {
  if (!lessonId.startsWith(practiceRoutePrefix)) return null
  try {
    const questionId = decodeURIComponent(lessonId.slice(practiceRoutePrefix.length))
    return questionId || null
  } catch {
    return null
  }
}

// ---- The course: catalog units with the original lessons placed among them ----

export type AslItem =
  | { type: 'lesson'; key: string; lesson: Lesson }
  | { type: 'practice'; key: string; question: CatalogQuestion }
export type AslUnit = { key: string; title: string; fromCatalog: boolean; items: AslItem[] }

// Each original lesson joins the first catalog unit whose title fits its topic, as a warm-up.
// Whole words only (\b), so "day" doesn't match "birthday". The current catalog's units are
// Greetings, Names, Requests, Celebrations and Mixed review: "Sign it" is the first letter
// lesson, so it opens Greetings; DAY, MAP and TEA have no unit of their own and go to the
// review unit. Only when no unit fits at all do lessons get a "More practice" unit at the end,
// so nothing that existed before disappears.
const lessonTopics: Record<string, RegExp> = {
  'sign-it': /\b(greet\w*|hello|foundations?|first|basics?|start)\b/i,
  'fingerspell-maya': /\b(introduc\w*|names?)\b/i,
  'fingerspell-cup': /\b(requests?|ask\w*|objects?)\b/i,
  'fingerspell-day': /\b(day|days|routines?|daily)\b/i,
  'fingerspell-map': /\b(directions?|way|places?)\b/i,
  'fingerspell-tea': /\b(caf[eé]|order\w*|food|drinks?)\b/i,
  'asl-happy-birthday': /\b(birthdays?|celebrat\w*|wishes)\b/i,
  'asl-watch-requests': /\b(requests?|ask\w*|objects?)\b/i,
}
const reviewUnitTitle = /\b(review|mixed)\b/i

export const moreLessonsTitle = 'More practice'
export const offlineUnitTitles = { letters: 'Letter lessons', signing: 'Watch and sign' }

function lessonItem(lesson: Lesson): AslItem {
  return { type: 'lesson', key: `lesson:${lesson.id}`, lesson }
}

function practiceItem(question: CatalogQuestion): AslItem {
  return { type: 'practice', key: `practice:${question.id}`, question }
}

// Used when the catalog can't be loaded: the original activities, still fully usable.
function offlineCourse(lessons: Lesson[]): AslUnit[] {
  const letters = lessons.filter((lesson) => aslActivityOf(lesson) === 'fingerspelling')
  const signing = lessons.filter((lesson) => aslActivityOf(lesson) !== 'fingerspelling')
  return [
    { key: 'offline:letters', title: offlineUnitTitles.letters, fromCatalog: false, items: letters.map(lessonItem) },
    { key: 'offline:signing', title: offlineUnitTitles.signing, fromCatalog: false, items: signing.map(lessonItem) },
  ].filter((unit) => unit.items.length > 0)
}

// The step an item belongs to inside its unit: letters, whole words, then recognizing a sign
// by watching it before producing it yourself.
export type FlowStepId = 'letters' | 'words' | 'watch' | 'signs'
export const flowStepNames: Record<FlowStepId, string> = {
  letters: 'Warm up letter by letter',
  words: 'Fingerspell whole words',
  watch: 'Watch and recognize the signs',
  signs: 'Sign the words',
}
const flowStepOrder: FlowStepId[] = ['letters', 'words', 'watch', 'signs']
const lessonSteps = { fingerspelling: 'letters', watching: 'watch', sentence: 'signs' } as const

export function flowStepOf(item: AslItem): FlowStepId {
  if (item.type === 'lesson') return lessonSteps[aslActivityOf(item.lesson)]
  return item.question.kind === 'word-signing' ? 'signs' : 'words'
}

export type FlowStep = { id: FlowStepId; name: string; items: AslItem[] }

// Steps with nothing in them are left out. Within a step, items keep the catalog's order.
export function unitSteps(unit: AslUnit): FlowStep[] {
  return flowStepOrder
    .map((id) => ({ id, name: flowStepNames[id], items: unit.items.filter((item) => flowStepOf(item) === id) }))
    .filter((step) => step.items.length > 0)
}

// The order learners meet items in: unit by unit, step by step.
function inStepOrder(items: AslItem[]): AslItem[] {
  return flowStepOrder.flatMap((id) => items.filter((item) => flowStepOf(item) === id))
}

// catalog: null when it couldn't be loaded (or listed nothing usable); lessons: the original ASL lessons.
export function buildAslCourse(catalog: CatalogUnit[] | null, lessons: Lesson[]): AslUnit[] {
  if (!catalog || catalog.length === 0) return offlineCourse(lessons)
  const placed = new Set<string>()
  const warmUpsByUnit = catalog.map((unit) => lessons.filter((lesson) => {
    if (placed.has(lesson.id) || !lessonTopics[lesson.id]?.test(unit.title)) return false
    placed.add(lesson.id)
    return true
  }))
  const leftOver = lessons.filter((lesson) => !placed.has(lesson.id))
  // The last review unit takes the lessons no topic claimed, so they stay inside the course.
  const reviewIndex = catalog.findLastIndex((unit) => reviewUnitTitle.test(unit.title))
  if (reviewIndex >= 0) warmUpsByUnit[reviewIndex].push(...leftOver)
  const units: AslUnit[] = catalog.map((unit, index) => {
    const items = inStepOrder([...warmUpsByUnit[index].map(lessonItem), ...unit.questions.map(practiceItem)])
    return { key: `unit:${index}:${unit.title}`, title: unit.title, fromCatalog: true, items }
  })
  if (reviewIndex < 0 && leftOver.length) {
    units.push({ key: 'unit:more', title: moreLessonsTitle, fromCatalog: false, items: inStepOrder(leftOver.map(lessonItem)) })
  }
  return units
}

export function isRequestsUnit(unit: AslUnit): boolean {
  return /\brequests?\b/i.test(unit.title)
}

export function unitOfItem(units: AslUnit[], key: string): AslUnit | undefined {
  return units.find((unit) => unit.items.some((item) => item.key === key))
}

export function findPractice(units: AslUnit[], questionId: string): { unit: AslUnit; question: CatalogQuestion } | undefined {
  for (const unit of units) {
    for (const item of unit.items) {
      if (item.type === 'practice' && item.question.id === questionId) return { unit, question: item.question }
    }
  }
  return undefined
}

// ---- Status of one item ----

export type ItemChecks = {
  lessonRuns: ProgressMap
  practice: PracticeProgress
  known: AslAvailability
}

export function itemTitle(item: AslItem): string {
  return item.type === 'lesson' ? item.lesson.title : item.question.prompt
}

export function itemHref(item: AslItem): string {
  return item.type === 'lesson' ? courseLessonHref('asl', item.lesson.id) : practiceHref(item.question.id)
}

export function itemDone(item: AslItem, checks: ItemChecks): boolean {
  return item.type === 'lesson' ? checks.lessonRuns[item.lesson.id]?.completed === true : Boolean(checks.practice[item.question.id])
}

// Only lessons can be half done; a practice item is one verified try.
export function itemStarted(item: AslItem, checks: ItemChecks): boolean {
  if (item.type !== 'lesson') return false
  const run = checks.lessonRuns[item.lesson.id]
  return Boolean(run) && !run?.completed
}

// The model can't check a question it doesn't support, so it's never startable: no try, no credit.
export function practiceStatus(question: CatalogQuestion, known: AslAvailability): ActivityStatus {
  if (!question.modelSupportsTargets) {
    return question.kind === 'word-signing'
      ? { usable: 'no', label: 'Not available yet: no sign model for these words' }
      : { usable: 'no', label: 'Not available yet: the letter model can’t check this' }
  }
  return activityStatus(question.kind === 'word-signing' ? 'sentence' : 'fingerspelling', known)
}

export function itemStatus(item: AslItem, known: AslAvailability): ActivityStatus {
  return item.type === 'lesson' ? lessonStatus(item.lesson, known) : practiceStatus(item.question, known)
}

// Next item for Continue: a lesson already started comes first, then the first unfinished
// item that isn't known to be unavailable, then (so nothing hides) the first unfinished one.
export function nextAslItem(units: AslUnit[], checks: ItemChecks): AslItem | undefined {
  const all = units.flatMap((unit) => unit.items)
  const unfinished = all.filter((item) => !itemDone(item, checks))
  const usable = unfinished.filter((item) => itemStatus(item, checks.known).usable !== 'no')
  return usable.find((item) => itemStarted(item, checks)) ?? usable[0] ?? unfinished[0]
}

// After finishing one item: the next unfinished, usable item after it in the course.
export function itemAfter(units: AslUnit[], key: string, checks: ItemChecks): AslItem | undefined {
  const all = units.flatMap((unit) => unit.items)
  const position = all.findIndex((item) => item.key === key)
  return all.slice(position + 1).find((item) => !itemDone(item, checks) && itemStatus(item, checks.known).usable !== 'no')
}

export function courseCounts(units: AslUnit[], checks: ItemChecks): { done: number; total: number } {
  const all = units.flatMap((unit) => unit.items)
  return { done: all.filter((item) => itemDone(item, checks)).length, total: all.length }
}
