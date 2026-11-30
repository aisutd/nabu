import NabuPortrait from '../../components/learner/NabuPortrait'

export default function NabuGreeting() {
  return (
    <div className="profile-nabu-rail" aria-hidden="true">
      <div className="profile-nabu-position">
        <div className="profile-nabu-peek size-full">
          <NabuPortrait className="profile-nabu-wave relative size-full" />
        </div>
      </div>
    </div>
  )
}
