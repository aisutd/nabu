import { useSyncExternalStore } from 'react'
import { courseLessons, parseLessonRoute } from '../../data/courses'
import type { CourseId } from '../../data/courses'
import useCourse from '../../hooks/use_course'
import useLessonProgress from '../../hooks/use_lesson_progress'
import LessonHub from '../../components/lessons/LessonHub'
import LessonRunner from '../../components/lessons/LessonRunner'
import LessonPreview from '../../components/lessons/LessonPreview'
import AslActivityList from '../../components/lessons/AslActivityList'
import AslPractice from '../../components/lessons/AslPractice'
import { parsePracticeId } from '../../data/asl_catalog'

function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}
function getHash() { return window.location.hash }

// The address decides the course ("#/lesson/asl/..." is ASL); the plain lessons page shows
// the course chosen with the switch. Keyed by course, so each one reads its own progress.
export default function LessonPage() {
  const hash = useSyncExternalStore(subscribe, getHash)
  const chosen = useCourse()
  const route = parseLessonRoute(hash.startsWith('#/lesson/') ? hash.slice('#/lesson/'.length) : '')
  const course = route.course ?? chosen
  return <CourseLessons key={course} course={course} id={route.lessonId} />
}

function CourseLessons({ course, id }: { course: CourseId; id: string }) {
  const store = useLessonProgress(course)
  const lesson = courseLessons(course).find((item) => item.id === id)
  // Catalog practice lives at "#/lesson/asl/practice/<question id>"; the fixed lessons keep their addresses.
  const practiceId = course === 'asl' ? parsePracticeId(id) : null

  if (practiceId) return <AslPractice key={practiceId} questionId={practiceId} lessonRuns={store.progress} />
  return <>
    {store.storageError && <p role="status" className="mb-5 rounded-lg bg-warning/20 p-4 text-sm">Browser storage is unavailable. You can keep learning, but this session’s progress may not survive a reload.</p>}
    {!id ? (course === 'asl' ? <AslActivityList progress={store.progress} /> : <LessonHub progress={store.progress} />) : !lesson ? (
      <section><h1 className="text-3xl">Lesson not found</h1><a href={course === 'asl' ? '#/lesson/asl' : '#/lesson'} className="mt-5 inline-block py-3 font-bold text-primary">Back to lessons</a></section>
    ) : lesson.status === 'coming-soon' ? <LessonPreview lesson={lesson} /> : <LessonRunner key={lesson.id} lesson={lesson} store={store} course={course} />}
  </>
}
