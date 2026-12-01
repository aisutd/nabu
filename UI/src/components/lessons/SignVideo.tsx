import { useState } from 'react'
import { signVideoSrc } from '../../data/courses'

// A reviewed ASL reference clip. It never plays by itself, so motion only starts when the
// learner asks for it, and the browser's own controls work with the keyboard. The accessible
// name says a video of a sign is here without naming the sign, which would give away the answer.
export default function SignVideo({ sign }: { sign: string }) {
  const [failed, setFailed] = useState(false)
  return (
    <div className="mb-6 overflow-hidden rounded-xl bg-secondary">
      {failed ? (
        <p role="status" className="p-6 text-center font-semibold">The sign video couldn’t load. Check your connection, then reload the page.</p>
      ) : (
        <video src={signVideoSrc(sign)} controls muted playsInline preload="metadata" onError={() => setFailed(true)}
          aria-label="Video of a signer. Press play to watch the sign." className="mx-auto block aspect-video max-h-80 w-full bg-secondary">
          Your browser can’t play this video.
        </video>
      )}
    </div>
  )
}
