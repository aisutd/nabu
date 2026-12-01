import { useEffect, useState } from 'react'
import type { ProgressMap } from '../../data/lesson_progress'
import { aslActivityOf, courseLessons } from '../../data/courses'
import type { ActivityStatus } from '../../data/courses'
import {
  buildAslCourse, courseCounts, isRequestsUnit, itemDone, itemHref, itemStarted, itemStatus,
  itemTitle, nextAslItem, readPracticeProgress, unitOfItem, unitSteps,
} from '../../data/asl_catalog'
import type { AslItem, AslUnit, ItemChecks } from '../../data/asl_catalog'
import { tileStatus } from '../../data/lesson_map'
import useAslAvailability, { checkAslService } from '../../hooks/use_asl_availability'
import useAslCatalog, { loadAslCatalog } from '../../hooks/use_asl_catalog'
import type { CatalogStatus } from '../../hooks/use_asl_catalog'
import CourseSwitch from '../learner/CourseSwitch'

const actionLink = 'inline-flex min-h-11 shrink-0 items-center rounded-lg px-4 py-2 font-extrabold'

// Why the full course isn't shown, in plain words; the built-in lessons are shown instead.
const fallbackReason: Record<Exclude<CatalogStatus, 'ready' | 'loading'>, string> = {
  offline: 'The ASL service isn’t running, so camera activities can’t start and the full ASL course couldn’t load.',
  'no-catalog': 'The ASL service is running but didn’t send its unit list, so only the built-in lessons are here.',
}

export function AvailabilityBadge({ status }: { status: ActivityStatus }) {
  // Words carry the meaning; the border style only repeats it.
  const look = status.usable === 'no' ? 'border-warning bg-warning/15' : status.usable === 'yes' ? 'border-success bg-success/15' : 'border-dashed bg-card'
  return <span className={`inline-block rounded-full border px-3 py-1 text-xs font-extrabold ${look}`}>{status.label}</span>
}

// Kind of activity, in words, so the list never relies on an icon or colour alone.
function itemKind(item: AslItem): string {
  if (item.type === 'lesson') {
    const count = item.lesson.questions.length
    const activity = aslActivityOf(item.lesson)
    return activity === 'sentence' ? 'Phrase signing' : activity === 'watching' ? `Watch and choose · ${count} videos` : `Letter lesson · ${count} letters`
  }
  return item.question.kind === 'word-signing' ? 'Word signing' : 'Fingerspelling check'
}

function progressWords(item: AslItem, checks: ItemChecks): string {
  if (item.type === 'practice') return itemDone(item, checks) ? 'Verified' : 'Not done yet'
  const run = tileStatus(item.lesson, checks.lessonRuns[item.lesson.id])
  return run.kind === 'completed' ? 'Completed' : run.kind === 'resume' ? run.label.replace('Resume · ', 'In progress · ') : 'Not started'
}

function actionWord(item: AslItem, checks: ItemChecks, status: ActivityStatus): string {
  if (item.type === 'practice' && !item.question.modelSupportsTargets) return 'Details'
  if (itemDone(item, checks)) return item.type === 'lesson' ? 'Review' : 'Practice again'
  return itemStarted(item, checks) ? 'Resume' : status.usable === 'no' ? 'Details' : 'Start'
}

function ItemRow({ item, checks, isNext }: { item: AslItem; checks: ItemChecks; isNext: boolean }) {
  const status = itemStatus(item, checks.known)
  const done = itemDone(item, checks)
  const action = actionWord(item, checks, status)
  const strong = isNext && action !== 'Details'
  return (
    <li className={`flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border bg-card p-3 sm:p-4 ${isNext ? 'border-action ring-4 ring-action/20' : ''}`}>
      {/* A ✓ or an empty ring, plus the words beside it: done-ness never depends on colour. */}
      <span aria-hidden="true" className={`grid size-8 shrink-0 place-items-center rounded-full border-2 font-extrabold ${done ? 'border-progress-fill-edge bg-progress-fill text-progress-fill-foreground' : 'border-dashed'}`}>{done ? '✓' : ''}</span>
      <div className="min-w-0 flex-1 basis-48">
        <p className="text-xs font-extrabold tracking-wider text-muted-foreground uppercase">{isNext ? 'Next up · ' : ''}{itemKind(item)}</p>
        <h4 className="font-heading text-lg leading-tight font-semibold">{itemTitle(item)}</h4>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <span className="text-sm font-bold">{progressWords(item, checks)}</span>
          <AvailabilityBadge status={status} />
        </div>
      </div>
      <a href={itemHref(item)} className={`${actionLink} ${strong ? 'bg-action text-action-foreground' : 'border bg-card hover:bg-secondary'}`}>
        {action}<span className="sr-only">: {itemTitle(item)}</span>
      </a>
    </li>
  )
}

