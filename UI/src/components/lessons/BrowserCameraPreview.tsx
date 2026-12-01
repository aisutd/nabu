import type { CameraProblem } from '../../data/browser_camera'
import type { AslCamera } from '../../hooks/use_asl_camera'

const buttonPrimary = 'min-h-11 rounded-lg bg-primary px-5 py-2 font-bold text-primary-foreground disabled:opacity-40'

// Plain words for each camera problem, with the way forward.
function cameraProblemText(problem: CameraProblem): string {
  switch (problem) {
    case 'insecure': return 'This browser only allows the camera on a secure page (an https address, or localhost). Open Nabu that way, then try again.'
    case 'denied': return 'Camera permission was turned off. Allow the camera for this site in the browser’s address bar or settings, then choose Try again.'
    case 'no-camera': return 'No camera was found. Plug one in, then choose Try again.'
    case 'in-use': return 'The camera is busy in another app or tab. Close it there, then choose Try again.'
    case 'unplugged': return 'The camera stopped (it may have been unplugged). Reconnect it, then choose Try again.'
    case 'capture': return 'The camera couldn’t start. Choose Try again.'
    case 'service-down': return 'The sign reader isn’t answering, so the camera can’t be used yet. Make sure it’s running, then choose Try again.'
    case 'refused': return 'The sign reader couldn’t open a camera session right now. Choose Try again in a moment.'
    case 'connection': return 'Pictures aren’t reaching the sign reader. It keeps trying; nothing is checked until it answers again.'
  }
}

type Props<State> = {
  camera: AslCamera<State>
  // What the preview shows, for screen readers.
  label: string
  // Shown before the camera is turned on. Leave out to show nothing until it starts.
  onTurnOn?: () => void
  // Defaults to turning the camera on again.
  onRetry?: () => void
}

// The learner's own camera, mirrored on screen like a mirror (CSS only: the pictures sent to
// the sign reader stay unflipped). Every state is shown in words, never by colour alone.
export default function BrowserCameraPreview<State>({ camera, label, onTurnOn, onRetry }: Props<State>) {
  const { view, attachVideo, turnOn } = camera
  const { status, problem } = view
  const live = status === 'live'
  return (
    <div>
      <div className="relative grid aspect-video max-h-80 w-full place-items-center overflow-hidden rounded-lg bg-foreground">
        <video ref={attachVideo} muted playsInline aria-label={label}
          className={`absolute inset-0 size-full -scale-x-100 object-contain ${live ? '' : 'invisible'}`} />
        {!live && (
          <div role="status" className="relative m-4 max-w-md rounded-lg bg-card p-4 text-center text-sm">
            {status === 'idle' && onTurnOn && <>
              <p className="font-semibold">This uses your device’s camera. Your browser will ask first.</p>
              <button type="button" onClick={onTurnOn} className={`mt-3 ${buttonPrimary}`}>Turn on camera</button>
            </>}
            {status === 'starting' && <p className="font-semibold">Starting the camera… If your browser asks, choose Allow.</p>}
            {status === 'failed' && problem && <>
              <p className="font-semibold">{cameraProblemText(problem)}</p>
              <button type="button" onClick={onRetry ?? turnOn} className={`mt-3 ${buttonPrimary}`}>Try again</button>
            </>}
          </div>
        )}
      </div>
      {live && problem && <p role="alert" className="mt-3 rounded-lg border border-warning bg-warning/15 p-3 text-sm font-semibold">{cameraProblemText(problem)}</p>}
    </div>
  )
}
