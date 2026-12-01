import { apiUrl } from './backend'
import { cameraSourceFrom } from '../data/browser_camera'
import type { CameraSource, FrameReply, OpenReply } from '../data/browser_camera'
import { isProxyNoAnswer } from '../data/courses'

// Network calls for the learner's own camera; the rules live in data/browser_camera.ts.

const cameraHeader = 'X-ASL-Camera'
// Long enough for a slow local machine, short enough that a dead service is noticed quickly.
const requestTimeoutMs = 5000

// The header that ties a request to this activity's camera session. Empty for host mode,
// so older servers see exactly the requests they always did.
export function cameraHeaders(capability: string | null): Record<string, string> {
  return capability ? { [cameraHeader]: capability } : {}
}

async function timedFetch(path: string, init: RequestInit): Promise<Response | null> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), requestTimeoutMs)
  try {
    const response = await fetch(apiUrl(path), { ...init, signal: controller.signal, cache: 'no-store' })
    return isProxyNoAnswer(response.status) ? null : response
  } catch {
    return null
  } finally {
    window.clearTimeout(timer)
  }
}

export async function fetchCameraSource(): Promise<CameraSource> {
  const response = await timedFetch('/asl-api/camera', {})
  if (!response) return cameraSourceFrom('network', null)
  const body: unknown = response.ok ? await response.json().catch(() => null) : null
  return cameraSourceFrom(response.status, body)
}

export function cameraApi<State>(capability: string) {
  const headers = cameraHeaders(capability)
  return {
    open: async (): Promise<OpenReply> => {
      const response = await timedFetch('/asl-api/camera/open', { method: 'POST', headers })
      if (!response) return { ok: false, status: 'network' }
      return response.ok ? { ok: true } : { ok: false, status: response.status }
    },
    frame: async (jpeg: Blob): Promise<FrameReply<State>> => {
      const response = await timedFetch('/asl-api/camera/frame', { method: 'POST', headers: { ...headers, 'Content-Type': 'image/jpeg' }, body: jpeg })
      if (!response) return { ok: false, status: 'network' }
      if (!response.ok) return { ok: false, status: response.status }
      try {
        return { ok: true, state: await response.json() as State }
      } catch {
        return { ok: false, status: 'network' }
      }
    },
    // keepalive lets the close reach the service even while the page is being left.
    close: () => {
      fetch(apiUrl('/asl-api/camera/close'), { method: 'POST', headers, keepalive: true }).catch(() => { /* the session expires on its own */ })
    },
  }
}
