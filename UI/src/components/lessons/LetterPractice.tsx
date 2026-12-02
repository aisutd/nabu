import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { apiUrl } from '../../api/backend'
import { request } from '../../api/pronounciation'
import { reportAslAvailability } from '../../hooks/use_asl_availability'
import useAslCamera from '../../hooks/use_asl_camera'
import type { AslCamera } from '../../hooks/use_asl_camera'
import type { CameraView } from '../../data/browser_camera'
import { isHandshapeLetter } from '../../data/lessons'
import type { Question } from '../../data/lessons'
import BrowserCameraPreview from './BrowserCameraPreview'
import HandshapePicture from './HandshapePicture'

const card = 'rounded-xl border bg-card p-5 shadow-card sm:p-6'
const button = 'min-h-11 rounded-lg bg-primary px-4 py-2 font-bold text-primary-foreground disabled:opacity-40'

type SigningQuestion = Extract<Question, { kind: 'signing' }>
type HandwritingQuestion = Extract<Question, { kind: 'handwriting' }>
type SigningState = { letter: string | null; error: string | null }

export function SigningPractice({ question, onCheck }: {
  question: SigningQuestion; onCheck: (letter: string) => void
}) {
  const camera = useAslCamera<SigningState>()
  if (camera.source === 'browser') return <BrowserSigningPractice question={question} onCheck={onCheck} camera={camera} />
  if (camera.source === 'offline') return <SigningCard question={question}><SigningOffline onRetry={camera.checkAgain} /></SigningCard>
  if (camera.source === 'checking') return <SigningCard question={question}><p role="status" className="p-4 text-center text-sm text-muted-foreground">Connecting to the camera…</p></SigningCard>
  return <HostSigningPractice question={question} onCheck={onCheck} />
}

// The written cue, with the handshape drawing beside it when there is one.
function SigningCue({ question }: { question: SigningQuestion }) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-4">
      {isHandshapeLetter(question.letter) && <HandshapePicture letter={question.letter} />}
      <p className="min-w-0 flex-1 basis-48 text-muted-foreground">{question.cue}</p>
    </div>
  )
}

function SigningCard({ question, children, footer }: { question: SigningQuestion; children: ReactNode; footer?: ReactNode }) {
  return (
    <section className={card}>
      <h2 className="text-2xl">{question.prompt}</h2>
      <SigningCue question={question} />
      <div className="mt-4">{children}</div>
      {footer}
    </section>
  )
}

function SigningOffline({ onRetry }: { onRetry: () => void }) {
  useEffect(() => { reportAslAvailability({ service: 'down' }) }, [])
  return (
    <div role="status" className="grid aspect-video max-h-80 place-items-center rounded-lg bg-secondary p-4 text-center text-sm">
      <div>
        <p className="font-semibold">Can’t reach the sign reader, so there’s no camera picture right now.</p>
        <button type="button" onClick={onRetry} className="mt-3 min-h-11 rounded-lg border bg-card px-4 py-2 font-bold hover:bg-secondary">Try again</button>
      </div>
    </div>
  )
}

function LetterCheck({ detected, onCheck }: { detected: string | null | undefined; onCheck: () => void }) {
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <span className="rounded-lg bg-secondary px-4 py-2 text-sm font-bold">Current letter: {detected || '—'}</span>
      <button type="button" className={button} disabled={!detected} onClick={onCheck}>
        Check my sign
      </button>
    </div>
  )
}

// The newest picture's letter, or nothing when the camera or reader has a problem.
function liveLetter(view: CameraView<SigningState>): string | null {
  if (view.status !== 'live' || view.problem || !view.state || view.state.error) return null
  return view.state.letter
}

// The learner's own camera: pictures go to the sign reader, and each reply carries the letter.
function BrowserSigningPractice({ question, onCheck, camera }: {
  question: SigningQuestion; onCheck: (letter: string) => void; camera: AslCamera<SigningState>
}) {
  const { turnOff } = camera
  useEffect(() => { reportAslAvailability({ service: 'up' }) }, [])

  const detected = liveLetter(camera.view)
  // Read again at the moment of the click, so a letter from before a failed picture is never sent.
  function check() {
    const letter = liveLetter(camera.latest())
    if (!letter) return
    const answer = letter.toUpperCase()
    // A match finishes this question, so the camera can be let go straight away.
    if (answer === question.letter) turnOff()
    onCheck(answer)
  }

  return (
    <SigningCard question={question} footer={<LetterCheck detected={detected} onCheck={check} />}>
      <BrowserCameraPreview camera={camera} label="Your camera, mirrored" onTurnOn={camera.turnOn} />
      {camera.view.status === 'live' && camera.view.state?.error && <p role="status" className="mt-3 text-sm font-semibold">The sign reader isn’t reading your picture yet.</p>}
    </SigningCard>
  )
}

