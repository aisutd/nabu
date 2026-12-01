import { useEffect, useRef, useState } from 'react'
import type { Lesson } from '../../data/lessons'
import { courseLessonHref, courseLessons, courseNames, courseProgressKeys } from '../../data/courses'
import type { CourseId } from '../../data/courses'
import { lessonSummary, parseProgress } from '../../data/lesson_progress'
import { buildAslCourse, itemAfter, itemHref, itemTitle, readPracticeProgress } from '../../data/asl_catalog'
import useAslAvailability from '../../hooks/use_asl_availability'
import useAslCatalog from '../../hooks/use_asl_catalog'
import type { LessonProgress } from '../../data/lesson_progress'
import { announceClayChange, claimLesson, clayBalance, readLedger, saveLedger } from '../../data/clay'
import { isMended, localDay, readTimeAway } from '../../data/time_away'
import useLearnerPreferences from '../../hooks/use_learner_preferences'
import { ClayBall } from '../learner/ClayCounter'

type Reward = { earned: number; balance: number; saved: boolean }

// React may read a component's first state twice in development. Remembering this visit's
// claim means the second read gets the same answer instead of "already claimed, 0 drops".
const claimsThisVisit = new Map<string, Reward>()

function claimClay(lessonId: string): Reward {
  const remembered = claimsThisVisit.get(lessonId)
  if (remembered) return remembered
  const { ledger, earned } = claimLesson(readLedger(), lessonId, new Date())
  const reward = { earned, balance: clayBalance(ledger), saved: earned === 0 || saveLedger(ledger) }
  claimsThisVisit.set(lessonId, reward)
  return reward
}

// After time away, a finished lesson can be on the refresh list. Its summary says how to
// mend it, or that it was just mended (only on the day it happened).
function refreshNote(lessonId: string, progress: LessonProgress): 'needs-refresh' | 'refreshed' | null {
  const entry = readTimeAway().refresh.find((item) => item.lessonId === lessonId)
  if (!entry) return null
  if (!isMended(entry, progress)) return 'needs-refresh'
  const lastAttempt = progress.attempts.at(-1)
  return lastAttempt && localDay(new Date(lastAttempt.createdAt)) === localDay(new Date()) ? 'refreshed' : null
}

// Each ball pops out at a slightly different angle, so they read as a handful, not a stack.
const ballSpread = [-34, -14, 4, 20, 36]

function visibleClayCounter() {
  return [...document.querySelectorAll<HTMLElement>('[data-clay-counter]')].find((counter) => counter.offsetParent !== null)
}

function clayDuration() {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--motion-clay')) || 1000
}

const nextLinkLook = 'inline-flex min-h-12 items-center rounded-lg bg-primary px-5 py-3 font-bold text-primary-foreground'

// ASL follows its course order (a unit's warm-up leads into that unit's next step), skipping
// anything finished or known to be unavailable. Without the catalog it is the original order.
function AslNextLink({ lessonId }: { lessonId: string }) {
  const catalog = useAslCatalog()
  const known = useAslAvailability()
  const [checks] = useState(() => ({ lessonRuns: readAslLessonRuns(), practice: readPracticeProgress() }))
  const units = buildAslCourse(catalog.status === 'ready' ? catalog.units : null, courseLessons('asl'))
  const next = itemAfter(units, `lesson:${lessonId}`, { ...checks, known })
  if (!next) return null
  return <a href={itemHref(next)} className={nextLinkLook}>Next: {itemTitle(next)} →</a>
}

function readAslLessonRuns() {
  try { return parseProgress(localStorage.getItem(courseProgressKeys.asl), courseLessons('asl')) } catch { return {} }
}

