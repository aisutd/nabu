import type { TabletMood } from '../../data/time_away'
import ClayTablet from './ClayTablet'
import NabuDazedFace from './NabuDazedFace'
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
      <NabuPortrait className="nabu-scene__nabu absolute" expression={kind === 'return' && (
        <svg className="nabu-scene__blow absolute inset-0 size-full" viewBox="0 0 1000 1000">
          <ellipse cx="550" cy="654" rx="33" ry="23" fill="var(--kiln-6)" />
        </svg>
      )} />
      {kind === 'return' && (
        <svg className="nabu-scene__nabu nabu-scene__dust-face absolute" viewBox="0 0 1000 1000">
          <NabuDazedFace className="nabu-scene__squint" />
        </svg>
      )}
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
