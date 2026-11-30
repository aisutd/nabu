import starUrl from '../../assets/Star.png'
import NabuPortrait from '../learner/NabuPortrait'
import NabuFailAnimation from './NabuFailAnimation'

type Props = { correct: boolean; onDone: () => void }

export default function NabuAnswerAnimation({ correct, onDone }: Props) {
  if (!correct) return <NabuFailAnimation onDone={onDone} />

  return (
    <div className="nabu-cheer" aria-hidden="true" onAnimationEnd={(event) => {
      if (event.target === event.currentTarget) onDone()
    }}>
      <div className="nabu-cheer__scene">
        <NabuPortrait className="nabu-cheer__portrait relative size-full" expression={
          <svg className="nabu-cheer__grin absolute inset-0 size-full" viewBox="0 0 1000 1000">
            <path d="M440 617 Q532 650 624 617 C610 730 454 730 440 617Z" fill="#542b22" />
            <path d="M451 625 Q532 653 613 625 Q603 652 532 656 Q461 652 451 625Z" fill="#fff4e0" />
            <path d="M489 687 Q532 659 575 687 Q532 707 489 687Z" fill="#f28b83" />
          </svg>
        } />
        <span className="nabu-cheer__check grid place-items-center rounded-full bg-card font-extrabold text-success shadow-card">✓</span>
        <img className="nabu-cheer__star nabu-cheer__star--left" src={starUrl} alt="" />
        <img className="nabu-cheer__star nabu-cheer__star--top" src={starUrl} alt="" />
        <img className="nabu-cheer__star nabu-cheer__star--right" src={starUrl} alt="" />
      </div>
    </div>
  )
}
