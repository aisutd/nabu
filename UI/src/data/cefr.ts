import type { CourseId } from './courses'
import { bandCompletedCount, firstUnfinishedRank, withPassedLessons } from './lesson_map'
import type { RankBand } from './lesson_map'
import type { ProgressMap } from './lesson_progress'

// The CEFR (Common European Framework of Reference for Languages) is the six-level scale most
// language courses use, A1 to C2; Pre-A1 is the first steps before A1. The 2020 Companion
// Volume adds descriptors for sign languages, so ASL uses the same levels.
// The "can do" lines are short plain-English summaries, not the official wording.
export type CefrLevelId = 'pre-a1' | 'a1' | 'a2' | 'b1' | 'b2' | 'c1' | 'c2'
export type CefrLevel = { id: CefrLevelId; name: string; label: string; canDo: string }

export const cefrLevels: CefrLevel[] = [
  { id: 'pre-a1', name: 'Pre-A1', label: 'First steps', canDo: 'Recognise and use a few single words, letters and set greetings.' },
  { id: 'a1', name: 'A1', label: 'Beginner', canDo: 'Use familiar everyday phrases: introduce yourself, ask for things, and answer simple questions about yourself.' },
  { id: 'a2', name: 'A2', label: 'Elementary', canDo: 'Handle short, routine exchanges about familiar topics like shopping, your area and your work.' },
  { id: 'b1', name: 'B1', label: 'Intermediate', canDo: 'Get by in most everyday situations, describe experiences and plans, and give simple reasons.' },
  { id: 'b2', name: 'B2', label: 'Upper intermediate', canDo: 'Follow the main ideas of complex topics and talk fluently with native speakers.' },
  { id: 'c1', name: 'C1', label: 'Advanced', canDo: 'Understand long, demanding material and express ideas fluently for study and work.' },
  { id: 'c2', name: 'C2', label: 'Proficient', canDo: 'Understand almost everything and express yourself precisely, even on complex subjects.' },
]

// Which level each rank teaches, rank 1 first. An honest map: every course so far starts at
// Pre-A1 and reaches A1 at most; levels with no ranks show as not built yet. ASL is letters and
// one phrase, so all of it is Pre-A1.
export const cefrByRank: Record<CourseId, CefrLevelId[]> = {
  english: ['pre-a1', 'a1', 'a1', 'a1', 'a1', 'a1', 'a1'],
  spanish: ['pre-a1', 'a1', 'a1', 'a1', 'a1', 'a1', 'a1'],
  french: ['pre-a1', 'a1', 'a1', 'a1', 'a1', 'a1', 'a1'],
  asl: ['pre-a1', 'pre-a1', 'pre-a1', 'pre-a1', 'pre-a1', 'pre-a1', 'pre-a1'],
}

// done: lessons finished (or passed by jumping ahead) in this level's ranks.
// status: 'current' holds the next lesson; 'done' is fully finished; 'ahead' is built but not
// reached; 'not-built' has no lessons yet.
export type LevelProgress = {
  level: CefrLevel
  ranks: RankBand[]
  done: number
  total: number
  status: 'current' | 'done' | 'ahead' | 'not-built'
}

export function levelProgress(course: CourseId, bands: RankBand[], progress: ProgressMap, claimed: Record<string, string>): LevelProgress[] {
  const climbed = withPassedLessons(progress, claimed, bands)
  const unfinished = firstUnfinishedRank(progress, claimed, bands)
  const currentLevel = unfinished ? cefrByRank[course][unfinished.number - 1] : undefined
  return cefrLevels.map((level) => {
    const ranks = bands.filter((band) => cefrByRank[course][band.number - 1] === level.id)
    const total = ranks.reduce((sum, band) => sum + band.total, 0)
    const done = ranks.reduce((sum, band) => sum + bandCompletedCount(band, climbed), 0)
    const status = total === 0 ? 'not-built' : level.id === currentLevel ? 'current' : done === total ? 'done' : 'ahead'
    return { level, ranks, done, total, status }
  })
}

// "Rank 1" or "Ranks 2–7", for a level's run of consecutive ranks.
export function rankRange(ranks: RankBand[]): string {
  if (ranks.length === 0) return ''
  const first = ranks[0].number
  const last = ranks.at(-1)!.number
  return first === last ? `Rank ${first}` : `Ranks ${first}–${last}`
}

// The level a rank belongs to, for the climb's banner.
export function levelOfRank(course: CourseId, rankNumber: number): CefrLevel | undefined {
  const id = cefrByRank[course][rankNumber - 1]
  return cefrLevels.find((level) => level.id === id)
}

export function levelsHref(course: CourseId): string {
  return `#/levels/${course}`
}
