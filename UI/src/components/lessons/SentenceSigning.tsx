import { useEffect, useRef, useState } from 'react'
import { apiUrl } from '../../api/backend'
import { aslExerciseApiFor } from '../../api/asl_exercises'
import type { DraftWord } from '../../api/asl_exercises'
import { createSigningSession, draftPartName, spellingHint } from '../../data/sentence_signing'
import type { DraftActivity, SigningProblem, SigningView } from '../../data/sentence_signing'
import useAslAvailability, { reportAslAvailability } from '../../hooks/use_asl_availability'
import useAslCamera from '../../hooks/use_asl_camera'
import BrowserCameraPreview from './BrowserCameraPreview'

// One camera try through the draft API: start, live matches while polling, then an explicit
// Verify. activity: whole-word signs ("sentence") or a fingerspelled word. anyOrder: only for
// checks known to accept the signs in any order; others may need them in the order shown.
type Props = { exerciseId: string; prompt: string; activity?: DraftActivity; anyOrder?: boolean; onComplete: (words: DraftWord[]) => void }

const buttonPrimary = 'min-h-12 rounded-lg bg-primary px-6 py-3 font-bold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-40'
const buttonSecondary = 'min-h-11 rounded-lg border bg-card px-4 py-2 font-bold hover:bg-secondary'

// Signing in the order shown passes either kind of check, so it's the safe advice when the
// order rule isn't known. A fingerspelled word usually arrives as one chip for the whole word.
function instructionText(activity: DraftActivity, anyOrder: boolean, words: DraftWord[]): string {
  if (activity === 'sentence') {
    return anyOrder
      ? 'Sign each word to the camera, in any order. Each one turns blue with a ✓ when it’s recognized.'
      : 'Sign the words to the camera in the order shown. Each one turns blue with a ✓ when it’s recognized.'
  }
  if (words.length > 1) {
    const part = draftPartName(words, activity)
    return `Fingerspell to the camera. Each ${part} turns blue with a ✓ when it’s recognized; then choose Verify.`
  }
  return 'Fingerspell the whole word to the camera. It turns blue with a ✓ once the whole word is recognized; then choose Verify.'
}

// Plain words for every problem; the matched parts are never thrown away by them.
function problemText(problem: SigningProblem, activity: DraftActivity, fingerspellingWorks: boolean): string {
  switch (problem) {
    case 'service-down': return 'The ASL service isn’t running, so the camera can’t start. Try again once it’s on.'
    case 'unavailable': return activity === 'sentence'
      ? `Sentence practice isn’t available right now.${fingerspellingWorks ? ' Fingerspelling still works.' : ''}`
      : 'This fingerspelling check isn’t available right now. The letter lessons may still work.'
    case 'missing': return 'This exercise isn’t available on the server. Your progress is safe, and other activities may still work.'
    case 'busy': return 'The camera is busy with another exercise. Close it, then try again.'
    case 'expired': return 'That try timed out. Start again when you’re ready.'
    case 'camera': return 'The camera isn’t sending a picture. What’s recognized so far is kept, and Verify comes back when it reconnects.'
    case 'connection': return 'Lost touch with the sign reader. What’s recognized so far is kept while it reconnects.'
    case 'submit-lost': return 'Couldn’t confirm your answer. Your progress in this try is kept: choose Verify again.'
  }
}

function WordChip({ word }: { word: DraftWord }) {
  // Red fill, a ✓ and the words "recognized" / "not yet": colour is never the only signal.
  return (
    <li className={`flex min-h-12 items-center gap-2 rounded-lg border-2 px-4 py-2 font-heading text-xl font-semibold ${word.matched ? 'border-progress-fill-edge bg-progress-fill text-progress-fill-foreground' : 'border-dashed bg-card'}`}>
      {word.matched && <span aria-hidden="true">✓</span>}
      {word.text}
      <span className="sr-only">{word.matched ? ', recognized' : ', not yet recognized'}</span>
    </li>
  )
}

