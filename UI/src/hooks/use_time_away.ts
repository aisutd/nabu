import { useState } from 'react'
import { readLedger } from '../data/clay'
import { availableLessons, learningDashboard } from '../data/learner_dashboard'
import { climbPosition, firstUnfinishedRank, rankPrerequisite } from '../data/lesson_map'
import type { ProgressMap } from '../data/lesson_progress'
import {
  applyAbsence, awayScreenToShow, daysBetween, lastActiveDay, localDay, markScreenSeen,
  pendingRefresh, readTimeAway, saveTimeAway, tabletMood,
} from '../data/time_away'
import type { TimeAwayState } from '../data/time_away'

// Every saved date that shows practice: lesson answers and pronunciation days (from the
// dashboard), plus clay claims, which survive "Practice again" clearing a lesson's answers.
function activeDaysFrom(progress: ProgressMap) {
  const practiceDays = Object.keys(learningDashboard(progress).activity)
  const clayDays = Object.values(readLedger().claimed).map((date) => localDay(new Date(date)))
  return [...new Set([...practiceDays, ...clayDays])]
}

// Done while reading the first state, not in an effect, and safe to repeat: an absence
// adds its levels once, however many times the app is opened during it.
function stateAfterAbsence(progress: ProgressMap, lastActive: string | null, today: string): TimeAwayState {
  const before = readTimeAway()
  const finishedInOrder = availableLessons.filter((lesson) => progress[lesson.id]?.completed).map((lesson) => lesson.id)
  const maxLevels = climbPosition(progress, learningDashboard(progress).next?.id).band.total
  const after = applyAbsence(before, { lastActive, today, finishedInOrder, progress, maxLevels, now: new Date() })
  if (after !== before) saveTimeAway(after)
  return after
}

export default function useTimeAway(progress: ProgressMap) {
  const today = localDay(new Date())
  const activeDays = activeDaysFrom(progress)
  const lastActive = lastActiveDay(activeDays)
  const [state, setState] = useState(() => stateAfterAbsence(progress, lastActive, today))
  const [screen, setScreen] = useState(() => awayScreenToShow(state, lastActive, today))

  const pending = pendingRefresh(state, progress)
  // Refresh in curriculum order, so the climb slips back to the lowest one first.
  const refreshLessons = availableLessons.filter((lesson) => pending.some((entry) => entry.lessonId === lesson.id))
  const unfinished = firstUnfinishedRank(progress, readLedger().claimed)

  function closeScreen() {
    if (!screen || !lastActive) return
    const seen = markScreenSeen(state, lastActive, screen)
    saveTimeAway(seen)
    setState(seen)
    setScreen(null)
  }

  return {
    mood: tabletMood(activeDays, today, pending.length),
    daysAway: lastActive ? daysBetween(lastActive, today) : 0,
    hasPractised: lastActive !== null,
    refreshLessons,
    // Refresh lessons come first, then the usual next lesson.
    next: refreshLessons.find(({ id }) => !rankPrerequisite(id, unfinished)) ?? learningDashboard(progress).next,
    screen,
    closeScreen,
  }
}
