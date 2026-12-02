import { courseLessonHref, courseNames, spokenCourses } from '../../data/courses'
import type { CourseId } from '../../data/courses'
import useCourse, { chooseCourse } from '../../hooks/use_course'

type Props = { shown?: CourseId; opensList?: boolean }

export default function CourseSwitch({ shown, opensList = false }: Props) {
  const chosen = useCourse()
  const course = shown ?? chosen

  function pick(id: CourseId) {
    chooseCourse(id)
    if (opensList) window.location.assign(courseLessonHref(id, ''))
  }

  return (
    <div role="group" aria-label="Learning language" className="flex flex-wrap items-center gap-2">
      <span className="text-sm font-bold text-muted-foreground">Learning</span>
      <div className="inline-flex rounded-lg border bg-card p-1">
        <button type="button" aria-pressed={course === 'asl'} onClick={() => pick('asl')}
          className={`min-h-11 min-w-20 rounded-md px-4 font-bold ${course === 'asl' ? 'bg-primary text-primary-foreground' : 'hover:bg-secondary'}`}>
          ASL
        </button>
        <select aria-label="Spoken lesson language" value={course === 'asl' ? '' : course}
          onChange={(event) => pick(event.target.value as CourseId)}
          className={`min-h-11 rounded-md px-3 font-bold ${course !== 'asl' ? 'bg-primary text-primary-foreground' : 'hover:bg-secondary'}`}>
          <option disabled value="">Spoken languages</option>
          {spokenCourses.map((id) => <option key={id} value={id}>{courseNames[id]}</option>)}
          <option disabled>More coming soon</option>
        </select>
      </div>
    </div>
  )
}