// An older sign reader that uses its own webcam.
function HostSigningPractice({ question, onCheck }: {
  question: SigningQuestion; onCheck: (letter: string) => void
}) {
  const [state, setState] = useState<SigningState>()
  const [offline, setOffline] = useState(false)
  // Bumped by Try again: restarting the effect asks straight away instead of waiting out the backoff.
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    let delay = 250
    let timer: number | undefined
    async function poll() {
      try {
        const result = await request<SigningState>('/asl-api/state', { signal: controller.signal, cache: 'no-store' })
        if (controller.signal.aborted) return
        setState(result)
        setOffline(false)
        reportAslAvailability({ service: 'up' })
        delay = 250
      } catch {
        if (controller.signal.aborted) return
        setOffline(true)
        // No answer at all: Home's Continue can then pass over camera activities for now.
        reportAslAvailability({ service: 'down' })
        delay = Math.min(10_000, Math.max(1000, delay * 2))
      }
      timer = window.setTimeout(poll, delay)
    }
    void poll()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [attempt])

  const detected = offline || state?.error ? null : state?.letter
  return (
    <section className={card}>
      <h2 className="text-2xl">{question.prompt}</h2>
      <SigningCue question={question} />
      <div className="mt-4 grid aspect-video max-h-80 place-items-center overflow-hidden rounded-lg bg-secondary">
        {state && !offline && !state.error
          ? <img src={apiUrl('/asl-api/stream')} alt="Live ASL camera preview" className="size-full min-h-0 object-contain" />
          : <div role="status" className="p-4 text-center text-sm">
            {offline ? <>
              <p className="font-semibold">Can’t reach the sign reader, so there’s no camera picture right now.</p>
              <button type="button" onClick={() => setAttempt((value) => value + 1)} className="mt-3 min-h-11 rounded-lg border bg-card px-4 py-2 font-bold hover:bg-secondary">Try again</button>
            </> : <p className="text-muted-foreground">{state?.error ? 'The camera isn’t sending a picture yet.' : 'Connecting to the camera…'}</p>}
          </div>}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <span className="rounded-lg bg-secondary px-4 py-2 text-sm font-bold">Current letter: {detected || '—'}</span>
        <button type="button" className={button} disabled={!detected} onClick={() => { if (detected) onCheck(detected.toUpperCase()) }}>
          Check my sign
        </button>
      </div>
    </section>
  )
}

// The handwriting checker's two services: "grade" gives a shape similarity (what the lesson
// scores), "review" marks where the strokes differ most (points and circle sizes, in image pixels).
type Markers = [points: [number, number][], sizes: number[]]
type HandwritingCheck = 'grade' | 'review'

const checkerUnreachable = 'Couldn’t reach the handwriting checker. Try again in a moment.'

// A 422 carries the checker's own reason (for example, no letter found in the picture), which
// is worth showing. Anything else gets one plain message instead of a status code.
async function checkHandwriting<T>(check: HandwritingCheck, file: File, letter: string, signal: AbortSignal): Promise<T> {
  const body = new FormData()
  body.append('file', file)
  body.append('expected', letter)
  let response: Response
  try {
    response = await fetch(apiUrl(`/ocr/errorfinder/${check}`), { method: 'POST', body, signal })
  } catch {
    throw new Error(checkerUnreachable)
  }
  if (response.status === 422) {
    const reply = await response.json().catch(() => null)
    throw new Error(typeof reply?.detail === 'string' ? reply.detail : 'The checker couldn’t read this picture. Try a clearer photo of one letter.')
  }
  if (!response.ok) throw new Error(checkerUnreachable)
  try {
    return await response.json() as T
  } catch {
    throw new Error(checkerUnreachable)
  }
}

function isValidMarkers(value: unknown): value is Markers {
  return Array.isArray(value) && Array.isArray(value[0]) && Array.isArray(value[1]) && value[0].length === value[1].length
}

