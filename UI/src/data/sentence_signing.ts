import type { Draft, DraftResult, DraftWord } from '../api/asl_exercises'

// One sentence-signing try, independent of React so its rules can be tested with a fake API.
// The screen asks it to start, verify, try again or stop, and redraws from its view.

export const pollEveryMs = 250
// About a second of failed polls before warning, so one slow reply doesn't flash an error.
export const pollFailuresBeforeWarning = 4

export type SigningStatus = 'idle' | 'starting' | 'signing' | 'verifying' | 'complete' | 'incomplete' | 'failed'
// service-down: nothing answered on start. unavailable: start refused (503: no model or
// vocabulary; or another server error). missing: 404 on start, so this server doesn't have
// that exercise. busy: 409, another camera exercise. expired: 404 on a poll or Verify, so the
// draft timed out. camera: capture error (or 503 on verify). connection: polls stopped
// answering. submit-lost: Verify got no reply; the draft is kept.
export type SigningProblem = 'service-down' | 'unavailable' | 'missing' | 'busy' | 'expired' | 'camera' | 'connection' | 'submit-lost'

// A start that got an HTTP reply proves the server is up, so only no reply at all is "service-down".
function startProblem(status: number | 'network'): SigningProblem {
  if (status === 'network') return 'service-down'
  if (status === 404) return 'missing'
  if (status === 409) return 'busy'
  return 'unavailable'
}

// For fingerspelling: what the camera read, and the prompted word when the reading is close
// but not exact (a U read as R). The backend accepts a close spelling on Verify.
export type SpellingSuggestion = { primary: string; didYouMean: string | null }

export type SigningView = { status: SigningStatus; words: DraftWord[]; problem: SigningProblem | null; announcement: string; canVerify: boolean; spelling: SpellingSuggestion | null }

// Older servers send no spelling field, and a malformed one is ignored rather than shown.
export function readSpelling(value: unknown): SpellingSuggestion | null {
  const spelling = value as { primary?: unknown; did_you_mean?: unknown } | null
  if (!spelling || typeof spelling.primary !== 'string') return null
  const didYouMean = typeof spelling.did_you_mean === 'string' && spelling.did_you_mean.trim() ? spelling.did_you_mean : null
  return { primary: spelling.primary, didYouMean }
}

export function spellingHint(spelling: SpellingSuggestion | null): string {
  if (!spelling || !spelling.primary) return ''
  if (spelling.didYouMean) return `We read ${spelling.primary}. Did you mean ${spelling.didYouMean}?`
  return `We read ${spelling.primary}.`
}

export type SigningApi = {
  start: (exerciseId: string, sessionId: string) => Promise<DraftResult>
  poll: (sessionId: string) => Promise<DraftResult>
  submit: (sessionId: string) => Promise<DraftResult>
  cancel: (sessionId: string) => Promise<unknown>
}

// The same draft API checks whole-word signs (sentence) and fingerspelled words.
export type DraftActivity = 'sentence' | 'fingerspelling'

type Deps = {
  exerciseId: string
  activity?: DraftActivity
  api: SigningApi
  newId: () => string
  // Runs fn after ms; returns a function that cancels it.
  wait: (ms: number, fn: () => void) => () => void
  onChange: (view: SigningView) => void
  onComplete: (words: DraftWord[]) => void
}

// What one part of a draft is called: signs for sentences; for fingerspelling, letters when
// the backend lists single letters, otherwise words.
export function draftPartName(words: DraftWord[], activity: DraftActivity = 'sentence'): string {
  if (activity === 'sentence') return 'sign'
  return words.length > 0 && words.every((word) => word.text.trim().length === 1) ? 'letter' : 'word'
}

// The words are matched in any order, so the message counts rather than lists them.
export function recognizedMessage(words: DraftWord[], part = 'sign'): string {
  const total = words.length
  if (total === 0) return ''
  const matched = words.filter((word) => word.matched).length
  const capitalPart = part.charAt(0).toUpperCase() + part.slice(1)
  if (total === 1) return matched === 1 ? `${capitalPart} recognized.` : `${capitalPart} not recognized yet.`
  if (matched === total) return total === 2 ? `Both ${part}s recognized.` : `All ${total} ${part}s recognized.`
  return `${matched} of ${total} ${part}s recognized.`
}

function byIndex(words: DraftWord[]): DraftWord[] {
  return [...words].sort((a, b) => a.index - b.index)
}

const blockingProblems: SigningProblem[] = ['camera', 'connection']

