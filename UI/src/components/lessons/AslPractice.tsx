import { useState } from 'react'
import type { ProgressMap } from '../../data/lesson_progress'
import { courseLessonHref } from '../../data/courses'
import {
  buildAslCourse, findPractice, flowStepNames, flowStepOf, itemAfter, itemHref, itemTitle,
  practiceClayId, practiceStatus, readPracticeProgress, recordPracticeDone, savePracticeProgress,
} from '../../data/asl_catalog'
import type { CatalogQuestion } from '../../data/asl_catalog'
import { announceClayChange, claimLesson, readLedger, saveLedger } from '../../data/clay'
import useAslAvailability from '../../hooks/use_asl_availability'
import useAslCatalog, { loadAslCatalog } from '../../hooks/use_asl_catalog'
import type { CatalogStatus } from '../../hooks/use_asl_catalog'
import { AvailabilityBadge } from './AslActivityList'
import SentenceSigning from './SentenceSigning'
import { ClayBall } from '../learner/ClayCounter'

const listHref = courseLessonHref('asl', '')
const primaryLink = 'inline-flex min-h-12 items-center rounded-lg bg-primary px-5 py-3 font-bold text-primary-foreground'
const secondaryLink = 'inline-flex min-h-12 items-center rounded-lg border bg-card px-5 py-3 font-bold hover:bg-secondary'

// What finishing a try produced: whether progress and clay were saved on this device.
type Outcome = { progressSaved: boolean; clayEarned: number; claySaved: boolean }

// Progress and clay are written only here, after the backend graded a submitted draft "complete".
function saveCompletion(question: CatalogQuestion): Outcome {
  const progressSaved = savePracticeProgress(recordPracticeDone(readPracticeProgress(), question.id, new Date()))
  const { ledger, earned } = claimLesson(readLedger(), practiceClayId(question.id), new Date())
  const claySaved = earned === 0 || saveLedger(ledger)
  if (earned > 0 && claySaved) announceClayChange()
  return { progressSaved, clayEarned: earned, claySaved }
}

function BackLink() {
  return <a href={listHref} className="inline-flex min-h-11 items-center text-sm font-bold text-muted-foreground hover:text-foreground">← Back to ASL lessons</a>
}

// Why a practice address shows nothing: no reply, a reply without a unit list, or a list
// that no longer has this question.
const notFoundText: Record<Exclude<CatalogStatus, 'loading'>, { title: string; body: string }> = {
  offline: { title: 'This practice couldn’t load', body: 'The ASL service didn’t answer, so its practice list isn’t here right now. Your progress is safe, and the built-in lessons still open.' },
  'no-catalog': { title: 'This practice isn’t on this server', body: 'The ASL service is running but didn’t send its unit list. Your progress is safe, and the built-in lessons still open.' },
  ready: { title: 'Practice not found', body: 'It may have been moved or removed from the course. Your progress is safe.' },
}

function NotFound({ status }: { status: Exclude<CatalogStatus, 'loading'> }) {
  const text = notFoundText[status]
  return (
    <section className="rounded-xl border bg-card p-6 shadow-card sm:p-8">
      <BackLink />
      <h1 className="mt-3 text-3xl">{text.title}</h1>
      <p className="mt-2 text-muted-foreground">{text.body}</p>
      <div className="mt-5 flex flex-wrap gap-3">
        {status !== 'ready' && <button type="button" onClick={() => void loadAslCatalog()} className="min-h-12 rounded-lg bg-primary px-5 py-3 font-bold text-primary-foreground">Try again</button>}
        <a href={listHref} className={secondaryLink}>See ASL lessons</a>
      </div>
    </section>
  )
}

