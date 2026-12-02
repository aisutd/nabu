import { useEffect, useState } from 'react'
import { clearLiveSentence, fetchLiveSentence } from '../../api/asl_exercises'
import { emptySentence, parseLiveSentence, percent, sentencePollMs, wordText } from '../../data/live_sentence'
import type { LiveSentence } from '../../data/live_sentence'

const card = 'rounded-xl border bg-card p-5 shadow-card'

// The sentence being signed live: the language model's best reading, any equally likely
// alternatives, and each word's top camera guesses with the chosen one ticked (a tick and
// bold text, so colour is never the only signal).
export default function LiveSentenceCard({ capability }: { capability: string | null }) {
  const [sentence, setSentence] = useState<LiveSentence>(emptySentence)
  const [clearError, setClearError] = useState('')

  useEffect(() => {
    let stopped = false
    let timer: number | undefined
    async function poll() {
      const reply = parseLiveSentence(await fetchLiveSentence(capability))
      if (stopped) return
      if (reply) setSentence(reply)
      timer = window.setTimeout(poll, sentencePollMs)
    }
    void poll()
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }, [capability])

  async function startOver() {
    setClearError('')
    if (await clearLiveSentence(capability)) setSentence(emptySentence)
    else setClearError('Couldn’t start a new sentence. Try again in a moment.')
  }

  return (
    <section className={card} aria-labelledby="live-sentence-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="live-sentence-title" className="font-heading text-xl font-semibold">Sentence</h2>
        <button type="button" onClick={() => void startOver()}
          className="min-h-11 rounded-lg bg-secondary px-5 py-2 font-bold text-secondary-foreground focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-action">
          New sentence
        </button>
      </div>
      <p aria-live="polite" className="min-h-10 py-2 font-heading text-3xl">{sentence.text}</p>
      {sentence.alternatives.length > 0 && (
        <p className="text-lg">Did you mean: {sentence.alternatives.join(' · ')}?</p>
      )}
      {sentence.grid.length > 0 && (
        <ol aria-label="Top guesses for each signed word" className="mt-3 flex flex-wrap gap-3">
          {sentence.grid.map((column, index) => (
            <li key={index} className="flex min-w-24 flex-col gap-1 rounded-lg bg-muted p-2">
              <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Word {index + 1}</span>
              {column.map((guess) => {
                const chosen = guess.label === sentence.labels[index]
                return (
                  <span key={guess.label} className={chosen ? 'rounded-md bg-card px-2 py-1 font-bold ring-2 ring-primary' : 'px-2 py-1 text-muted-foreground'}>
                    {chosen && <><span aria-hidden>✓ </span><span className="sr-only">Chosen: </span></>}{wordText(guess.label)} {percent(guess.score)}
                  </span>
                )
              })}
            </li>
          ))}
        </ol>
      )}
      <p className="mt-3 text-sm text-muted-foreground">
        {sentence.grid.length > 0 && !sentence.languageModel
          ? 'The English check is off on this computer, so the camera’s top guess is used.'
          : 'Sign words with a short pause after each. Rest for 2 seconds to start a new sentence.'}
      </p>
      {clearError && <p role="alert" className="mt-2 text-sm text-destructive">{clearError}</p>}
    </section>
  )
}
