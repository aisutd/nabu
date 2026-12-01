import type { TabletMood } from '../../data/time_away'
import ClayTablet from './ClayTablet'
import NabuPortrait from './NabuPortrait'
import './nabu_milestone_scene.css'

type Props =
  | { kind: 'stamp' | 'repair' }
  | { kind: 'rank'; rank: string }
  | { kind: 'return'; mood: TabletMood }

function ClayDust() {
  return <span className="nabu-scene__dust"><i /><i /><i /><i /></span>
}

export default function NabuMilestoneScene(props: Props) {
  const { kind } = props
  const scene = (
    <div className={`nabu-scene nabu-scene--${kind}`} aria-hidden="true">
      <NabuPortrait withHat={kind !== 'stamp'} className="nabu-scene__nabu absolute" expression={
        kind === 'return' ? (
          <svg className="absolute inset-0 size-full" viewBox="0 0 1000 1000">
            <ellipse className="nabu-scene__blow" cx="550" cy="654" rx="33" ry="23" fill="var(--kiln-6)" />
            <g className="nabu-scene__squint" stroke="var(--foreground)" strokeLinecap="round" strokeLinejoin="round">
              <path d="M375 413l91 30-91 30M702 413l-91 30 91 30" fill="none" strokeWidth="13" />
              <ellipse className="nabu-scene__cough-mouth" cx="540" cy="656" rx="53" ry="43" fill="var(--kiln-6)" strokeWidth="9" />
            </g>
          </svg>
        ) : kind === 'repair' ? (
          <svg className="nabu-scene__strain absolute inset-0 size-full" viewBox="0 0 1000 1000" stroke="var(--foreground)" strokeLinecap="round" strokeLinejoin="round">
            <path d="M359 395l104 36m143 0 104-36M367 458l54-27 48 29m132 0 48-29 54 27" fill="none" strokeWidth="13" />
            <path d="M463 654Q529 609 606 654L604 683Q531 718 465 683Z" fill="var(--card)" strokeWidth="10" />
            <path d="M466 666q65 12 137 0m-105-25 2 47m34-54v62m36-56-2 48" fill="none" strokeWidth="5" />
          </svg>
        ) : null
      } />
      {kind === 'stamp' && (
        <>
          <span className="nabu-scene__clay" />
          <span className="nabu-scene__stamp" />
          <span className="nabu-scene__imprint">✓</span>
          <span className="nabu-scene__impact" />
          <ClayDust />
        </>
      )}
      {kind === 'repair' && (
        <>
          <div className="nabu-scene__tablet nabu-scene__tablet--split">
            <ClayTablet mood="cracked" className="nabu-scene__half nabu-scene__half--left" />
            <ClayTablet mood="cracked" className="nabu-scene__half nabu-scene__half--right" />
          </div>
          <ClayTablet mood="rehydrated" className="nabu-scene__tablet nabu-scene__tablet--whole" />
          <span className="nabu-scene__mitt nabu-scene__mitt--left" />
          <span className="nabu-scene__mitt nabu-scene__mitt--right" />
          <span className="nabu-scene__impact" />
          <ClayDust />
        </>
      )}
      {kind === 'rank' && (
        <>
          <span className="nabu-scene__banner">{props.rank}</span>
          <span className="nabu-scene__grip" />
          <span className="nabu-scene__impact" />
        </>
      )}
      {kind === 'return' && (
        <>
          <ClayTablet mood={props.mood} className="nabu-scene__tablet" />
          <ClayDust />
        </>
      )}
      {(kind === 'rank' || kind === 'return') && <span className="nabu-scene__wave" />}
    </div>
  )

  if (kind === 'stamp') return scene

  return <div className={`nabu-scene-overlay nabu-scene-overlay--${kind}`} aria-hidden="true">{scene}</div>
}
