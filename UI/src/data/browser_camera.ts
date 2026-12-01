// The learner's own camera, sent to the ASL service one picture at a time. This file holds the
// rules only (no React, no network code), so they can be tested with a fake camera and server.
//
// Contract with the ASL service:
// - GET /asl-api/camera answers {source: "browser" | "host"}. An older server answers 404, which
//   means "host": it reads its own webcam, as before.
// - In browser mode each mounted activity makes a fresh random capability and sends it as the
//   X-ASL-Camera header on open, frame, close, /state, /text commands and every draft request.
// - POST /camera/open makes the session (safe to repeat), POST /camera/frame takes one raw,
//   unflipped JPEG of at most 640x480 and answers with the usual /state reply, and
//   POST /camera/close releases it.

export type CameraSource = 'browser' | 'host' | 'offline'

// Aim for about 15 pictures a second, with only one on its way at a time.
export const frameIntervalMs = 66
export const maxFrameWidth = 640
export const maxFrameHeight = 480
// About a second of failed pictures before warning, so one slow reply doesn't flash an error.
export const frameFailuresBeforeWarning = 4
export const maxFrameRetryMs = 2000

// What GET /asl-api/camera says about where pictures come from. status is 'network' when
// nothing answered. Only a 404 proves an older server; other failures may just be a restart.
export function cameraSourceFrom(status: number | 'network', body: unknown): CameraSource {
  if (status === 404) return 'host'
  if (status === 'network' || status < 200 || status >= 300) return 'offline'
  const source = (body as { source?: unknown } | null)?.source
  return source === 'browser' || source === 'host' ? source : 'offline'
}

// The largest size that fits in 640x480 without stretching or enlarging.
export function frameSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, maxFrameWidth / width, maxFrameHeight / height)
  return { width: Math.round(width * scale), height: Math.round(height * scale) }
}

// insecure: the page isn't https or localhost, so browsers hide the camera. denied: the learner
// or browser said no. no-camera: none plugged in. in-use: another app holds it. unplugged: it
// stopped mid-way. capture: any other camera failure. service-down: the ASL service didn't
// answer. refused: it answered but wouldn't open a session. connection: pictures stopped
// getting answers (it keeps trying).
export type CameraProblem = 'insecure' | 'denied' | 'no-camera' | 'in-use' | 'unplugged' | 'capture' | 'service-down' | 'refused' | 'connection'

// Turns a getUserMedia error into one of the plain problems above.
export function cameraErrorProblem(error: unknown): CameraProblem {
  const name = (error as { name?: unknown } | null)?.name
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return 'denied'
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') return 'no-camera'
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') return 'in-use'
  return 'capture'
}

// idle: waiting for the learner to choose to turn the camera on (nothing is asked before that).
export type CameraStatus = 'idle' | 'starting' | 'live' | 'failed'
// state: the newest reply to a picture. It is cleared whenever a picture fails, so a letter
// seen before the failure can never be checked afterwards.
export type CameraView<State> = { status: CameraStatus; problem: CameraProblem | null; state: State | null }

export type FrameReply<State> = { ok: true; state: State } | { ok: false; status: number | 'network' }
export type OpenReply = { ok: true } | { ok: false; status: number | 'network' }

type Track = { stop: () => void; addEventListener: (type: 'ended', listener: () => void) => void }
export type CameraStream = { getTracks: () => Track[] }

type Deps<State> = {
  api: {
    open: () => Promise<OpenReply>
    frame: (jpeg: Blob) => Promise<FrameReply<State>>
    close: () => void
  }
  canUseCamera: () => boolean
  requestStream: () => Promise<CameraStream>
  // Shows the stream in the preview and resolves once it plays.
  attach: (stream: CameraStream) => Promise<void>
  detach: () => void
  // One JPEG of the current picture, or null when the video isn't ready.
  grab: () => Promise<Blob | null>
  // Runs fn after ms; returns a function that cancels it.
  wait: (ms: number, fn: () => void) => () => void
  now: () => number
  onChange: (view: CameraView<State>) => void
}

