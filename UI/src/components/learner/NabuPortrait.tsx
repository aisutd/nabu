import type { ReactNode } from 'react'
import handUrl from '../../assets/Nabu - Hand.png'
import blushUrl from '../../assets/Nabu - blush.png'
import eyesUrl from '../../assets/Nabu - Eyes.png'
import mouthUrl from '../../assets/Nabu - mouth.png'

// Nabu's art comes as separate layers (hand, blush, eyes, mouth) so faces can change later.
// Decorative everywhere: the text around him always says what matters.
// The caller sets the size and position; the layers fill whatever box that makes.
export default function NabuPortrait({ className = 'relative size-32', expression }: { className?: string; expression?: ReactNode }) {
  return (
    <span aria-hidden="true" className={`block ${className}`}>
      {[handUrl, blushUrl].map((layer) => <img key={layer} src={layer} alt="" className="absolute inset-0 size-full" />)}
      <img src={eyesUrl} alt="" className="nabu-portrait__eyes absolute inset-0 size-full" />
      <img src={mouthUrl} alt="" className="nabu-portrait__mouth absolute inset-0 size-full" />
      {expression}
    </span>
  )
}
