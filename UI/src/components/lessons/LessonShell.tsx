import type { ReactNode } from 'react'
import type { Lesson } from '../../data/lessons'

// backHref: the lesson list of this lesson's course (an ASL lesson goes back to the ASL list).
// total: the questions in this run, counting the ones coming back after a miss.
export default function LessonShell({ lesson, cursor, total, busy, children, backHref = '#/lesson', courseName = 'English' }: { lesson: Lesson; cursor: number; total: number; busy: boolean; children: ReactNode; backHref?: string; courseName?: string }) {
  return <div>
    <header className="mb-7">
      {busy ? <span className="inline-flex min-h-11 items-center text-sm text-muted-foreground">Finish recording or reviewing before leaving.</span> : <a href={backHref} className="inline-flex min-h-11 items-center text-sm font-bold text-muted-foreground hover:text-foreground">← Back to lessons</a>}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-bold tracking-widest text-muted-foreground uppercase">{courseName} · {lesson.category}</p><h1 className="mt-2 text-3xl">{lesson.title}</h1></div><span className="text-sm font-bold text-muted-foreground">Question {cursor + 1} of {total}</span></div>
      <progress value={cursor} max={total} aria-label="Questions completed" className="lesson-progress mt-5 h-2 w-full" />
    </header>
    {children}
  </div>
}
