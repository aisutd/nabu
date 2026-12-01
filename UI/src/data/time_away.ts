// Time away: Nabu's clay tablet shows how long since the learner last practised.
// Brand rules: no penalty for 3 days (the tablet just dries); every 7 days away costs one
// level; clay is never taken; time away shows on the tablet, never on lesson tiles.
export const timeAwayKey = 'nabu.time-away.v1'
export const driedAfterDays = 3
export const daysPerLevel = 7

export type TabletMood = 'soft' | 'dried' | 'cracked' | 'rehydrated'
export type AwayMood = 'dried' | 'cracked'

// A lost level is one finished lesson to refresh. It's mended once the lesson is finished
// again after this date, so the lesson's own tile and clay never change.
export type RefreshEntry = { lessonId: string; addedAt: string }
// absenceFrom: the last practice day before the absence being handled, so each absence is
// counted once. seenMood: the worst "oh no" screen already shown for that absence.
// bucketsUsed: water buckets from the shop that covered a week of this absence instead of a
// lesson going on the refresh list.
export type TimeAwayState = { refresh: RefreshEntry[]; absenceFrom: string | null; levelsApplied: number; seenMood: AwayMood | null; bucketsUsed: number }
type LessonRun = { completed: boolean; attempts: { createdAt: string }[] }

export function emptyTimeAway(): TimeAwayState {
  return { refresh: [], absenceFrom: null, levelsApplied: 0, seenMood: null, bucketsUsed: 0 }
}

function wholeCount(value: unknown): number {
  return Number.isInteger(value) && (value as number) > 0 ? (value as number) : 0
}

export function parseTimeAway(raw: string | null): TimeAwayState {
  try {
    const value = JSON.parse(raw ?? '{}') as Partial<TimeAwayState> | null
    if (!value || typeof value !== 'object' || Array.isArray(value)) return emptyTimeAway()
    const refresh = Array.isArray(value.refresh)
      ? value.refresh.filter((entry) => entry && typeof entry.lessonId === 'string' && typeof entry.addedAt === 'string')
      : []
    return {
      refresh,
      absenceFrom: typeof value.absenceFrom === 'string' ? value.absenceFrom : null,
      levelsApplied: wholeCount(value.levelsApplied),
      seenMood: value.seenMood === 'dried' || value.seenMood === 'cracked' ? value.seenMood : null,
      bucketsUsed: wholeCount(value.bucketsUsed),
    }
  } catch {
    return emptyTimeAway()
  }
}

// ---- Days ----

