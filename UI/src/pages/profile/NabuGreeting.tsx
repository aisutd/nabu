import NabuPortrait from '../../components/learner/NabuPortrait'

export default function NabuGreeting() {
  return (
    <div className="profile-nabu-rail" aria-hidden="true">
      <div className="profile-nabu-position">
        <div className="profile-nabu-peek size-full">
          <NabuPortrait withHat={false} className="profile-nabu-wave relative size-full" expression={
            <svg className="profile-nabu-lids absolute inset-0 size-full" viewBox="0 0 1000 1000"
              fill="none" stroke="currentColor" strokeWidth="10" strokeLinecap="round">
              <path d="M362 422 Q422 455 482 422M590 424 Q650 457 710 424" />
            </svg>
          } />
        </div>
      </div>
    </div>
  )
}
