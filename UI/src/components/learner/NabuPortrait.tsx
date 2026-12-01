import type { ReactNode } from 'react'
import NabuHat from './NabuHat'
import useShop from '../../hooks/use_shop'
import handUrl from '../../assets/Nabu - Hand.png'
import blushUrl from '../../assets/Nabu - blush.png'
import eyesUrl from '../../assets/Nabu - Eyes.png'
import mouthUrl from '../../assets/Nabu - mouth.png'

// Nabu's art comes as separate layers (hand, blush, eyes, mouth) so faces can change later.
// Decorative everywhere: the text around him always says what matters.
// The caller sets the size and position; the layers fill whatever box that makes.
// The red top hat is a shop skin: Nabu wears it when the learner has it on. Celebrations
// always pass withHat, because their animations are built around the hat.
export default function NabuPortrait({ className = 'relative size-32', expression, withHat }: { className?: string; expression?: ReactNode; withHat?: boolean }) {
  const { wearing } = useShop()
  const showHat = withHat ?? wearing === 'top-hat'
  return (
    <span aria-hidden="true" className={`block ${className}`}>
      {[handUrl, blushUrl].map((layer) => <img key={layer} src={layer} alt="" className="absolute inset-0 size-full" />)}
      <img src={eyesUrl} alt="" className="nabu-portrait__eyes absolute inset-0 size-full" />
      <img src={mouthUrl} alt="" className="nabu-portrait__mouth absolute inset-0 size-full" />
      {showHat && (
        <svg className="absolute inset-0 size-full overflow-visible" viewBox="0 0 1000 1000">
          <NabuHat />
        </svg>
      )}
      {expression}
    </span>
  )
}