export function createBrowserCamera<State>(deps: Deps<State>) {
  const { api, wait, now, onChange } = deps
  let view: CameraView<State> = { status: 'idle', problem: null, state: null }
  let stream: CameraStream | null = null
  // Set once an open was sent, since a reply lost on the way may still have opened it.
  let sessionMaybeOpen = false
  // Every start or stop bumps this; anything still on its way for an older one is ignored.
  let generation = 0
  let cancelNext: (() => void) | null = null
  let failures = 0

  function set(change: Partial<CameraView<State>>) {
    view = { ...view, ...change }
    onChange(view)
  }

  function stopStream() {
    if (!stream) return
    stream.getTracks().forEach((track) => track.stop())
    stream = null
    deps.detach()
  }

  function clearNext() {
    cancelNext?.()
    cancelNext = null
  }

  // Lets the camera go while keeping the session, so the learner's exercise survives a retry.
  function fail(problem: CameraProblem) {
    generation += 1
    clearNext()
    stopStream()
    set({ status: 'failed', problem, state: null })
  }

  function scheduleFrame(owner: number, delay: number) {
    clearNext()
    cancelNext = wait(delay, () => { void sendFrame(owner) })
  }

  function frameFailed(owner: number) {
    failures += 1
    set({ state: null, problem: failures >= frameFailuresBeforeWarning ? 'connection' : view.problem })
    scheduleFrame(owner, Math.min(maxFrameRetryMs, frameIntervalMs * 2 ** failures))
  }

  async function sendFrame(owner: number) {
    if (owner !== generation) return
    const sentAt = now()
    const jpeg = await deps.grab()
    if (owner !== generation) return
    if (!jpeg) { frameFailed(owner); return }
    const reply = await api.frame(jpeg)
    if (owner !== generation) return
    if (reply.ok) {
      failures = 0
      set({ state: reply.state, problem: null })
      scheduleFrame(owner, Math.max(0, frameIntervalMs - (now() - sentAt)))
      return
    }
    // The service forgot this session (for example after a restart): opening again is safe.
    if (reply.status === 404) void api.open()
    frameFailed(owner)
  }

  // Only ever called from an explicit learner action, so the browser asks for permission then.
  async function start() {
    generation += 1
    const owner = generation
    clearNext()
    stopStream()
    failures = 0
    set({ status: 'starting', problem: null, state: null })
    if (!deps.canUseCamera()) { fail('insecure'); return }

    let granted: CameraStream
    try {
      granted = await deps.requestStream()
    } catch (error) {
      if (owner === generation) fail(cameraErrorProblem(error))
      return
    }
    // The learner left (or pressed again) while the browser was asking: let this camera go.
    if (owner !== generation) { granted.getTracks().forEach((track) => track.stop()); return }
    stream = granted
    granted.getTracks().forEach((track) => track.addEventListener('ended', () => {
      if (owner === generation) fail('unplugged')
    }))

    sessionMaybeOpen = true
    let opened = await api.open()
    if (owner !== generation) return
    if (!opened.ok && opened.status === 'network') {
      opened = await api.open()
      if (owner !== generation) return
    }
    if (!opened.ok) { fail(opened.status === 'network' ? 'service-down' : 'refused'); return }

    try {
      await deps.attach(granted)
    } catch {
      if (owner === generation) fail('capture')
      return
    }
    if (owner !== generation) return
    set({ status: 'live', problem: null })
    scheduleFrame(owner, 0)
  }

  // Leaving or finishing: lets the camera go and closes the session. Safe to call twice.
  function stop() {
    generation += 1
    clearNext()
    stopStream()
    if (sessionMaybeOpen) api.close()
    sessionMaybeOpen = false
    if (view.status !== 'idle' || view.state) set({ status: 'idle', problem: null, state: null })
  }

  return { start, stop, getView: () => view }
}
