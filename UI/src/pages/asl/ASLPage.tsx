import { useEffect, useState } from 'react'
import { apiUrl } from '../../api/backend'
import { cameraHeaders } from '../../api/asl_camera'
import BrowserCameraPreview from '../../components/lessons/BrowserCameraPreview'
import LiveSentenceCard from '../../components/lessons/LiveSentenceCard'
import useAslCamera from '../../hooks/use_asl_camera'

type Prediction = { label: string; chance: number }
type DemoState = {
  mode: 'letter' | 'moving' | 'no_hand'
  text: string
  letter: string | null
  speed: number
  guesses: Prediction[]
  last_sign: Prediction | null
  signs_enabled: boolean
  error: string | null
}

const endpoint = apiUrl('/asl-api')
const modeLabels = { letter: 'Reading letter', moving: 'Reading motion', no_hand: 'No hand' }
const commands = [['space', 'Space'], ['backspace', 'Delete'], ['clear', 'Clear']] as const
const card = 'rounded-xl border bg-card p-5 shadow-card'

function confidence(chance: number) {
  return `${Math.round(chance * 100)}%`
}

// Plain words first; the address and failure reason are kept under Details for whoever
// is setting up the computer.
function UnreachableNotice({ tried, failure, retrying, onRetry }: { tried: string; failure: string; retrying: boolean; onRetry: () => void }) {
  return (
    <section role="alert" className={card}>
      <h2 className="font-heading text-xl font-semibold">Can’t reach the sign reader</h2>
      <p className="mt-2">The sign reader isn’t answering, so there’s no camera picture right now. Make sure it’s running, then choose Try again.</p>
      {/* aria-disabled rather than disabled, so keyboard focus stays on the button while it retries. */}
      <button type="button" aria-disabled={retrying} onClick={() => { if (!retrying) onRetry() }}
        className="mt-4 min-h-11 rounded-lg bg-primary px-5 py-2 font-bold text-primary-foreground aria-disabled:opacity-60 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-action">
        {retrying ? 'Trying again…' : 'Try again'}
      </button>
      <details className="mt-4 text-sm">
        <summary className="min-h-11 cursor-pointer py-3 font-bold">Technical details</summary>
        <p className="mt-1 text-muted-foreground">Tried <code>{endpoint}/{tried}</code>: {failure}. The page also checks again on its own every few seconds. If it keeps failing, start the ASL demo server (<code>asl/8_demo_server.py</code>) on the computer with the webcam.</p>
      </details>
    </section>
  )
}

