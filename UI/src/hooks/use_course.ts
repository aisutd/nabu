import { useSyncExternalStore } from 'react'
import { isCourseId } from '../data/courses'
import type { CourseId } from '../data/courses'

// The learner's chosen course, remembered on this device. English is the default, so
// learners who never touch the switch see exactly what they saw before.
const courseKey = 'nabu.course.v1'

function readCourse(): CourseId {
  try {
    const saved = localStorage.getItem(courseKey)
    return isCourseId(saved) ? saved : 'english'
  } catch {
    return 'english'
  }
}

// Blocked storage falls back to an in-memory choice for this page.
let memoryChoice: CourseId | null = null

export function chooseCourse(course: CourseId) {
  memoryChoice = course
  try { localStorage.setItem(courseKey, course) } catch { /* kept in memory until the page reloads */ }
  window.dispatchEvent(new Event(courseKey))
}

function subscribe(onChange: () => void) {
  window.addEventListener(courseKey, onChange)
  window.addEventListener('storage', onChange)
  return () => {
    window.removeEventListener(courseKey, onChange)
    window.removeEventListener('storage', onChange)
  }
}

export default function useCourse(): CourseId {
  return useSyncExternalStore(subscribe, () => memoryChoice ?? readCourse())
}