function UnitCard({ unit, number, checks, nextKey }: { unit: AslUnit; number: number; checks: ItemChecks; nextKey?: string }) {
  const steps = unitSteps(unit)
  const done = unit.items.filter((item) => itemDone(item, checks)).length
  const holdsNext = unit.items.some((item) => item.key === nextKey)
  const requests = isRequestsUnit(unit)
  // Starts open on the unit holding Continue; the learner can open or close any unit.
  const [open, setOpen] = useState(holdsNext)
  const unitNext = unit.items.find((item) => !itemDone(item, checks) && itemStatus(item, checks.known).usable !== 'no')
  return (
    <li className={`rounded-xl border bg-card shadow-card ${holdsNext ? 'border-action' : ''}`}>
      <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-2 rounded-xl p-4 hover:bg-secondary sm:p-5 [&::-webkit-details-marker]:hidden">
          <h2 className="min-w-0 flex-1 basis-48">
            <span className="block text-xs font-extrabold tracking-wider text-muted-foreground uppercase">{unit.fromCatalog ? `Unit ${number}` : 'Practice'}{requests ? ' · Guided flow' : ''}</span>
            <span className="block font-heading text-2xl leading-tight font-semibold">{unit.title}</span>
            <span className="mt-1 block text-sm font-bold text-muted-foreground">{done} of {unit.items.length} done</span>
          </h2>
          {/* The summary itself tells screen readers open or closed; this repeats it for sighted users. */}
          <span aria-hidden="true" className="inline-flex min-h-11 items-center rounded-lg border px-3 text-sm font-bold">
            <span className="mr-1.5">{open ? '−' : '+'}</span>{open ? 'Hide' : 'Show'}
          </span>
          <progress value={done} max={unit.items.length} aria-label={`${unit.title}: activities done`} className="lesson-progress block h-2 w-full basis-full" />
        </summary>
        <div className="space-y-5 px-4 pb-5 sm:px-5">
          {requests && (
            <div className="rounded-lg border border-dashed bg-secondary p-4">
              <p className="font-bold">A short practice flow for asking for things.</p>
              <ol className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm">
                {steps.map((step, index) => <li key={step.id}><span className="font-extrabold">{index + 1}.</span> {step.name}</li>)}
              </ol>
              {unitNext
                ? <a href={itemHref(unitNext)} className={`${actionLink} mt-3 bg-action text-action-foreground`}>{done ? 'Continue the flow' : 'Start the flow'}<span className="sr-only">: {itemTitle(unitNext)}</span></a>
                : <p className="mt-3 text-sm font-bold">{done === unit.items.length ? 'Flow complete. Practice any step again whenever you like.' : 'The remaining steps aren’t available right now.'}</p>}
            </div>
          )}
          {steps.map((step, index) => (
            <section key={step.id} aria-label={`${unit.title}, step ${index + 1}: ${step.name}`}>
              <h3 className="text-sm font-extrabold tracking-wider text-muted-foreground uppercase">Step {index + 1} · {step.name}</h3>
              <ul className="mt-2 grid gap-2">
                {step.items.map((item) => <ItemRow key={item.key} item={item} checks={checks} isNext={item.key === nextKey} />)}
              </ul>
            </section>
          ))}
        </div>
      </details>
    </li>
  )
}

export default function AslActivityList({ progress }: { progress: ProgressMap }) {
  const known = useAslAvailability()
  const catalog = useAslCatalog()
  const [practice] = useState(readPracticeProgress)
  const units = buildAslCourse(catalog.status === 'ready' ? catalog.units : null, courseLessons('asl'))
  const checks: ItemChecks = { lessonRuns: progress, practice, known }
  const next = nextAslItem(units, checks)
  const nextUnit = next ? unitOfItem(units, next.key) : undefined
  const { done, total } = courseCounts(units, checks)
  // One notice, never two that disagree: a stopped service also explains a missing course.
  const serviceDown = known.service === 'down'
  const fallback = catalog.status === 'ready' || catalog.status === 'loading' ? null : serviceDown ? 'offline' : catalog.status

  // Ask once per visit whether the ASL service answers, so a stopped service is said plainly.
  useEffect(() => { void checkAslService() }, [])

  function tryAgain() {
    void checkAslService()
    void loadAslCatalog()
  }

  return (
    <div className="space-y-6 pb-6">
      <header className="space-y-4">
        <CourseSwitch shown="asl" opensList />
        <div>
          <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">ASL lessons</h1>
          <p className="mt-2 text-muted-foreground">Letters first, then whole words, then signs, checked by the camera. {catalog.status === 'loading' ? '' : `${done} of ${total} done.`}</p>
        </div>
      </header>
      {serviceDown && catalog.status === 'ready' && (
        <p role="status" className="rounded-lg border border-warning bg-warning/15 p-4 text-sm font-semibold">The ASL service isn’t running, so camera activities can’t start right now. Your progress is safe.</p>
      )}

      {catalog.status === 'loading' ? (
        <p role="status" className="rounded-xl border bg-card p-5 font-semibold shadow-card">Loading the ASL units…</p>
      ) : (
        <>
          {fallback && (
            <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-warning bg-warning/15 p-4 text-sm font-semibold">
              <p className="min-w-0 flex-1 basis-60">{fallbackReason[fallback]} The built-in lessons are below, and all your progress is kept.</p>
              <button type="button" onClick={tryAgain} className="min-h-11 rounded-lg border bg-card px-4 py-2 font-bold hover:bg-secondary">Try again</button>
            </div>
          )}
          {next && (
            <section aria-label="Your next ASL activity" className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4 shadow-card">
              <p className="min-w-0 flex-1 basis-60">
                <span className="block text-xs font-extrabold tracking-wider text-muted-foreground uppercase">{itemStarted(next, checks) ? 'Continue' : 'Next up'}{nextUnit ? ` · ${nextUnit.title}` : ''}</span>
                <span className="block font-heading text-xl leading-tight font-semibold">{itemTitle(next)}</span>
              </p>
              <a href={itemHref(next)} className={`${actionLink} bg-action text-action-foreground`}>{itemStarted(next, checks) ? 'Resume' : 'Start'}<span className="sr-only">: {itemTitle(next)}</span></a>
            </section>
          )}
          <ol className="grid gap-4">
            {units.map((unit, index) => <UnitCard key={unit.key} unit={unit} number={index + 1} checks={checks} nextKey={next?.key} />)}
          </ol>
        </>
      )}
    </div>
  )
}