export default function ASLPage() {
  // Host mode: the service's own webcam, read by polling /state. Browser mode: this device's
  // camera, where every picture's reply carries the same state.
  const camera = useAslCamera<DemoState>()
  const browser = camera.source === 'browser'
  const [hostState, setState] = useState<DemoState>()
  const [hostConnected, setConnected] = useState<boolean>()
  const [failure, setFailure] = useState('')
  const [retrying, setRetrying] = useState(false)
  // Bumped by Try again: restarting the effect polls straight away instead of waiting out the backoff.
  const [attempt, setAttempt] = useState(0)
  const [editError, setEditError] = useState('')
  const [editing, setEditing] = useState(false)

  useEffect(() => {
    if (camera.source !== 'host') return
    const controller = new AbortController()
    let timer: number | undefined
    let pollDelay = 250

    async function poll() {
      // Updated as each step succeeds, so a failure reports the step that broke.
      let reason = 'no reply (the service may be off or the network blocked)'
      try {
        const response = await fetch(`${endpoint}/state`, {
          cache: 'no-store',
          signal: controller.signal,
        })
        reason = `the server replied HTTP ${response.status}`
        if (!response.ok) throw new Error(reason)
        reason = 'the reply wasn’t readable JSON'
        const data: DemoState = await response.json()
        pollDelay = 250
        if (!controller.signal.aborted) {
          setState(data)
          setConnected(true)
          setRetrying(false)
        }
      } catch {
        pollDelay = Math.min(10_000, Math.max(1_000, pollDelay * 2))
        if (!controller.signal.aborted) {
          setFailure(reason)
          setConnected(false)
          setRetrying(false)
        }
      }
      if (!controller.signal.aborted) timer = window.setTimeout(poll, pollDelay)
    }

    void poll()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [attempt, camera.source])

  function retry() {
    if (camera.source === 'offline') {
      camera.checkAgain()
      return
    }
    setRetrying(true)
    setAttempt((value) => value + 1)
  }

  async function edit(command: typeof commands[number][0]) {
    setEditing(true)
    setEditError('')
    try {
      const response = await fetch(`${endpoint}/text/${command}`, { method: 'POST', headers: cameraHeaders(browser ? camera.capability : null) })
      if (!response.ok) throw new Error('Edit failed')
    } catch {
      setEditError('Couldn’t change the text. Try again in a moment.')
    } finally {
      setEditing(false)
    }
  }

  const browserLive = camera.view.status === 'live' && !camera.view.problem
  const state = browser ? camera.view.state ?? undefined : hostState
  const connected = browser ? (browserLive || undefined) : camera.source === 'offline' ? false : hostConnected
  const unreachable = connected === false
  const cameraError = unreachable ? null : state?.error
  const controlsOff = !connected || editing || Boolean(cameraError)
  const modeLabel = unreachable ? 'Not connected'
    : state ? modeLabels[state.mode]
    : browser && (camera.view.status === 'idle' || camera.view.status === 'failed') ? 'Camera off'
    : 'Connecting…'

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-heading text-4xl font-semibold">Live ASL recognition</h1>
          <p className="mt-2 text-muted-foreground">{browser ? 'Uses this device’s camera.' : 'Use the webcam on the computer running the ASL service.'}</p>
        </div>
        <span className="rounded-full bg-muted px-4 py-1.5 text-sm font-bold text-muted-foreground">
          {modeLabel}
        </span>
      </header>
      {unreachable && <UnreachableNotice tried={camera.source === 'offline' ? 'camera' : 'state'}
        failure={camera.source === 'offline' ? 'no usable reply (the service may be off or restarting)' : failure} retrying={retrying} onRetry={retry} />}
      <div className="grid items-start gap-6 lg:grid-cols-[3fr_2fr]">
        <section aria-label="Camera preview" className="overflow-hidden rounded-xl border bg-card shadow-card">
          {browser ? (
            <div className="p-3">
              <BrowserCameraPreview camera={camera} label="Your camera, mirrored" onTurnOn={camera.turnOn} />
              {cameraError && <p role="status" className="mt-3 text-sm font-semibold">The sign reader isn’t reading your picture yet.</p>}
            </div>
          ) : (
            <div className="relative grid aspect-video place-items-center bg-foreground/90">
              {connected && !cameraError && (
                <img className="absolute inset-0 size-full object-contain" src={`${endpoint}/stream`} alt="Live webcam with detected hand landmarks" />
              )}
              {unreachable && <p className="m-4 rounded-lg bg-card px-4 py-2 text-center text-sm font-semibold">No camera picture</p>}
              {cameraError && <p role="status" className="m-4 rounded-lg bg-card px-4 py-2 text-center text-sm font-semibold">The camera isn’t sending a picture.</p>}
            </div>
          )}
          {/* Outside the picture box, so a long message is never cut off on a phone. */}
          {cameraError && (
            <details className="border-b px-5 text-sm">
              <summary className="min-h-11 cursor-pointer py-3 font-bold">Technical details</summary>
              <p className="pb-3 text-muted-foreground">{cameraError}</p>
            </details>
          )}
          <div className="flex flex-wrap justify-between gap-2 px-5 py-3 text-sm text-muted-foreground">
            <span>{state?.signs_enabled ? 'Hold still for a letter. Move to sign a word.' : 'Hold still to fingerspell a letter.'}</span>
            {connected && state && <span className="tabular-nums">Speed {state.speed.toFixed(2)}</span>}
          </div>
        </section>
        <div className="grid gap-4">
          <section className={card}>
            <h2 className="font-heading text-xl font-semibold">Transcript</h2>
            <p className="min-h-20 whitespace-pre-wrap py-2 font-heading text-3xl">{state?.text}</p>
            <div className="flex flex-wrap gap-2">
              {commands.map(([command, label]) => (
                <button key={command} type="button" disabled={controlsOff} onClick={() => void edit(command)}
                  className={`min-h-11 min-w-11 rounded-lg px-5 py-2 font-bold disabled:opacity-50 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-action ${command === 'clear' ? 'bg-primary text-primary-foreground' : 'bg-secondary text-secondary-foreground'}`}>
                  {label}
                </button>
              ))}
            </div>
            {editError && <p role="alert" className="mt-2 text-sm text-destructive">{editError}</p>}
          </section>
          <section className={card}>
            <h2 className="font-heading text-xl font-semibold">Current letter</h2>
            <div className="mt-3 flex items-center gap-4">
              <span className="grid size-20 shrink-0 place-items-center rounded-xl bg-accent font-heading text-5xl text-accent-foreground">{connected && state?.letter || '·'}</span>
              <ul className="flex-1 space-y-2 text-sm">
                {connected && state?.guesses.map((guess) => (
                  <li key={guess.label} className="flex items-center gap-2">
                    <span className="w-5 font-bold">{guess.label}</span>
                    <span aria-hidden className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                      <span className="block h-full rounded-full bg-primary" style={{ width: confidence(guess.chance) }} />
                    </span>
                    <span className="w-10 text-right tabular-nums text-muted-foreground">{confidence(guess.chance)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </section>
          {connected && state && (
            <section className={card}>
              <h2 className="font-heading text-xl font-semibold">Last sign</h2>
              <p className="mt-2 text-muted-foreground">
                {state.signs_enabled
                  ? state.last_sign ? `${state.last_sign.label} · ${confidence(state.last_sign.chance)} confidence` : 'Waiting for a sign.'
                  : 'Letter recognition is active. Word recognition requires the sign model.'}
              </p>
            </section>
          )}
          {connected && state?.signs_enabled && <LiveSentenceCard capability={browser ? camera.capability : null} />}
        </div>
      </div>
    </div>
  )
}
