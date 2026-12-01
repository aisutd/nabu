import { lessons } from './lessons'
import type { Lesson } from './lessons'

// A course is a list of lessons with its own saved progress. English keeps its original
// storage key, so nobody's existing progress moves.
export type CourseId = 'english' | 'asl'
export const courseIds: CourseId[] = ['english', 'asl']
export const courseNames: Record<CourseId, string> = { english: 'English', asl: 'ASL' }
export const courseProgressKeys: Record<CourseId, string> = {
  english: 'nabu.english-lessons.v1',
  asl: 'nabu.asl-lessons.v1',
}

// The ASL course reuses the English curriculum's fingerspelling lessons (same content,
// separate progress). Clay is keyed by lesson ID, so a shared lesson pays once.
export const fingerspellingLessonIds = ['sign-it', 'fingerspell-maya', 'fingerspell-cup', 'fingerspell-day', 'fingerspell-map', 'fingerspell-tea']

export const happyBirthdayLesson: Lesson = {
  id: 'asl-happy-birthday',
  title: 'Sign “Happy birthday”',
  description: 'Sign both words to the camera, in either order.',
  category: 'Sentence signing',
  symbol: 'HB',
  duration: '3 min',
  status: 'ready',
  // The lesson and question IDs are what saved progress is keyed by, so they never change.
  // The exercise ID is the backend check it uses: the catalog's Celebrations birthday greeting.
  questions: [
    { id: 'happy-birthday', kind: 'sentence-signing', exerciseId: 'celebrations-birthday-greeting', phrase: 'Happy birthday', prompt: 'Sign “Happy birthday”.' },
  ],
}

const aslLessons: Lesson[] = [
  ...fingerspellingLessonIds.flatMap((id) => lessons.find((lesson) => lesson.id === id) ?? []),
  happyBirthdayLesson,
]

export function courseLessons(course: CourseId): Lesson[] {
  return course === 'asl' ? aslLessons : lessons
}

export function isCourseId(value: unknown): value is CourseId {
  return value === 'english' || value === 'asl'
}

// English keeps its original addresses ("#/lesson/<id>"), so old links and saved
// returns still work. ASL lessons live under "#/lesson/asl/<id>".
const aslRoutePrefix = 'asl/'

export function courseLessonHref(course: CourseId, lessonId: string): string {
  return course === 'asl' ? `#/lesson/${aslRoutePrefix}${lessonId}` : `#/lesson/${lessonId}`
}

// Reads the part of the address after "#/lesson/": which course, and which lesson (if any).
export function parseLessonRoute(afterLesson: string): { course: CourseId | null; lessonId: string } {
  if (afterLesson === 'asl' || afterLesson === aslRoutePrefix) return { course: 'asl', lessonId: '' }
  if (afterLesson.startsWith(aslRoutePrefix)) return { course: 'asl', lessonId: afterLesson.slice(aslRoutePrefix.length) }
  return { course: afterLesson ? 'english' : null, lessonId: afterLesson }
}

export type AslActivity = 'fingerspelling' | 'sentence'

export function aslActivityOf(lesson: Lesson): AslActivity {
  return lesson.questions.some((question) => question.kind === 'sentence-signing') ? 'sentence' : 'fingerspelling'
}

type RunState = { completed: boolean } | undefined

// ASL's next lesson: one already started comes first, then the first not started. An
// activity known to be unavailable right now is passed over when another unfinished one
// exists; if none does, the first unfinished one is still offered so nothing disappears.
export function nextAslLesson(progress: Record<string, RunState>, isUnavailable: (lesson: Lesson) => boolean): Lesson | undefined {
  const ready = aslLessons.filter((lesson) => lesson.status === 'ready')
  const started = ready.filter((lesson) => progress[lesson.id] && !progress[lesson.id]?.completed)
  const notStarted = ready.filter((lesson) => !progress[lesson.id])
  const unfinished = [...started, ...notStarted]
  return unfinished.find((lesson) => !isUnavailable(lesson)) ?? unfinished[0]
}

// What this visit has learned about the ASL camera activities. A reply from the ASL
// service proves only that the server is up; "works" needs real evidence: a recognized
// letter for fingerspelling, a started draft for sentence practice.
export type AslAvailability = {
  service: 'unknown' | 'up' | 'down'
  fingerspellingWorks: boolean
  sentence: 'unknown' | 'works' | 'unavailable'
}

export const unknownAslAvailability: AslAvailability = { service: 'unknown', fingerspellingWorks: false, sentence: 'unknown' }

// A proxy sits in front of the ASL service (Vite while developing, the web server in Docker).
// When it can't reach the service it replies 502 or 504 itself, so those mean "no answer from
// the ASL service", not "the service answered with an error".
const proxyCouldNotReach = [502, 504]

export function isProxyNoAnswer(status: number): boolean {
  return proxyCouldNotReach.includes(status)
}

export type ActivityStatus = { usable: 'yes' | 'unknown' | 'no'; label: string }

export function activityStatus(activity: AslActivity, known: AslAvailability): ActivityStatus {
  if (known.service === 'down') return { usable: 'no', label: 'Not available: the ASL service isn’t running' }
  if (activity === 'fingerspelling') {
    return known.fingerspellingWorks ? { usable: 'yes', label: 'Available' } : { usable: 'unknown', label: 'Checks when you start' }
  }
  if (known.sentence === 'unavailable') return { usable: 'no', label: 'Not available right now' }
  if (known.sentence === 'works') return { usable: 'yes', label: 'Available' }
  return { usable: 'unknown', label: 'Checks when you start' }
}

// Continue for ASL: an activity known to be unavailable is passed over when another exists.
export function nextAvailableAslLesson(progress: Record<string, RunState>, known: AslAvailability): Lesson | undefined {
  return nextAslLesson(progress, (lesson) => activityStatus(aslActivityOf(lesson), known).usable === 'no')
}