export default function LessonSummary({ lesson, progress, onRestart, course = 'english' }: { lesson: Lesson; progress: LessonProgress; onRestart: () => void; course?: CourseId }) {
  const summary = lessonSummary(progress, lesson)
  // The next lesson in this lesson's own course, at that course's address.
  const inCourse = courseLessons(course)
  const next = inCourse.slice(inCourse.findIndex((item) => item.id === lesson.id) + 1).find((item) => item.status === 'ready')
  const [reward] = useState(() => claimClay(lesson.id))
  const balls = useRef<HTMLSpanElement>(null)
  const { reducedMotion } = useLearnerPreferences()
  // Refresh lessons belong to English; finishing the same lesson in ASL doesn't mend them.
  const refresh = course === 'english' ? refreshNote(lesson.id, progress) : null

  // Clay balls pop out of the badge, bounce once, then roll to the counter; its number changes when they land.
  useEffect(() => {
    // The claim is used up now, so coming back to this summary later doesn't pay again.
    claimsThisVisit.delete(lesson.id)
    if (!reward.earned || !reward.saved) return
    const counter = visibleClayCounter()
    const still = reducedMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (still || !counter || !balls.current) { announceClayChange(); return }
    const target = counter.getBoundingClientRect()
    const duration = clayDuration()
    const flights = [...balls.current.children].map((ball, index) => {
      const start = ball.getBoundingClientRect()
      const dx = target.left + 16 - (start.left + start.width / 2)
      const dy = target.top + target.height / 2 - (start.top + start.height / 2)
      const spread = ballSpread[index]
      // Up, down onto the card with one small bounce, then a roll (a full turn) to the counter.
      return ball.animate([
        { transform: 'translate(0, 0) scale(0.6) rotate(0deg)', opacity: 0 },
        { transform: `translate(${spread}px, -64px) scale(1.1) rotate(0deg)`, opacity: 1, offset: 0.25 },
        { transform: `translate(${spread * 1.3}px, 0) scale(1) rotate(0deg)`, opacity: 1, offset: 0.45 },
        { transform: `translate(${spread * 1.4}px, -14px) scale(1) rotate(0deg)`, opacity: 1, offset: 0.55 },
        { transform: `translate(${spread * 1.5}px, 0) scale(1) rotate(0deg)`, opacity: 1, offset: 0.62 },
        { transform: `translate(${dx}px, ${dy}px) scale(0.6) rotate(360deg)`, opacity: 0.9 },
      ], { duration, delay: index * 90, easing: 'ease-in-out', fill: 'forwards' })
    })
    // A cancelled flight rejects; the counter also refreshes on page change, so leaving mid-flight is fine.
    Promise.all(flights.map((flight) => flight.finished)).then(announceClayChange, () => {})
    // Animations pause in a hidden tab; the timer still runs, so the counter never waits on them.
    const backup = window.setTimeout(announceClayChange, duration + flights.length * 90 + 200)
    return () => {
      window.clearTimeout(backup)
      flights.forEach((flight) => flight.cancel())
    }
  }, [lesson.id, reward, reducedMotion])

  return <section className="rounded-xl border bg-card p-6 shadow-card sm:p-10">
    <span className="relative inline-flex">
      <span aria-hidden="true" className="inline-flex size-14 items-center justify-center rounded-full bg-success/20 text-2xl">✓</span>
      {reward.earned > 0 && reward.saved && (
        <span ref={balls} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-1/2 -translate-1/2">
          {ballSpread.map((spread) => <ClayBall key={spread} className="absolute -top-3 -left-3 size-6 opacity-0" />)}
        </span>
      )}
    </span>
    <p className="mt-5 text-xs font-bold tracking-widest text-muted-foreground uppercase">{courseNames[course]} · Lesson complete</p>
    <h1 className="mt-2 text-3xl">A little practice, a step forward.</h1><p className="mt-3 text-muted-foreground">You finished “{lesson.title}”.</p>
    {refresh === 'needs-refresh' && <p className="mt-4 rounded-lg border bg-secondary p-3 text-sm font-semibold">This lesson needs a refresh to mend Nabu’s tablet. Choose <strong>Practice again</strong> below and finish it once more.</p>}
    {refresh === 'refreshed' && <p className="mt-4 rounded-lg border bg-secondary p-3 text-sm font-semibold">Refreshed. Nabu’s tablet is mending.</p>}
    {/* Always present, so screen readers announce the clay as soon as it's earned. */}
    <p role="status" className={reward.earned > 0 ? 'mt-4 inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1.5 font-extrabold text-clay-text' : 'sr-only'}>
      {reward.earned > 0 && reward.saved && <><ClayBall className="size-5" />+{reward.earned} clay<span className="sr-only">. You now have {reward.balance} clay balls.</span></>}
      {reward.earned > 0 && !reward.saved && 'You earned clay, but this device couldn’t save it. Check that site storage is allowed.'}
    </p>
    <dl className="mt-7 grid gap-3 sm:grid-cols-3">
      {[['Questions reviewed', summary.reviewed], ['Attempts made', summary.attempts], ['Questions skipped', summary.skipped]].map(([label, value]) => <div key={label} className="rounded-lg bg-secondary p-4"><dt className="text-sm text-muted-foreground">{label}</dt><dd className="mt-2 font-heading text-3xl">{value}</dd></div>)}
    </dl>
    <p className="mt-4 text-xs text-muted-foreground">Completion records participation in this lesson.</p>
    <div className="mt-7 flex flex-wrap gap-3">
      {course === 'asl' ? <AslNextLink lessonId={lesson.id} /> : next && <a href={courseLessonHref(course, next.id)} className={nextLinkLook}>Next lesson →</a>}
      <a href={course === 'asl' ? courseLessonHref('asl', '') : '#/lesson'} className="inline-flex min-h-12 items-center rounded-lg border px-5 py-3 font-bold hover:bg-secondary">Back to lessons</a>
      <button type="button" onClick={onRestart} className="min-h-12 rounded-lg px-4 py-3 text-sm font-bold text-muted-foreground underline underline-offset-4">Practice again</button>
    </div>
    <p className="mt-4 text-xs text-muted-foreground">Practicing again replaces this lesson’s saved run. Clay you’ve earned stays.</p>
  </section>
}
