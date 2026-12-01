import { useCallback, useEffect, useRef, useState } from 'react'
import { cameraApi, fetchCameraSource } from '../api/asl_camera'
import { createBrowserCamera, frameSize } from '../data/browser_camera'
import type { CameraSource, CameraStream, CameraView } from '../data/browser_camera'

// Good enough for reading a hand, small enough to send about 15 times a second.
const jpegQuality = 0.8
// While the ASL service isn't answering, ask again this often.
const recheckOfflineMs = 5000

const idleView: CameraView<never> = { status: 'idle', problem: null, state: null }

export type AslCamera<State> = {
  // checking: still asking the service where pictures come from.
  source: CameraSource | 'checking'
  // The X-ASL-Camera value for this mounted activity in browser mode; null in host mode.
  capability: string | null
  view: CameraView<State>
  attachVideo: (node: HTMLVideoElement | null) => void
  turnOn: () => void
  turnOff: () => void
  // The newest view right now, for click handlers that must not act on an older render.
  latest: () => CameraView<State>
  checkAgain: () => void
}

// Draws the current video picture unflipped (the CSS mirror only affects the screen) into a
// JPEG in memory. Nothing is stored; the picture is only sent to the sign reader.
function grabFrame(video: HTMLVideoElement | null, canvas: HTMLCanvasElement): Promise<Blob | null> {
  if (!video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth) return Promise.resolve(null)
  const size = frameSize(video.videoWidth, video.videoHeight)
  canvas.width = size.width
  canvas.height = size.height
  const context = canvas.getContext('2d')
  if (!context) return Promise.resolve(null)
  context.drawImage(video, 0, 0, size.width, size.height)
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', jpegQuality))
}

function canUseCamera(): boolean {
  return window.isSecureContext && Boolean(navigator.mediaDevices?.getUserMedia)
}

// One camera per mounted activity. In browser mode nothing is asked of the browser until
// turnOn is called from a button, and leaving the activity always lets the camera go.
export default function useAslCamera<State>(): AslCamera<State> {
  const [source, setSource] = useState<CameraSource | 'checking'>('checking')
  const [capability, setCapability] = useState<string | null>(null)
  const [view, setView] = useState<CameraView<State>>(idleView)
  const [check, setCheck] = useState(0)
  const videoRef = useRef<HTMLVideoElement>(null)
  const camera = useRef<ReturnType<typeof createBrowserCamera<State>> | null>(null)

  useEffect(() => {
    let left = false
    let created: ReturnType<typeof createBrowserCamera<State>> | null = null
    void fetchCameraSource().then((found) => {
      if (left) return
      if (found === 'browser') {
        // Fresh for every visit and never saved, so one activity can't act on another's session.
        const id = window.isSecureContext ? crypto.randomUUID() : ''
        const canvas = document.createElement('canvas')
        created = createBrowserCamera<State>({
          api: cameraApi<State>(id),
          canUseCamera,
          requestStream: () => navigator.mediaDevices.getUserMedia({ audio: false, video: { width: { ideal: 640 }, height: { ideal: 480 } } }),
          attach: async (stream: CameraStream) => {
            const video = videoRef.current
            if (!video) throw new Error('No preview to show the camera in')
            video.srcObject = stream as MediaStream
            await video.play()
          },
          detach: () => { if (videoRef.current) videoRef.current.srcObject = null },
          grab: () => grabFrame(videoRef.current, canvas),
          wait: (ms, fn) => { const timer = window.setTimeout(fn, ms); return () => window.clearTimeout(timer) },
          now: () => performance.now(),
          onChange: (next) => { if (!left) setView(next) },
        })
        camera.current = created
        setCapability(id)
      } else {
        setCapability(null)
      }
      setView(idleView)
      setSource(found)
    })
    return () => {
      left = true
      created?.stop()
      if (camera.current === created) camera.current = null
    }
  }, [check])

  // An unanswered check is repeated quietly, so the page recovers once the service starts.
  useEffect(() => {
    if (source !== 'offline') return
    const timer = window.setTimeout(() => setCheck((value) => value + 1), recheckOfflineMs)
    return () => window.clearTimeout(timer)
  }, [source, check])

  const turnOn = useCallback(() => { void camera.current?.start() }, [])
  const turnOff = useCallback(() => { camera.current?.stop() }, [])
  const latest = useCallback(() => camera.current?.getView() ?? idleView, [])
  const checkAgain = useCallback(() => {
    setSource('checking')
    setCheck((value) => value + 1)
  }, [])

  const attachVideo = useCallback((node: HTMLVideoElement | null) => { videoRef.current = node }, [])
  return { source, capability, view, attachVideo, turnOn, turnOff, latest, checkAgain }
}