// Days are local calendar days ("2026-11-30"), the same keys the rest of the app uses.
export function localDay(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

export function daysBetween(fromDay: string, toDay: string): number {
  const from = new Date(`${fromDay}T00:00:00`)
  const to = new Date(`${toDay}T00:00:00`)
  // Rounding absorbs the hour lost or gained when clocks change.
  return Math.round((to.getTime() - from.getTime()) / 86_400_000)
}

// The most recent day with any practice, from all the dates the app has saved.
export function lastActiveDay(activeDays: string[]): string | null {
  return activeDays.reduce<string | null>((latest, day) => (latest === null || day > latest ? day : latest), null)
}

// ---- Refresh list ----

export function isMended(entry: RefreshEntry, run?: LessonRun): boolean {
  if (!run?.completed) return false
  const lastAttempt = run.attempts.at(-1)
  return lastAttempt !== undefined && lastAttempt.createdAt > entry.addedAt
}

export function pendingRefresh(state: TimeAwayState, progress: Record<string, LessonRun | undefined>): RefreshEntry[] {
  return state.refresh.filter((entry) => !isMended(entry, progress[entry.lessonId]))
}

type AbsenceInput = {
  lastActive: string | null
  today: string
  // Finished lesson IDs in curriculum order; the most recent ones are refreshed first.
  finishedInOrder: string[]
  progress: Record<string, LessonRun | undefined>
  // At most one rank's worth of levels per absence, so a long break never feels like starting over.
  maxLevels: number
  // Water buckets waiting in the shop. Each one covers a level this absence would cost.
  bucketsHeld?: number
  now: Date
}

// Adds the levels this absence owes, once. Safe to run on every visit. Buckets cover the
// levels first; they're only used when a lesson would otherwise go on the refresh list.
export function applyAbsence(state: TimeAwayState, input: AbsenceInput): TimeAwayState {
  const { lastActive, today, finishedInOrder, progress, maxLevels, bucketsHeld = 0, now } = input
  if (!lastActive) return state
  const owed = Math.min(Math.floor(daysBetween(lastActive, today) / daysPerLevel), maxLevels)
  const sameAbsence = state.absenceFrom === lastActive
  const applied = sameAbsence ? state.levelsApplied : 0
  const usedBefore = sameAbsence ? state.bucketsUsed : 0
  if (owed <= applied) return sameAbsence ? state : { ...state, absenceFrom: lastActive, levelsApplied: 0, seenMood: null, bucketsUsed: 0 }
  const pendingIds = new Set(pendingRefresh(state, progress).map((entry) => entry.lessonId))
  const candidates = [...finishedInOrder].reverse().filter((lessonId) => !pendingIds.has(lessonId))
  const levelsToRefresh = Math.min(owed - applied, candidates.length)
  const coveredByBuckets = Math.min(bucketsHeld, levelsToRefresh)
  const newEntries = candidates
    .slice(0, levelsToRefresh - coveredByBuckets)
    .map((lessonId) => ({ lessonId, addedAt: now.toISOString() }))
  // Mended entries are dropped here, so the saved list stays short.
  const stillPending = state.refresh.filter((entry) => pendingIds.has(entry.lessonId))
  return {
    refresh: [...stillPending, ...newEntries],
    absenceFrom: lastActive,
    levelsApplied: owed,
    seenMood: sameAbsence ? state.seenMood : null,
    bucketsUsed: usedBefore + coveredByBuckets,
  }
}

// How many buckets this update used, so the shop can take them off what's left.
export function bucketsUsedSince(before: TimeAwayState, after: TimeAwayState): number {
  const earlier = before.absenceFrom === after.absenceFrom ? before.bucketsUsed : 0
  return Math.max(0, after.bucketsUsed - earlier)
}

// Weeks of the current absence that buckets kept the tablet from cracking.
export function weeksCovered(state: TimeAwayState, lastActive: string | null): number {
  return lastActive !== null && state.absenceFrom === lastActive ? state.bucketsUsed : 0
}

// Each covered week pushes cracking back by another week.
function crackedAfter(coveredWeeks: number): number {
  return daysPerLevel * (coveredWeeks + 1)
}

// ---- Moods ----

// Rehydrated: practised today after 3+ days away (the day before today's practice).
function cameBackToday(activeDays: string[], today: string): boolean {
  const earlier = activeDays.filter((day) => day < today)
  const previous = lastActiveDay(earlier)
  return activeDays.includes(today) && previous !== null && daysBetween(previous, today) >= driedAfterDays
}

export function tabletMood(activeDays: string[], today: string, pendingCount: number, coveredWeeks = 0): TabletMood {
  if (pendingCount > 0) return 'cracked'
  const lastActive = lastActiveDay(activeDays)
  if (!lastActive) return 'soft'
  const away = daysBetween(lastActive, today)
  if (away >= crackedAfter(coveredWeeks)) return 'cracked'
  if (away >= driedAfterDays) return 'dried'
  return cameBackToday(activeDays, today) ? 'rehydrated' : 'soft'
}

const moodWeight: Record<AwayMood, number> = { dried: 1, cracked: 2 }

// One "oh no" screen per absence, and again only if things got worse (dried, then cracked).
export function awayScreenToShow(state: TimeAwayState, lastActive: string | null, today: string): AwayMood | null {
  if (!lastActive) return null
  const away = daysBetween(lastActive, today)
  const cracked = away >= crackedAfter(weeksCovered(state, lastActive))
  const mood: AwayMood | null = cracked ? 'cracked' : away >= driedAfterDays ? 'dried' : null
  if (!mood) return null
  const alreadySeen = state.absenceFrom === lastActive && state.seenMood !== null && moodWeight[state.seenMood] >= moodWeight[mood]
  return alreadySeen ? null : mood
}

export function markScreenSeen(state: TimeAwayState, lastActive: string, mood: AwayMood): TimeAwayState {
  const sameAbsence = state.absenceFrom === lastActive
  return { ...state, absenceFrom: lastActive, seenMood: mood, levelsApplied: sameAbsence ? state.levelsApplied : 0, bucketsUsed: sameAbsence ? state.bucketsUsed : 0 }
}

// ---- Storage (blocked storage means the penalty simply isn't saved, never a crash) ----

export function readTimeAway(): TimeAwayState {
  try { return parseTimeAway(localStorage.getItem(timeAwayKey)) } catch { return emptyTimeAway() }
}

export function saveTimeAway(state: TimeAwayState) {
  try { localStorage.setItem(timeAwayKey, JSON.stringify(state)) } catch { /* not saved; recalculated next visit */ }
}
