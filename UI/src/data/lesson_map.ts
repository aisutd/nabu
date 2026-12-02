import { lessonUnits } from './lessons'
import type { Lesson } from './lessons'
import type { LessonProgress } from './lesson_progress'

// Ranks are a fixed, hand-made list keyed by lesson ID. Recomputing them from the
// lesson count would move learners between ranks whenever content changes.
// v2: the fingerspelling lessons moved to the ASL course, and "Write letters in tea" moved up
// to the top rank so each rank still has fewer lessons than the one below it.
export const rankMapVersion = 'english-v2'

export const englishRanksV1 = [
  { name: 'Clay Gatherer', lessonIds: ['meet-the-words', 'find-the-meaning', 'build-a-sentence', 'say-it-aloud', 'write-it-down', 'foundations-check', 'greet-someone', 'say-your-name', 'ask-someones-name'] },
  { name: 'Tablet-House Student', lessonIds: ['say-an-introduction', 'write-a-name', 'first-introduction', 'introduce-yourself-at-a-club', 'identify-objects', 'ask-politely', 'choose-which-one', 'say-a-request'] },
  { name: 'Junior Scribe', lessonIds: ['write-object-letters', 'borrow-a-pen', 'read-the-clock', 'describe-a-routine', 'order-your-day', 'say-your-routine'] },
  { name: 'Scribe', lessonIds: ['write-day-letters', 'share-a-morning-schedule', 'read-street-directions', 'ask-for-directions', 'follow-two-steps'] },
  { name: 'Master Scribe', lessonIds: ['say-directions', 'write-map-letters', 'find-the-bus-stop', 'read-a-menu'] },
  { name: 'Royal Scribe', lessonIds: ['build-an-order', 'answer-the-server', 'say-a-cafe-order'] },
  { name: 'Keeper of the Tablet', lessonIds: ['write-tea-letters', 'order-at-a-cafe'] },
]

// Lessons added after this map was made land here until someone places them on purpose.
const unplacedRankName = 'New lessons'

export type UnitInfo = { number: number; title: string; goal: string }
export type MapLesson = { lesson: Lesson; unit: UnitInfo; position: number }
export type UnitRun = { unit: UnitInfo; continued: boolean; lessons: MapLesson[] }
export type RankBand = { number: number; name: string; total: number; runs: UnitRun[]; lessonIds: string[] }

type LessonUnit = { title: string; goal: string; lessons: Lesson[] }

function lessonsWithUnits(units: LessonUnit[] = lessonUnits): MapLesson[] {
  const output: MapLesson[] = []
  units.forEach((unit, index) => {
    const info = { number: index + 1, title: unit.title, goal: unit.goal }
    for (const lesson of unit.lessons) output.push({ lesson, unit: info, position: output.length + 1 })
  })
  return output
}

// Consecutive lessons from the same unit share one heading; a unit split across two
// ranks gets a "continued" heading in the second rank.
function groupIntoUnitRuns(items: MapLesson[], seenUnits: Set<number>): UnitRun[] {
  const runs: UnitRun[] = []
  for (const item of items) {
    const last = runs.at(-1)
    if (last && last.unit.number === item.unit.number) { last.lessons.push(item); continue }
    runs.push({ unit: item.unit, continued: seenUnits.has(item.unit.number), lessons: [item] })
    seenUnits.add(item.unit.number)
  }
  return runs
}

export function buildLessonMap(units?: LessonUnit[]): RankBand[] {
  const all = lessonsWithUnits(units)
  const ranks = units ? englishRanksV1.map(({ name }, index) => ({
    name,
    lessonIds: units[index].lessons.map(({ id }) => id),
  })) : englishRanksV1
  const byId = new Map(all.map((item) => [item.lesson.id, item]))
  const placed = new Set<string>()
  const seenUnits = new Set<number>()
  const bands: RankBand[] = ranks.map((rank, index) => {
    // IDs removed from the curriculum are skipped instead of breaking the map.
    const items = rank.lessonIds.flatMap((id) => byId.get(id) ?? [])
    items.forEach((item) => placed.add(item.lesson.id))
    return { number: index + 1, name: rank.name, total: items.length, runs: groupIntoUnitRuns(items, seenUnits), lessonIds: items.map((item) => item.lesson.id) }
  })
  const unplaced = all.filter((item) => !placed.has(item.lesson.id))
  if (unplaced.length) {
    bands.push({ number: bands.length + 1, name: unplacedRankName, total: unplaced.length, runs: groupIntoUnitRuns(unplaced, seenUnits), lessonIds: unplaced.map((item) => item.lesson.id) })
  }
  return bands
}

