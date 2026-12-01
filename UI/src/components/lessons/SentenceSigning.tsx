import { useEffect, useRef, useState } from 'react'
import { apiUrl } from '../../api/backend'
import { aslExerciseApi } from '../../api/asl_exercises'
import type { DraftWord } from '../../api/asl_exercises'
import type { Question } from '../../data/lessons'
import { createSigningSession } from '../../data/sentence_signing'
import type { SigningProblem, SigningView } from '../../data/sentence_signing'
import useAslAvailability, { reportAslAvailability } from '../../hooks/use_asl_availability'

type SentenceQuestion = Extract<Question, { kind: 'sentence-signing' }>
type Props = { question: SentenceQuestion; onComplete: (words: DraftWord[]) => void }

const buttonPrimary = 'min-h-12 rounded-lg bg-primary px-6 py-3 font-bold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-40'
const buttonSecondary = 'min-h-11 rounded-lg border bg-card px-4 py-2 font-bold hover:bg-secondary'

// Plain words for every problem; the matched signs are never thrown away by them.
function problemText(problem: SigningProblem, fingerspellingWorks: boolean): string {
  switch (problem) {
    case 'service-down': return 'The ASL service isn’t running, so the camera can’t start. Try again once it’s on.'
    case 'unavailable': return `Sentence practice isn’t available right now.${fingerspellingWorks ? ' Fingerspelling still works.' : ''}`
    case 'busy': return 'The camera is busy with another exercise. Close it, then try again.'
    case 'expired': return 'That try timed out. Start again when you’re ready.'
    case 'camera': return 'The camera isn’t sending a picture. Your recognized signs are kept, and Verify comes back when it reconnects.'
    case 'connection': return 'Lost touch with the sign reader. Your recognized signs are kept while it reconnects.'
    case 'submit-lost': return 'Couldn’t confirm your answer. Your signs are kept: choose Verify again.'
  }
}

function WordChip({ word }: { word: DraftWord }) {
  // Blue fill, a ✓ and the words "recognized" / "not yet": colour is never the only signal.
  return (
    <li className={`flex min-h-12 items-center gap-2 rounded-lg border-2 px-4 py-2 font-heading text-xl font-semibold ${word.matched ? 'border-water-surface bg-water' : 'border-dashed bg-card'}`}>
      {word.matched && <span aria-hidden="true">✓</span>}
      {word.text}
      <span className="sr-only">{word.matched ? ', recognized' : ', not yet recognized'}</span>
    </li>
  )
}

export default function SentenceSigning({ question, onComplete }: Props) {
  const [view, setView] = useState<SigningView>({ status: 'idle', words: [], problem: null, announcement: '', canVerify: false })
  const session = useRef<ReturnType<typeof createSigningSession> | null>(null)
  const tryAgainButton = useRef<HTMLButtonElement>(null)
  const completeHandler = useRef(onComplete)
  const { fingerspellingWorks } = useAslAvailability()
  const [streamFailed, setStreamFailed] = useState(false)

  useEffect(() => { completeHandler.current = onComplete }, [onComplete])

  // One session per visit to this question. Leaving stops polling, cancels the draft, and
  // unmounting removes the camera view, so nothing keeps running in the background.
  useEffect(() => {
    const created = createSigningSession({
      exerciseId: question.exerciseId,
      api: aslExerciseApi,
      newId: () => crypto.randomUUID(),
      wait: (ms, fn) => { const timer = window.setTimeout(fn, ms); return () => window.clearTimeout(timer) },
      onChange: setView,
      onComplete: (words) => completeHandler.current(words),
    })
    session.current = created
    return () => created.stop()
  }, [question.exerciseId])

  // Tell the rest of the app what this try proved about availability.
  useEffect(() => {
    if (view.problem === 'service-down') reportAslAvailability({ service: 'down' })
    else if (view.problem === 'unavailable') reportAslAvailability({ service: 'up', sentence: 'unavailable' })
    else if (view.status === 'signing') reportAslAvailability({ service: 'up', sentence: 'works' })
  }, [view.status, view.problem])

  // After an incomplete result, keyboard focus goes to the way forward.
  useEffect(() => {
    if (view.status === 'incomplete') tryAgainButton.current?.focus()
  }, [view.status])

  const drafting = view.status === 'signing' || view.status === 'verifying'
  const showWords = view.words.length > 0
  const missing = view.words.filter((word) => !word.matched).map((word) => `“${word.text}”`)
  const startLabel = view.problem === 'expired' ? 'Start again' : view.status === 'failed' ? 'Try again' : 'Sign now'

  return (
    <section className="rounded-xl border bg-card p-5 shadow-card sm:p-8">
      <h2 className="text-2xl">{question.prompt}</h2>
      <p className="mt-2 text-muted-foreground">Sign each word to the camera, in any order. Each one turns blue with a ✓ when it’s recognized.</p>

      {showWords && (
        <ol aria-label="Signs to make" className="mt-5 flex flex-wrap gap-3">
          {view.words.map((word) => <WordChip key={word.index} word={word} />)}
        </ol>
      )}

      {/* The camera view sits directly under the question, only while a draft is open. */}
      {drafting && (
        <div className="mt-5 overflow-hidden rounded-lg border bg-foreground">
          {streamFailed
            ? <p className="p-6 text-center text-sm font-semibold text-card">The camera view isn’t showing here, but your signs can still be recognized.</p>
            : <img src={apiUrl('/asl-api/stream')} alt="Live camera view from the sign reader" onError={() => setStreamFailed(true)} className="mx-auto max-h-80 w-full object-contain" />}
        </div>
      )}

      {/* Always present, so screen readers hear each change in the count. */}
      <p role="status" className={view.announcement ? 'mt-4 font-bold' : 'sr-only'}>{view.announcement}</p>
      {view.problem && <p role="alert" className="mt-3 rounded-lg border border-warning bg-warning/15 p-3 text-sm font-semibold">{problemText(view.problem, fingerspellingWorks)}</p>}
      {view.status === 'incomplete' && <p className="mt-3 text-sm font-semibold">Not yet: {missing.join(' and ')} still {missing.length === 1 ? 'needs' : 'need'} a sign. Try again with a fresh start.</p>}

      <div className="mt-5 flex flex-wrap items-center gap-3">
        {(view.status === 'idle' || view.status === 'failed' || view.status === 'starting') && (
          <button type="button" onClick={() => void session.current?.start()} disabled={view.status === 'starting'} className={buttonPrimary}>
            {view.status === 'starting' ? 'Starting the camera…' : startLabel}
          </button>
        )}
        {drafting && (
          <button type="button" onClick={() => void session.current?.verify()} disabled={!view.canVerify} className={buttonPrimary}>
            {view.status === 'verifying' ? 'Verifying…' : 'Verify'}
          </button>
        )}
        {view.status === 'incomplete' && <button ref={tryAgainButton} type="button" onClick={() => session.current?.tryAgain()} className={buttonSecondary}>Try again</button>}
      </div>
    </section>
  )
}