export default function SentenceSigning({ exerciseId, prompt, activity = 'sentence', anyOrder = false, onComplete }: Props) {
  const [view, setView] = useState<SigningView>({ status: 'idle', words: [], problem: null, announcement: '', canVerify: false, spelling: null })
  const session = useRef<ReturnType<typeof createSigningSession> | null>(null)
  const tryAgainButton = useRef<HTMLButtonElement>(null)
  const completeHandler = useRef(onComplete)
  const { fingerspellingWorks } = useAslAvailability()
  const [streamFailed, setStreamFailed] = useState(false)
  const camera = useAslCamera<unknown>()
  const { source, capability, turnOn, turnOff } = camera
  const browser = source === 'browser'
  const cameraLive = camera.view.status === 'live'
  // Set by "Sign now" in browser mode: the draft starts once the camera session is open.
  const startWhenLive = useRef(false)

  useEffect(() => { completeHandler.current = onComplete }, [onComplete])

  // One session per visit to this question, made once the service said where pictures come
  // from. Leaving stops polling, cancels the draft, and unmounting removes the camera view, so
  // nothing keeps running in the background.
  useEffect(() => {
    if (source === 'checking') return
    const created = createSigningSession({
      exerciseId,
      activity,
      api: aslExerciseApiFor(capability),
      newId: () => crypto.randomUUID(),
      wait: (ms, fn) => { const timer = window.setTimeout(fn, ms); return () => window.clearTimeout(timer) },
      onChange: setView,
      onComplete: (words) => {
        // Graded complete: the camera isn't needed any more.
        turnOff()
        completeHandler.current(words)
      },
    })
    session.current = created
    return () => {
      created.stop()
      if (session.current === created) session.current = null
    }
  }, [exerciseId, activity, source, capability, turnOff])

  // The draft opens only after the camera session does, so its first picture is already there.
  useEffect(() => {
    if (!startWhenLive.current) return
    if (camera.view.status === 'live') void session.current?.start()
    if (camera.view.status === 'live' || camera.view.status === 'failed') startWhenLive.current = false
  }, [camera.view.status])

  // Starts a fresh draft, turning the camera on first when it's the learner's own.
  function startTry() {
    session.current?.stop()
    if (browser && !cameraLive) {
      startWhenLive.current = true
      turnOn()
      return
    }
    void session.current?.start()
  }

  function verify() {
    if (browser && (!cameraLive || camera.view.problem)) return
    void session.current?.verify()
  }

  // Tell the rest of the app what this try proved about availability. A fingerspelling
  // draft that won't start says nothing about the other fingerspelling checks, and one
  // missing exercise says nothing about the others: it only proves the server answered.
  useEffect(() => {
    if (view.problem === 'service-down') reportAslAvailability({ service: 'down' })
    else if (view.problem === 'missing') reportAslAvailability({ service: 'up' })
    else if (view.problem === 'unavailable' && activity === 'sentence') reportAslAvailability({ service: 'up', sentence: 'unavailable' })
    else if (view.status === 'signing') reportAslAvailability(activity === 'sentence' ? { service: 'up', sentence: 'works' } : { service: 'up', fingerspellingWorks: true })
  }, [view.status, view.problem, activity])

  useEffect(() => {
    if (view.status === 'incomplete' || view.status === 'failed') turnOff()
  }, [view.status, turnOff])

  // After an incomplete result, keyboard focus goes to the way forward.
  useEffect(() => {
    if (view.status === 'incomplete') tryAgainButton.current?.focus()
  }, [view.status])

  const drafting = view.status === 'signing' || view.status === 'verifying'
  const cameraStarting = browser && camera.view.status === 'starting'
  // With the learner's own camera, nothing is verified while its pictures aren't arriving.
  const cameraBlocked = browser && (!cameraLive || Boolean(camera.view.problem))
  const showWords = view.words.length > 0
  const missing = view.words.filter((word) => !word.matched).map((word) => `“${word.text}”`)
  const startLabel = view.problem === 'expired' ? 'Start again' : view.status === 'failed' ? 'Try again' : activity === 'sentence' ? 'Sign now' : 'Fingerspell now'
  const part = draftPartName(view.words, activity)

  return (
    <section className="rounded-xl border bg-card p-5 shadow-card sm:p-8">
      <h2 className="text-2xl">{prompt}</h2>
      <p className="mt-2 text-muted-foreground">{instructionText(activity, anyOrder, view.words)}</p>

      {showWords && (
        <ol aria-label={`${part.charAt(0).toUpperCase()}${part.slice(1)}s to make`} className="mt-5 flex flex-wrap gap-3">
          {view.words.map((word) => <WordChip key={word.index} word={word} />)}
        </ol>
      )}

      {/* The camera view sits directly under the question, only while a draft is open (or, for
          the learner's own camera, from the moment it's turned on). A camera retry keeps the
          open draft; with no draft it starts one once the camera is back. */}
      {browser && (drafting || camera.view.status !== 'idle') && (
        <div className="mt-5">
          <BrowserCameraPreview camera={camera} label="Your camera, mirrored" onRetry={drafting ? turnOn : startTry} />
        </div>
      )}
      {!browser && drafting && (
        <div className="mt-5 overflow-hidden rounded-lg border bg-foreground">
          {streamFailed
            ? <p className="p-6 text-center text-sm font-semibold text-card">The camera view isn’t showing here, but your signs can still be recognized.</p>
            : <img src={apiUrl('/asl-api/stream')} alt="Live camera view from the sign reader" onError={() => setStreamFailed(true)} className="mx-auto max-h-80 w-full object-contain" />}
        </div>
      )}

      {/* Always present, so screen readers hear each change in the count. */}
      <p role="status" className={view.announcement ? 'mt-4 font-bold' : 'sr-only'}>{view.announcement}</p>
      {/* Fingerspelling only: what the camera read, and the word it was probably meant to be. */}
      {activity === 'fingerspelling' && spellingHint(view.spelling) && (
        <p className="mt-2 text-lg font-semibold">{spellingHint(view.spelling)}</p>
      )}
      {view.problem && <p role="alert" className="mt-3 rounded-lg border border-warning bg-warning/15 p-3 text-sm font-semibold">{problemText(view.problem, activity, fingerspellingWorks)}</p>}
      {view.status === 'incomplete' && <p className="mt-3 text-sm font-semibold">Not yet: {missing.join(' and ')} still {missing.length === 1 ? 'needs' : 'need'} {activity === 'sentence' ? 'a sign' : 'to be recognized'}. Try again with a fresh start.</p>}

      <div className="mt-5 flex flex-wrap items-center gap-3">
        {(view.status === 'idle' || view.status === 'failed' || view.status === 'starting') && (
          <button type="button" onClick={startTry} disabled={view.status === 'starting' || cameraStarting || source === 'checking'} className={buttonPrimary}>
            {view.status === 'starting' || cameraStarting ? 'Starting the camera…' : startLabel}
          </button>
        )}
        {drafting && (
          <button type="button" onClick={verify} disabled={!view.canVerify || cameraBlocked} className={buttonPrimary}>
            {view.status === 'verifying' ? 'Verifying…' : 'Verify'}
          </button>
        )}
        {view.status === 'incomplete' && <button ref={tryAgainButton} type="button" onClick={startTry} className={buttonSecondary}>Try again</button>}
      </div>
    </section>
  )
}
