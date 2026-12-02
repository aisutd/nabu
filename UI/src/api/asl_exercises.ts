import { apiUrl } from './backend'
import { cameraHeaders, fetchCameraSource } from './asl_camera'
import { isProxyNoAnswer } from '../data/courses'

// The ASL sentence-practice API: start a draft, poll it while signing, submit it for a
// complete/incomplete grade, and cancel it when leaving.
export type DraftWord = { index: number; sign: string; text: string; matched: boolean }
export type Draft = {
  session_id: string
  exercise_id: string
  phase: 'signing' | 'submitted'
  words: DraftWord[]
  result: 'complete' | 'incomplete' | null
  capture_error: string | null
  // Fingerspelling drafts only: { primary, did_you_mean }. Read with readSpelling.
  spelling?: unknown
}
// "network" means no answer at all (service off, connection dropped, or timed out).
export type DraftResult = { ok: true; draft: Draft } | { ok: false; status: number | 'network' }

// Long enough for a slow local machine, short enough that a dead service is noticed quickly.
const requestTimeoutMs = 5000

function isDraft(value: unknown): value is Draft {
  const draft = value as Draft
  return Boolean(draft) && typeof draft.session_id === 'string' && Array.isArray(draft.words)
    && draft.words.every((word) => Number.isInteger(word.index) && typeof word.text === 'string' && typeof word.matched === 'boolean')
}

async function requestDraft(path: string, method: 'GET' | 'POST', capability: string | null, body?: unknown): Promise<DraftResult> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), requestTimeoutMs)
  try {
    const response = await fetch(apiUrl(path), {
      method,
      headers: { ...cameraHeaders(capability), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
      cache: 'no-store',
    })
    if (isProxyNoAnswer(response.status)) return { ok: false, status: 'network' }
    if (!response.ok) return { ok: false, status: response.status }
    const data: unknown = await response.json()
    return isDraft(data) ? { ok: true, draft: data } : { ok: false, status: 'network' }
  } catch {
    return { ok: false, status: 'network' }
  } finally {
    window.clearTimeout(timer)
  }
}

// capability: this activity's browser-camera session (sent as X-ASL-Camera), or null when the
// service reads its own webcam.
export function aslExerciseApiFor(capability: string | null) {
  return {
    start: (exerciseId: string, sessionId: string) => requestDraft('/asl-api/exercises', 'POST', capability, { exercise_id: exerciseId, session_id: sessionId }),
    poll: (sessionId: string) => requestDraft(`/asl-api/exercises/${sessionId}`, 'GET', capability),
    submit: (sessionId: string) => requestDraft(`/asl-api/exercises/${sessionId}/submit`, 'POST', capability),
    // keepalive lets the cancel reach the backend even when the page is being left.
    cancel: async (sessionId: string) => {
      try { await fetch(apiUrl(`/asl-api/exercises/${sessionId}/cancel`), { method: 'POST', headers: cameraHeaders(capability), keepalive: true }) } catch { /* the draft expires on its own after 120 s */ }
    },
  }
}

export const aslExerciseApi = aslExerciseApiFor(null)

// The live sentence being signed. Returns null when the service didn't answer with one.
export async function fetchLiveSentence(capability: string | null): Promise<unknown | null> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), requestTimeoutMs)
  try {
    const response = await fetch(apiUrl('/asl-api/exercises/sentence'), { headers: cameraHeaders(capability), signal: controller.signal, cache: 'no-store' })
    return response.ok ? await response.json() : null
  } catch {
    return null
  } finally {
    window.clearTimeout(timer)
  }
}

export async function clearLiveSentence(capability: string | null): Promise<boolean> {
  try {
    const response = await fetch(apiUrl('/asl-api/exercises/sentence/clear'), { method: 'POST', headers: cameraHeaders(capability) })
    return response.ok
  } catch {
    return false
  }
}

// The exercise catalog. "answered" means the server replied (with the raw body, or null when
// it refused or sent something that isn't JSON); "network" means no reply at all. Checking the
// body's shape is left to parseCatalog, so it can be tested without a network.
export type CatalogReply = { kind: 'answered'; body: unknown } | { kind: 'network' }

export async function fetchAslCatalog(): Promise<CatalogReply> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), requestTimeoutMs)
  let response: Response
  try {
    response = await fetch(apiUrl('/asl-api/exercises'), { signal: controller.signal, cache: 'no-store' })
  } catch {
    window.clearTimeout(timer)
    return { kind: 'network' }
  }
  if (isProxyNoAnswer(response.status)) {
    window.clearTimeout(timer)
    return { kind: 'network' }
  }
  try {
    return { kind: 'answered', body: response.ok ? await response.json() : null }
  } catch {
    return { kind: 'answered', body: null }
  } finally {
    window.clearTimeout(timer)
  }
}

// Is the ASL service answering at all? This proves the server is up, not that the camera works.
// A browser-camera server answers /camera; an older one only answers /state.
export async function aslServiceAnswers(): Promise<boolean> {
  const source = await fetchCameraSource()
  if (source !== 'host') return source === 'browser'
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), requestTimeoutMs)
  try {
    const response = await fetch(apiUrl('/asl-api/state'), { signal: controller.signal, cache: 'no-store' })
    return response.ok
  } catch {
    return false
  } finally {
    window.clearTimeout(timer)
  }
}