export function rankForLesson(id: string): string | undefined {
  return englishRanksV1.find((rank) => rank.lessonIds.includes(id))?.name
}

export function bandCompletedCount(band: RankBand, progress: Record<string, LessonProgress | undefined>): number {
  return band.lessonIds.filter((id) => progress[id]?.completed).length
}

const accessBands = buildLessonMap()

type ProgressLookup = Record<string, LessonProgress | undefined>

export function readyLessonsOf(band: RankBand): Lesson[] {
  return band.runs.flatMap((run) => run.lessons.map(({ lesson }) => lesson)).filter((lesson) => lesson.status === 'ready')
}

// Finished for climbing: completed now, or finished once (the clay ledger remembers a first
// finish even after "Practice again" clears the run).
function finishedOnce(lessonId: string, progress: ProgressLookup, claimed: Record<string, string>): boolean {
  return Boolean(progress[lessonId]?.completed || claimed[lessonId])
}

// Jumping ahead: finishing the top lesson of a rank shows you know that rank, so every lesson
// below it in the rank counts as passed. Passed lessons pay clay once (see claimPassedLessons)
// but no run is saved for them: they're worked out each time and stay open to play properly.
export function passedLessonIds(progress: ProgressLookup, claimed: Record<string, string>, bands = accessBands): string[] {
  return bands.flatMap((band) => {
    const lessons = readyLessonsOf(band)
    const top = lessons.at(-1)
    if (!top || !finishedOnce(top.id, progress, claimed)) return []
    // The top lesson itself is never "passed": it was really finished, even if replayed since.
    return lessons.slice(0, -1).filter((lesson) => !progress[lesson.id]?.completed).map((lesson) => lesson.id)
  })
}

// Progress as the climb sees it: passed lessons look finished (filled, ✓), marked `passed`.
export function withPassedLessons(progress: ProgressLookup, claimed: Record<string, string>, bands = accessBands): Record<string, LessonProgress> {
  const climbed: Record<string, LessonProgress> = {}
  for (const [id, run] of Object.entries(progress)) if (run) climbed[id] = run
  const lengths = new Map(bands.flatMap(readyLessonsOf).map((lesson) => [lesson.id, lesson.questions.length]))
  for (const id of passedLessonIds(progress, claimed, bands)) {
    climbed[id] = { cursor: lengths.get(id) ?? 0, completed: true, attempts: progress[id]?.attempts ?? [], passed: true }
  }
  return climbed
}

export function firstUnfinishedRank(progress: ProgressLookup, claimed: Record<string, string>, bands = accessBands) {
  const climbed = withPassedLessons(progress, claimed, bands)
  return bands.find((band) => readyLessonsOf(band).some((lesson) => !finishedOnce(lesson.id, climbed, claimed)))
}

export function rankPrerequisite(lessonId: string, unfinished: RankBand | undefined, bands = accessBands) {
  if (!unfinished) return undefined
  const index = bands.findIndex((band) => band.lessonIds.includes(lessonId))
  return index >= unfinished.number ? bands[index - 1] : undefined
}

// Shared by the tile (its id) and the hub (to scroll back to it).
export function lessonTileId(lessonId: string) {
  return `lesson-tile-${lessonId}`
}

export type TileStatus = { kind: 'start' | 'resume' | 'completed' | 'preview'; label: string; fill: number }

export function tileStatus(lesson: Lesson, progress?: LessonProgress): TileStatus {
  if (lesson.status === 'coming-soon') return { kind: 'preview', label: 'Coming soon · Preview', fill: 0 }
  if (progress?.passed) return { kind: 'completed', label: 'Passed · Review', fill: 1 }
  if (progress?.completed) return { kind: 'completed', label: 'Completed · Review', fill: 1 }
  // Questions coming back after a miss make the run longer.
  const total = lesson.questions.length + (progress?.retry?.length ?? 0)
  if (progress && progress.cursor > 0 && total > 0) {
    return { kind: 'resume', label: `Resume · ${progress.cursor} of ${total}`, fill: progress.cursor / total }
  }
  return { kind: 'start', label: 'Start', fill: 0 }
}

// Accents are dropped so typing "cafe" still finds "Order at a café".
function plainText(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
}

