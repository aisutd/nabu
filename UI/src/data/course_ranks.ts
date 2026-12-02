import { aslUnits, extraSpokenUnits } from './courses'
import type { CourseId } from './courses'
import { buildLessonMap, firstUnfinishedRank, rankPrerequisite, withPassedLessons } from './lesson_map'
import type { RankBand } from './lesson_map'
import type { ProgressMap } from './lesson_progress'

// Every course climbs the same seven ranks.
export const rankedBands: Record<CourseId, RankBand[]> = {
  english: buildLessonMap(),
  spanish: buildLessonMap(extraSpokenUnits.spanish),
  french: buildLessonMap(extraSpokenUnits.french),
  asl: buildLessonMap(aslUnits),
}

export function courseClaims(course: CourseId, claimed: Record<string, string>): Record<string, string> {
  if (course === 'english') return claimed
  const prefix = `${course}:`
  return Object.fromEntries(Object.entries(claimed)
    .filter(([id]) => id.startsWith(prefix))
    .map(([id, date]) => [id.slice(prefix.length), date]))
}

export function nextRankedLesson(course: CourseId, progress: ProgressMap, claimed: Record<string, string>) {
  const bands = rankedBands[course]
  const ownClaims = courseClaims(course, claimed)
  const unfinished = firstUnfinishedRank(progress, ownClaims, bands)
  const climbed = withPassedLessons(progress, ownClaims, bands)
  const unlocked = bands.flatMap((band) => band.runs.flatMap((run) => run.lessons.map(({ lesson }) => lesson)))
    .filter(({ id, status }) => status === 'ready' && !rankPrerequisite(id, unfinished, bands))
  const remaining = unlocked.filter(({ id }) => !climbed[id]?.completed && !ownClaims[id])
  return remaining.find(({ id }) => climbed[id]) ?? remaining[0]
}