export function createSigningSession(deps: Deps) {
  const { exerciseId, api, newId, wait, onChange, onComplete, activity = 'sentence' } = deps
  let view: SigningView = { status: 'idle', words: [], problem: null, announcement: '', canVerify: false, spelling: null }
  let sessionId: string | null = null
  // Every start or stop bumps this; replies that belong to an older one are ignored.
  let generation = 0
  let cancelPoll: (() => void) | null = null
  let pollFailures = 0

  function set(change: Partial<Pick<SigningView, 'status' | 'words' | 'problem' | 'spelling'>>) {
    const next = { ...view, ...change }
    next.announcement = recognizedMessage(next.words, draftPartName(next.words, activity))
    next.canVerify = next.status === 'signing' && sessionId !== null && !(next.problem && blockingProblems.includes(next.problem))
    view = next
    onChange(view)
  }

  function clearPoll() {
    cancelPoll?.()
    cancelPoll = null
  }

  function schedulePoll(owner: number) {
    clearPoll()
    cancelPoll = wait(pollEveryMs, () => { void poll(owner) })
  }

  function finish(draft: Draft) {
    clearPoll()
    const words = byIndex(draft.words)
    const spelling = readSpelling(draft.spelling)
    if (draft.result === 'complete') {
      set({ status: 'complete', words, problem: null, spelling })
      onComplete(words)
    } else {
      set({ status: 'incomplete', words, problem: null, spelling })
    }
  }

  function expire() {
    clearPoll()
    sessionId = null
    set({ status: 'failed', problem: 'expired' })
  }

  // A snapshot from the backend replaces the local word states. Matches stay visible
  // through a capture error; a lost Verify keeps its message until Verify is tried again.
  function applyDraft(draft: Draft) {
    if (draft.phase === 'submitted' && draft.result) { finish(draft); return }
    const problem: SigningProblem | null = draft.capture_error ? 'camera' : view.problem === 'submit-lost' ? 'submit-lost' : null
    set({ status: 'signing', words: byIndex(draft.words), problem, spelling: readSpelling(draft.spelling) })
  }

  async function poll(owner: number) {
    if (owner !== generation || !sessionId) return
    const reply = await api.poll(sessionId)
    if (owner !== generation) return
    if (reply.ok) {
      pollFailures = 0
      applyDraft(reply.draft)
    } else if (reply.status === 404) {
      expire()
      return
    } else {
      pollFailures += 1
      if (pollFailures >= pollFailuresBeforeWarning) set({ problem: 'connection' })
    }
    if (view.status === 'signing') schedulePoll(owner)
  }

  async function start() {
    generation += 1
    const owner = generation
    clearPoll()
    pollFailures = 0
    sessionId = newId()
    set({ status: 'starting', words: [], problem: null, spelling: null })
    let reply = await api.start(exerciseId, sessionId)
    if (owner !== generation) return
    // A network retry reuses the same ID, so the backend can't open two drafts.
    if (!reply.ok && reply.status === 'network') {
      reply = await api.start(exerciseId, sessionId)
      if (owner !== generation) return
    }
    if (!reply.ok) {
      sessionId = null
      set({ status: 'failed', problem: startProblem(reply.status) })
      return
    }
    applyDraft(reply.draft)
    if (view.status === 'signing') schedulePoll(owner)
  }

  async function verify() {
    if (!view.canVerify || !sessionId) return
    const owner = generation
    const id = sessionId
    clearPoll()
    set({ status: 'verifying', problem: null })
    let reply = await api.submit(id)
    if (owner !== generation) return
    // Repeated submits return the same grade, so one quiet retry is safe.
    if (!reply.ok && reply.status === 'network') {
      reply = await api.submit(id)
      if (owner !== generation) return
    }
    if (reply.ok && reply.draft.phase === 'submitted' && reply.draft.result) { finish(reply.draft); return }
    if (!reply.ok && reply.status === 404) { expire(); return }
    // A capture-related 503 keeps the draft: matches stay, Verify returns after recovery.
    // A lost reply keeps it too; the next poll may even show the grade that was saved.
    const problem: SigningProblem = !reply.ok && reply.status === 503 ? 'camera' : 'submit-lost'
    set({ status: 'signing', problem })
    schedulePoll(owner)
  }

  // Releases the draft and ignores anything still on its way back.
  function stop() {
    generation += 1
    clearPoll()
    if (sessionId) void api.cancel(sessionId)
    sessionId = null
  }

  function tryAgain() {
    stop()
    void start()
  }

  return { start, verify, tryAgain, stop, getView: () => view }
}
