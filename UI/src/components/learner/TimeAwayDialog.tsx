import { useEffect, useRef } from 'react'
import type { Lesson } from '../../data/lessons'
import { lessonHref } from '../../data/learner_dashboard'
import type { AwayMood } from '../../data/time_away'
import NabuMilestoneScene from './NabuMilestoneScene'

type Props = { mood: AwayMood; daysAway: number; refreshCount: number; bucketsUsed: number; next?: Lesson; onClose: () => void }

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? '' : 's'}`
}

// Said only when water buckets from the shop covered part of this absence.
function bucketNote(mood: AwayMood, bucketsUsed: number) {
  if (bucketsUsed === 0) return ''
  const buckets = bucketsUsed === 1 ? 'A water bucket' : `${bucketsUsed} water buckets`
  return mood === 'dried' ? ` ${buckets} kept it from cracking.` : ` ${buckets} saved you ${plural(bucketsUsed, 'level')}.`
}

// Kind, never shaming: no streaks or failure words, one clear way back, and a close button.
function message(mood: AwayMood, daysAway: number, refreshCount: number, bucketsUsed: number) {
  const buckets = bucketNote(mood, bucketsUsed)
  if (mood === 'dried') {
    return { title: 'Your tablet dried out a little', body: `It’s been ${plural(daysAway, 'day')}.${buckets} No harm done: one lesson softens it right up.`, action: 'Continue learning' }
  }
  if (refreshCount === 0) {
    return { title: 'Oh no, Nabu’s tablet cracked', body: `You were away ${plural(daysAway, 'day')}.${buckets} One lesson starts mending it. Your clay is safe.`, action: 'Continue learning' }
  }
  return {
    title: 'Oh no, Nabu’s tablet cracked',
    body: `You were away ${plural(daysAway, 'day')}, so you slipped ${plural(refreshCount, 'level')}.${buckets} Refresh ${plural(refreshCount, 'lesson')} to mend it. Your clay is safe.`,
    action: 'Start refreshing',
  }
}

// The browser's own <dialog> keeps focus inside while open, closes on Esc, and puts focus
// back where it was afterwards.
export default function TimeAwayDialog({ mood, daysAway, refreshCount, bucketsUsed, next, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const { title, body, action } = message(mood, daysAway, refreshCount, bucketsUsed)

  useEffect(() => {
    // Development runs effects twice; opening an already-open dialog would throw.
    if (dialog.current && !dialog.current.open) dialog.current.showModal()
  }, [])

  return (
    <dialog ref={dialog} aria-labelledby="time-away-title" onClose={onClose}
      className="m-auto w-[min(28rem,calc(100%-2rem))] rounded-xl border bg-card p-6 text-foreground shadow-card backdrop:bg-foreground/50 sm:p-8">
      <NabuMilestoneScene kind="return" mood={mood} />
      <h2 id="time-away-title" className="mt-4 text-center text-2xl font-semibold">{title}</h2>
      <p className="mt-2 text-center text-muted-foreground">{body}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        {next && (
          <a href={lessonHref(next.id)} onClick={onClose} className="inline-flex min-h-11 items-center rounded-lg bg-action px-5 py-2 font-extrabold text-action-foreground focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-action">
            {action}<span className="sr-only">: {next.title}</span>
          </a>
        )}
        <button type="button" onClick={() => dialog.current?.close()} className="min-h-11 rounded-lg border px-5 py-2 font-bold hover:bg-secondary focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-action">
          Close
        </button>
      </div>
    </dialog>
  )
}