export function searchLessons(query: string, bands?: RankBand[]): MapLesson[] {
  const words = plainText(query.trim())
  if (!words) return []
  const items = bands ? bands.flatMap((band) => band.runs.flatMap((run) => run.lessons)) : lessonsWithUnits()
  return items.filter(({ lesson, unit }) =>
    plainText(`${unit.title} ${lesson.title} ${lesson.description} ${lesson.category}`).includes(words),
  )
}

// ---- The climb: where each tile sits on the ziggurat ----
// Pixel spacing from the brand kit's ziggurat demo. Heights are measured up from the
// bottom of the track, because lesson 1 sits at the bottom and learners climb up.
export const climbSpacing = { levelGap: 84, tierGap: 70, padBottom: 100, padTop: 150 }

export function climbViewportMarker(height: number, viewportHeight: number, scrollTop: number): number {
  const fromBottom = Math.max(0, height - viewportHeight - scrollTop)
  const fromCenter = fromBottom + viewportHeight / 2
  const nearTop = height - 2 * scrollTop - climbSpacing.padTop
  const nearBottom = 2 * fromBottom + climbSpacing.padBottom
  return Math.min(Math.max(fromCenter, nearTop), nearBottom)
}
// How far tiles swing from the middle, as a % of the track width. The same on every rank and
// screen size (owner's call, 2026-11-30: an evenly spaced climb reads better than one that
// narrows toward the top), and small enough to leave room for a tile's card at 320px.
export const climbSwing = 26

export type ClimbSide = 'left' | 'right'
export type ClimbTile = { item: MapLesson; tier: number; side: ClimbSide; x: number; y: number }
export type ClimbTier = { band: RankBand; start: number; end: number }
export type ClimbLayout = { height: number; tiles: ClimbTile[]; tiers: ClimbTier[] }

export function climbLayout(bands: RankBand[]): ClimbLayout {
  const { levelGap, tierGap, padBottom, padTop } = climbSpacing
  const tiles: ClimbTile[] = []
  const tiers: ClimbTier[] = []
  bands.forEach((band, tier) => {
    const items = band.runs.flatMap((run) => run.lessons)
    // A tier starts halfway into the gap below its first tile; the first tier starts at the floor.
    const firstY = padBottom + tiles.length * levelGap + tier * tierGap
    tiers.push({ band, start: tier === 0 ? 0 : firstY - (levelGap + tierGap) / 2, end: 0 })
    for (const item of items) {
      // Lesson 1 starts on the left; the path then alternates sides.
      const side: ClimbSide = tiles.length % 2 === 0 ? 'left' : 'right'
      const y = padBottom + tiles.length * levelGap + tier * tierGap
      tiles.push({ item, tier, side, x: side === 'left' ? 50 - climbSwing : 50 + climbSwing, y })
    }
  })
  const height = (tiles.at(-1)?.y ?? 0) + padTop
  tiers.forEach((tier, index) => { tier.end = tiers[index + 1]?.start ?? height })
  return { height, tiles, tiers }
}

// Which tier a height falls in, and how far through it (0 to 1), for the background fade and banner.
export function tierAt(tiers: ClimbTier[], height: number): { index: number; within: number } {
  const found = tiers.findIndex((tier) => height < tier.end)
  // Above the top of the track counts as the top tier.
  const tierIndex = found === -1 ? tiers.length - 1 : found
  const { start, end } = tiers[tierIndex]
  const within = Math.min(1, Math.max(0, (height - start) / (end - start)))
  return { index: tierIndex, within }
}

// ---- Where the learner is climbing (Home's progress card) ----
// This is a position, not an earned rank: "Practice again" wipes a lesson's finished state,
// so a rank shown as a trophy could vanish on a replay. A position just moves the bar.
export type ClimbPosition = { band: RankBand; rankCount: number; done: number; total: number; nextRankName?: string; allDone: boolean }

export function climbPosition(progress: Record<string, LessonProgress | undefined>, nextLessonId?: string, bands = accessBands): ClimbPosition {
  const rankCount = englishRanksV1.length
  const holdsNext = bands.findIndex((band) => nextLessonId !== undefined && band.lessonIds.includes(nextLessonId))
  // An unknown next lesson falls back to the first rank with something left to do.
  const firstUnfinished = bands.findIndex((band) => bandCompletedCount(band, progress) < band.total)
  const allDone = holdsNext === -1 && firstUnfinished === -1
  const index = holdsNext !== -1 ? holdsNext : allDone ? bands.length - 1 : firstUnfinished
  const band = bands[index]
  return { band, rankCount, done: bandCompletedCount(band, progress), total: band.total, nextRankName: bands[index + 1]?.name, allDone }
}
