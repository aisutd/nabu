import { courseIds, courseLessonHref, courseNames } from '../../data/courses'
import type { CourseId } from '../../data/courses'
import useCourse, { chooseCourse } from '../../hooks/use_course'

// A visible two-button switch: the pressed button is the course being learned.
// aria-pressed tells screen readers which one is on; the fill and a ✓ show it visually.
// shown: the course actually on screen (a lessons page reached by an ASL link shows ASL
// even if English is saved); on such a page, pressing the other course opens its list.
type Props = { shown?: CourseId; opensList?: boolean }

export default function CourseSwitch({ shown, opensList = false }: Props) {
  const chosen = useCourse()
  const course = shown ?? chosen

  function pick(id: CourseId) {
    chooseCourse(id)
    if (opensList) window.location.assign(id === 'asl' ? courseLessonHref('asl', '') : '#/lesson')
  }

  return (
    <div role="group" aria-label="Learning language" className="flex flex-wrap items-center gap-2">
      <span className="text-sm font-bold text-muted-foreground">Learning</span>
      <div className="inline-flex rounded-lg border bg-card p-1">
        {courseIds.map((id) => (
          <button key={id} type="button" aria-pressed={course === id} onClick={() => pick(id)}
            className={`min-h-11 min-w-20 rounded-md px-4 font-bold ${course === id ? 'bg-primary text-primary-foreground' : 'hover:bg-secondary'}`}>
            {course === id && <span aria-hidden="true">✓ </span>}{courseNames[id]}
          </button>
        ))}
      </div>
    </div>
  )
}