export function HandwritingPractice({ question, onReview, onReset, onBusyChange }: {
  question: HandwritingQuestion; onReview: (similarity: number) => void; onReset: () => void; onBusyChange: (busy: boolean) => void
}) {
  const [sample, setSample] = useState<{ file: File; url: string }>()
  const [imageSize, setImageSize] = useState<{ width: number; height: number }>()
  const [markers, setMarkers] = useState<Markers>()
  const [pending, setPending] = useState<HandwritingCheck>()
  const [referenceFailed, setReferenceFailed] = useState(false)
  const [error, setError] = useState('')
  const requestRef = useRef<AbortController | null>(null)

  useEffect(() => () => { requestRef.current?.abort() }, [])
  useEffect(() => () => { if (sample) URL.revokeObjectURL(sample.url) }, [sample])

  async function runCheck(check: HandwritingCheck) {
    if (!sample || requestRef.current) return
    const controller = new AbortController()
    requestRef.current = controller
    setPending(check)
    onBusyChange(true)
    setError('')
    try {
      if (check === 'grade') {
        const result = await checkHandwriting<{ similarity: number }>('grade', sample.file, question.letter, controller.signal)
        if (!Number.isFinite(result.similarity) || result.similarity < 0 || result.similarity > 100) throw new Error(checkerUnreachable)
        if (!controller.signal.aborted) onReview(result.similarity)
      } else {
        const result = await checkHandwriting<unknown>('review', sample.file, question.letter, controller.signal)
        if (!isValidMarkers(result)) throw new Error(checkerUnreachable)
        if (!controller.signal.aborted) setMarkers(result)
      }
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : checkerUnreachable)
    } finally {
      requestRef.current = null
      if (!controller.signal.aborted) {
        setPending(undefined)
        onBusyChange(false)
      }
    }
  }

  return (
    <section className={card}>
      <h2 className="text-2xl">{question.prompt}</h2>
      <p className="mt-2 text-muted-foreground">Write one letter on plain paper and upload a clear PNG.</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
          <h3 className="mb-2 text-lg">Reference</h3>
          <div className="relative grid aspect-video place-items-center rounded-lg bg-secondary font-heading text-7xl">
            {referenceFailed ? question.letter : <img src={apiUrl(`/ocr/reference?expected=${encodeURIComponent(question.letter)}`)}
              alt={`Reference glyph ${question.letter}`} onError={() => setReferenceFailed(true)}
              className="absolute inset-0 m-auto size-1/3 object-contain" />}
          </div>
        </div>
        <div>
          <h3 className="mb-2 text-lg">Your handwriting</h3>
          <div className="relative grid aspect-video place-items-center overflow-hidden rounded-lg bg-secondary">
            {sample ? <img src={sample.url} alt="Your handwriting sample" className="absolute inset-0 size-full object-contain"
              onLoad={(event) => setImageSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
              onError={() => { setSample(undefined); setError('This PNG couldn’t be opened. Try saving it again.') }} />
              : <p className="p-4 text-center text-sm text-muted-foreground">Your sample will appear here.</p>}
            {/* Same scaling as the picture (object-contain and the SVG default both fit and centre). */}
            {sample && markers && imageSize && (
              <svg className="pointer-events-none absolute inset-0 size-full text-destructive" role="img" aria-label={`${markers[0].length} places where your strokes differ most`}
                viewBox={`0 0 ${imageSize.width} ${imageSize.height}`}>
                {markers[0].map(([x, y], index) => (
                  <circle key={index} cx={x} cy={y} r={markers[1][index] / 2}
                    fill="currentColor" fillOpacity=".15" stroke="currentColor" strokeWidth="3" vectorEffect="non-scaling-stroke" />
                ))}
              </svg>
            )}
          </div>
        </div>
      </div>
      <label className="mt-4 block text-sm font-bold">Upload PNG
        <input type="file" disabled={Boolean(pending)} accept="image/png,.png" className="mt-2 block min-h-11 max-w-full text-sm file:mr-2 file:min-h-11 file:rounded-lg file:border-0 file:bg-secondary file:px-3 file:py-2"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (!file) return
            onReset()
            setMarkers(undefined)
            setImageSize(undefined)
            if (!/\.png$/i.test(file.name) && file.type !== 'image/png') {
              setSample(undefined)
              setError('Choose a PNG file.')
              return
            }
            setSample({ file, url: URL.createObjectURL(file) })
            setError('')
          }} />
      </label>
      <div className="mt-4 flex flex-wrap gap-3">
        <button type="button" className={button} disabled={!sample || Boolean(pending)} onClick={() => void runCheck('grade')}>
          {pending === 'grade' ? 'Checking…' : 'Check my handwriting'}
        </button>
        <button type="button" disabled={!sample || !imageSize || Boolean(pending)} onClick={() => void runCheck('review')}
          className="min-h-11 rounded-lg border bg-card px-4 py-2 font-bold hover:bg-secondary disabled:opacity-40">
          {pending === 'review' ? 'Looking…' : 'Show where it differs'}
        </button>
      </div>
      {markers && (
        <p role="status" className="mt-3 text-sm">
          {markers[0].length ? 'Circled areas show where your strokes differ most from the reference.' : 'No big differences found. Nice and close!'}
        </p>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
    </section>
  )
}
