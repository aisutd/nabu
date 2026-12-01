import { useRef, useState } from 'react'
import { advanceProgress, emptyProgress, parseProgress } from '../data/lesson_progress'
import { courseLessons, courseProgressKeys } from '../data/courses'
import type { CourseId } from '../data/courses'
import type { Attempt, ProgressMap } from '../data/lesson_progress'
import type { Lesson } from '../data/lessons'

// Each course saves its own progress; English is the default, so existing callers are unchanged.
export default function useLessonProgress(course: CourseId = 'english') {
  const progressKey = courseProgressKeys[course]
  const [progress, setProgress] = useState<ProgressMap>(() => {
    try { return parseProgress(localStorage.getItem(progressKey), courseLessons(course)) } catch { return {} }
  })
  const current = useRef(progress)
  const [storageError, setStorageError] = useState(false)

  function update(lesson: Lesson, transform: (value: ReturnType<typeof emptyProgress>) => ReturnType<typeof emptyProgress>) {
    const run = transform(current.current[lesson.id] ?? emptyProgress())
    const next = { ...current.current, [lesson.id]: run }
    current.current = next
    setProgress(next)
    try { localStorage.setItem(progressKey, JSON.stringify(next)); setStorageError(false) }
    catch { setStorageError(true) }
    return run
  }

  return {
    progress, storageError,
    record: (lesson: Lesson, attempt: Attempt) => update(lesson, (value) => ({ ...value, attempts: [...value.attempts, attempt] })),
    advance: (lesson: Lesson) => update(lesson, (value) => advanceProgress(value, lesson)),
    skip: (lesson: Lesson, attempt: Attempt) => update(lesson, (value) => advanceProgress({ ...value, attempts: [...value.attempts, attempt] }, lesson, true)),
    restart: (lesson: Lesson) => update(lesson, emptyProgress),
  }
}
export type LessonProgressStore = ReturnType<typeof useLessonProgress>