// One catalog question at "#/lesson/asl/practice/<id>". lessonRuns: the ASL lesson progress,
// used only to suggest what comes next.
export default function AslPractice({ questionId, lessonRuns }: { questionId: string; lessonRuns: ProgressMap }) {
  const catalog = useAslCatalog()
  const known = useAslAvailability()
  const [practice, setPractice] = useState(readPracticeProgress)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  // Bumped by "Practice again" so the camera try starts over with a fresh draft.
  const [tryNumber, setTryNumber] = useState(0)

  if (catalog.status === 'loading') return <p role="status" className="rounded-xl border bg-card p-6 font-semibold shadow-card">Loading this practice…</p>
  // Only the service's own practice: the fixed lessons are on the ASL climb.
  const units = buildAslCourse(catalog.units, [])
  const found = findPractice(units, questionId)
  if (!found) return <NotFound status={catalog.status} />

  const { unit, question } = found
  const status = practiceStatus(question, known)
  const checks = { lessonRuns, practice, known }
  const position = unit.items.findIndex((item) => item.type === 'practice' && item.question.id === question.id)
  const item = unit.items[position]
  const next = itemAfter(units, item.key, checks)
  const doneBefore = Boolean(practice[question.id])
  const cannotCheck = !question.modelSupportsTargets

  function complete() {
    setOutcome(saveCompletion(question))
    setPractice(readPracticeProgress())
  }

  function practiceAgain() {
    setOutcome(null)
    setTryNumber((value) => value + 1)
  }

  return (
    <div>
      <header className="mb-7">
        <BackLink />
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold tracking-widest text-muted-foreground uppercase">ASL · {flowStepNames[flowStepOf(item)]}</p>
            <h1 className="mt-2 text-3xl">{unit.title}</h1>
          </div>
          <span className="text-sm font-bold text-muted-foreground">Activity {position + 1} of {unit.items.length}</span>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <AvailabilityBadge status={status} />
          {doneBefore && <span className="inline-block rounded-full border border-success bg-success/15 px-3 py-1 text-xs font-extrabold">✓ Verified before</span>}
        </div>
      </header>

      {cannotCheck ? (
        <section className="rounded-xl border bg-card p-5 shadow-card sm:p-8">
          <h2 className="text-2xl">{question.prompt}</h2>
          <p className="mt-3">The recognizer can’t check this one yet, so it can’t be practiced or counted here. It will open on its own once a model supports it.</p>
        </section>
      ) : (
        <SentenceSigning key={`${question.id}:${tryNumber}`} exerciseId={question.exerciseId} prompt={question.prompt}
          activity={question.kind === 'word-signing' ? 'sentence' : 'fingerspelling'} onComplete={complete} />
      )}

      {outcome && (
        <section role="status" className="mt-6 rounded-xl border border-success bg-success/15 p-5 shadow-card">
          <p className="flex items-center gap-3 font-heading text-2xl font-semibold"><span aria-hidden="true">✓</span>Verified</p>
          <p className="mt-1 text-sm">
            {outcome.progressSaved ? 'Saved to your ASL progress.' : 'This device couldn’t save it. Check that site storage is allowed.'}
          </p>
          {outcome.clayEarned > 0 && (
            <p className="mt-3 inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1.5 font-extrabold text-clay-text">
              {outcome.claySaved ? <><ClayBall className="size-5" />+{outcome.clayEarned} clay</> : 'You earned clay, but this device couldn’t save it.'}
            </p>
          )}
        </section>
      )}

      <footer className="mt-6 flex flex-wrap items-center gap-3">
        {outcome && next && <a href={itemHref(next)} className={primaryLink}>Next: {itemTitle(next)} →</a>}
        {outcome && <button type="button" onClick={practiceAgain} className="min-h-12 rounded-lg border bg-card px-5 py-3 font-bold hover:bg-secondary">Practice again</button>}
        {(!outcome || !next) && <a href={listHref} className={outcome || cannotCheck ? secondaryLink : 'inline-flex min-h-11 items-center px-2 text-sm text-muted-foreground underline underline-offset-4'}>{outcome || cannotCheck ? 'Back to ASL lessons' : 'Leave for now'}</a>}
        {cannotCheck && next && <a href={itemHref(next)} className={primaryLink}>Go to: {itemTitle(next)} →</a>}
      </footer>
    </div>
  )
}
