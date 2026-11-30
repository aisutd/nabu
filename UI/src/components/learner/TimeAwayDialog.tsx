import { useEffect, useRef } from 'react'
import type { Lesson } from '../../data/lessons'
import { lessonHref } from '../../data/learner_dashboard'
import type { AwayMood } from '../../data/time_away'
import ClayTablet from './ClayTablet'
import NabuPortrait from './NabuPortrait'

type Props = { mood: AwayMood; daysAway: number; refreshCount: number; next?: Lesson; onClose: () => void }

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? '' : 's'}`
}

// Kind, never shaming: no streaks or failure words, one clear way back, and a close button.
function message(mood: AwayMood, daysAway: number, refreshCount: number) {
  if (mood === 'dried') {
    return { title: 'Your tablet dried out a little', body: `It’s been ${plural(daysAway, 'day')}. No harm done: one lesson softens it right up.`, action: 'Continue learning' }
  }
  if (refreshCount === 0) {
    return { title: 'Oh no, Nabu’s tablet cracked', body: `You were away ${plural(daysAway, 'day')}. One lesson starts mending it. Your clay is safe.`, action: 'Continue learning' }
  }
  return {
    title: 'Oh no, Nabu’s tablet cracked',
    body: `You were away ${plural(daysAway, 'day')}, so you slipped ${plural(refreshCount, 'level')}. Refresh ${plural(refreshCount, 'lesson')} to mend it. Your clay is safe.`,
    action: 'Start refreshing',
  }
}

// The browser's own <dialog> keeps focus inside while open, closes on Esc, and puts focus
// back where it was afterwards.
export default function TimeAwayDialog({ mood, daysAway, refreshCount, next, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const { title, body, action } = message(mood, daysAway, refreshCount)

  useEffect(() => {
    // Development runs effects twice; opening an already-open dialog would throw.
    if (dialog.current && !dialog.current.open) dialog.current.showModal()
  }, [])

  return (
    <dialog ref={dialog} aria-labelledby="time-away-title" onClose={onClose}
      className="m-auto w-[min(28rem,calc(100%-2rem))] rounded-xl border bg-card p-6 text-foreground shadow-card backdrop:bg-foreground/50 sm:p-8">
      <div aria-hidden="true" className="relative mx-auto size-28">
        <NabuPortrait className="absolute inset-0 size-full" />
        <ClayTablet mood={mood} className="absolute right-0 bottom-0 w-11" />
      </div>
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
