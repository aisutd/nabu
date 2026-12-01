import type { ProgressMap } from './lesson_progress'
import type { CourseId } from './courses'

// Clay balls are the currency the shop will spend; water is progress only. Clay lives apart
// from lesson progress because "Practice again" wipes a lesson's run: counting clay from
// progress would take it back.
export const clayKey = 'nabu.clay.v1'
// Fired in this tab when the balance changes (other tabs get the browser's own storage event).
export const clayChangedEvent = 'nabu.clay.v1'
export const ballsPerLesson = 10

// claimed: which lessons have already paid out, and when. spent: what the shop has used (0 until it exists).
// backfilled: lessons finished before clay existed were credited once, quietly.
export type ClayLedger = { claimed: Record<string, string>; spent: number; backfilled: boolean }

export function emptyLedger(): ClayLedger {
  return { claimed: {}, spent: 0, backfilled: false }
}

export function parseLedger(raw: string | null): ClayLedger {
  try {
    const value = JSON.parse(raw ?? '{}') as Partial<ClayLedger> | null
    if (!value || typeof value !== 'object' || Array.isArray(value)) return emptyLedger()
    const claimed: Record<string, string> = {}
    if (value.claimed && typeof value.claimed === 'object' && !Array.isArray(value.claimed)) {
      for (const [lessonId, date] of Object.entries(value.claimed)) {
        if (typeof date === 'string') claimed[lessonId] = date
      }
    }
    const spent = Number.isInteger(value.spent) && (value.spent as number) > 0 ? (value.spent as number) : 0
    return { claimed, spent, backfilled: value.backfilled === true }
  } catch {
    return emptyLedger()
  }
}

export function clayBalance(ledger: ClayLedger): number {
  return Math.max(0, Object.keys(ledger.claimed).length * ballsPerLesson - ledger.spent)
}

// Claiming a lesson twice pays nothing, so a refresh, a replay or a second tab can't double-pay.
export function claimLesson(ledger: ClayLedger, lessonId: string, now: Date, course: CourseId = 'english'): { ledger: ClayLedger; earned: number } {
  if (course === 'spanish' || course === 'french') {
    const key = `${course}:${lessonId}`
    if (ledger.claimed[key]) return { ledger, earned: 0 }
    return { ledger: { ...ledger, claimed: { ...ledger.claimed, [key]: now.toISOString() } }, earned: ballsPerLesson }
  }
  if (ledger.claimed[lessonId]) return { ledger, earned: 0 }
  // An ASL-first award pays once. Only an English finish counts toward English rank access.
  const aslKey = `asl:${lessonId}`
  const previous = ledger.claimed[aslKey]
  if (previous && course === 'asl') return { ledger, earned: 0 }
  const claimed = { ...ledger.claimed, [course === 'asl' ? aslKey : lessonId]: previous ?? now.toISOString() }
  if (previous) delete claimed[aslKey]
  return { ledger: { ...ledger, claimed }, earned: previous ? 0 : ballsPerLesson }
}

// Jumping ahead pays each passed lesson once, as if it had been finished. Lessons that
// already paid are skipped, so this is safe to run after every English finish.
export function claimPassedLessons(ledger: ClayLedger, lessonIds: string[], now: Date, course: CourseId = 'english'): { ledger: ClayLedger; earned: number; count: number } {
  let current = ledger
  let earned = 0
  let count = 0
  for (const lessonId of lessonIds) {
    const result = claimLesson(current, lessonId, now, course)
    current = result.ledger
    earned += result.earned
    if (result.earned > 0) count += 1
  }
  return { ledger: current, earned, count }
}

// Runs once per device: lessons finished before clay existed pay out without any animation.
export function backfillFinishedLessons(ledger: ClayLedger, progress: ProgressMap, now: Date): ClayLedger {
  if (ledger.backfilled) return ledger
  const claimed = { ...ledger.claimed }
  for (const [lessonId, state] of Object.entries(progress)) {
    if (state.completed && !claimed[lessonId]) {
      const aslKey = `asl:${lessonId}`
      claimed[lessonId] = claimed[aslKey] ?? now.toISOString()
      delete claimed[aslKey]
    }
  }
  return { ...ledger, claimed, backfilled: true }
}

// ---- Storage (blocked storage means clay can't be saved, never a crash) ----

export function readLedger(): ClayLedger {
  try { return parseLedger(localStorage.getItem(clayKey)) } catch { return emptyLedger() }
}

export function saveLedger(ledger: ClayLedger): boolean {
  try {
    localStorage.setItem(clayKey, JSON.stringify(ledger))
    return true
  } catch {
    return false
  }
}

// Kept separate from saving so the summary can update the counter when the clay balls land, not before.
export function announceClayChange() {
  window.dispatchEvent(new Event(clayChangedEvent))
}
