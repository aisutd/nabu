import { useCallback, useEffect, useRef, useState } from 'react'
import { isHandshapeLetter } from '../../data/lessons'
import type { Question } from '../../data/lessons'
import { canContinueQuestion, handwritingPassScore, isMiss, missesBeforeReveal } from '../../data/lesson_progress'
import type { Attempt } from '../../data/lesson_progress'
import type { SpeakingResult } from '../../api/speaking'
import SpeakingActivity from '../speaking/SpeakingActivity'
import LessonPicture from './LessonPicture'
import SignVideo from './SignVideo'
import HandshapePicture from './HandshapePicture'
import { HandwritingPractice, SigningPractice } from './LetterPractice'
import NabuAnswerAnimation from '../feedback/NabuAnswerAnimation'
import SentenceSigning from './SentenceSigning'
import type { DraftWord } from '../../api/asl_exercises'
import { courseLessonHref } from '../../data/courses'
import { reportAslAvailability } from '../../hooks/use_asl_availability'

const primary = 'min-h-12 rounded-lg bg-primary px-6 py-3 font-bold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-40'
const secondary = 'min-h-11 rounded-lg border bg-card px-4 py-2 text-sm font-bold hover:bg-secondary disabled:opacity-40'

function resultMessage(question: Question, attempt: Attempt) {
  switch (question.kind) {
    case 'signing':
      return `The recognizer matched ${question.letter}.`
    case 'handwriting':
      return `${attempt.handwriting?.similarity ?? '—'}% shape similarity. Your writing meets the shape goal.`
    case 'speaking':
      return `The recognizer heard “${question.word}”.`
    case 'sentence-signing':
      return 'Both signs recognized.'
    default:
      return question.explanation
  }
}

// What went wrong, in words. There's no "try again" here: the question comes back later.
function missMessage(question: Question, attempt: Attempt) {
  switch (question.kind) {
    case 'signing':
      return `The recognizer saw ${attempt.answer}, not ${question.letter}.`
    case 'handwriting':
      return `${attempt.handwriting?.similarity ?? '—'}% shape similarity; the goal is ${handwritingPassScore}%.`
    case 'speaking':
      return `The recognizer heard “${attempt.speaking?.heard ?? ''}”.`
    case 'text':
      return question.retryHint
    default:
      return ''
  }
}

// The right answer, for the third miss.
function answerMessage(question: Question) {
  switch (question.kind) {
    case 'choice':
      return `The answer is “${question.options.find((option) => option.id === question.answer)?.text ?? ''}”. ${question.explanation}`
    case 'sentence':
      return `The sentence is “${question.explanation}”.`
    case 'text':
      return `One answer is “${question.answers[0]}”. ${question.explanation}`
    case 'speaking':
      return `The phrase is “${question.word}”.`
    case 'handwriting':
      return `This is the letter “${question.letter}”. Compare its shape with your sample.`
    case 'signing':
      return `This is how ${question.letter} looks. ${question.cue}`
    default:
      return ''
  }
}

type Props = {
  question: Question
  // The latest answer on this turn, if the learner left and came back.
  previous?: Attempt
  // How many earlier turns this question was missed on.
  missedBefore: number
  // This turn is the question coming back after a miss.
  returning: boolean
  onAttempt: (attempt: Attempt) => void
  onAdvance: () => void
  onSkip: (attempt: Attempt) => void
  onBusyChange: (busy: boolean) => void
}

export default function QuestionActivity({ question, previous, missedBefore, returning, onAttempt, onAdvance, onSkip, onBusyChange }: Props) {
  const [attempt, setAttempt] = useState<Attempt | null>(previous ?? null)
  const missNow = isMiss(question, attempt)
  const revealNow = missNow && missedBefore + 1 >= missesBeforeReveal
  const [selected, setSelected] = useState<string[]>(() => revealNow ? revealedSelection(question) : previous?.answerIds ?? [])
  const [written, setWritten] = useState(() => revealNow && question.kind === 'text' ? question.answers[0] : previous?.answer ?? '')
  const [busy, setBusy] = useState(false)
  const [feedbackPlay, setFeedbackPlay] = useState<{ correct: boolean; recovered: boolean; id: number } | null>(null)
  // After "Check answer" that button disappears; focus moves to Continue instead of
  // falling back to the top of the page.
  const justChecked = useRef(false)
  const continueButton = useRef<HTMLButtonElement>(null)
  const knowledgeQuestion = question.kind === 'choice' || question.kind === 'sentence' || question.kind === 'text'
  const checked = knowledgeQuestion && attempt !== null && !attempt.skipped
  const ready = canContinueQuestion(question, attempt)
  const settled = ready || missNow

  const reportBusy = useCallback((value: boolean) => {
    setBusy(value)
    onBusyChange(value)
  }, [onBusyChange])

  useEffect(() => {
    if (!justChecked.current) return
    justChecked.current = false
    continueButton.current?.focus()
  }, [attempt])

  function makeAttempt(answerIds: string[], answer: string, correct: boolean | null, skipped = false): Attempt {
    return { questionId: question.id, answerIds, answer, correct, skipped, createdAt: new Date().toISOString() }
  }

  function submitAnswer(next: Attempt) {
    const correct = canContinueQuestion(question, next)
    // Getting a question right when it comes back is a recovery, celebrated as one.
    if (!correct || returning || !knowledgeQuestion) setFeedbackPlay({ correct, recovered: correct && returning, id: Date.now() })
    // On the third miss the right answer is filled in, so the learner sees it in place.
    if (isMiss(question, next) && missedBefore + 1 >= missesBeforeReveal) {
      setSelected(revealedSelection(question))
      if (question.kind === 'text') setWritten(question.answers[0])
    }
    setAttempt(next)
    onAttempt(next)
  }

  function checkAnswer() {
    if (checked) return
    justChecked.current = true
    let next: Attempt
    if (question.kind === 'text') {
      const answer = written.toLowerCase().replace(/[‘’]/g, "'").replace(/[.,!?]/g, ' ').trim().replace(/\s+/g, ' ')
      const response = answer.replace(/^(hello|hi|hey|good morning) /, '')
      next = makeAttempt([], written.trim(), question.answers.some((accepted) => accepted.toLowerCase() === response))
    } else if (question.kind === 'choice' || question.kind === 'sentence') {
      const correct = question.kind === 'choice' ? selected[0] === question.answer : selected.join('|') === question.order.join('|')
      const options = question.kind === 'choice' ? question.options : question.tokens
      const text = selected.map((id) => options.find((option) => option.id === id)?.text ?? '').join(' ').replace(/\s+([.,!?])/g, '$1')
      next = makeAttempt(selected, text, correct)
    } else {
      return
    }
    submitAnswer(next)
  }

  function speakingComplete(result: SpeakingResult) {
    const next = makeAttempt([], result.transcription?.heard ?? '', null)
    next.speaking = {
      recordingId: result.recording_id, heard: result.transcription?.heard ?? null,
      expected: result.expected_text, match: result.transcription?.match ?? null,
      hasResult: Boolean(result.transcription || result.comparison),
      checks: result.checks, neural: result.comparison?.neural,
    }
    justChecked.current = true
    if (isMiss(question, next)) setFeedbackPlay({ correct: false, recovered: false, id: Date.now() })
    setAttempt(next)
    onAttempt(next)
  }

  function checkSign(letter: string) {
    if (question.kind !== 'signing') return
    // A recognized letter is real evidence that fingerspelling works on this setup.
    if (letter) reportAslAvailability({ service: 'up', fingerspellingWorks: true })
    justChecked.current = true
    submitAnswer(makeAttempt([], letter, letter === question.letter))
  }

  // Progress is saved only here: after Verify returned a complete result.
  function sentenceComplete(words: DraftWord[]) {
    justChecked.current = true
    const next = makeAttempt([], words.map((word) => word.text).join(' '), true)
    setAttempt(next)
    onAttempt(next)
  }

  function reviewHandwriting(similarity: number) {
    if (question.kind !== 'handwriting') return
    justChecked.current = true
    submitAnswer({ ...makeAttempt([], question.letter, null), handwriting: { similarity } })
  }

  const showFeedback = attempt && !attempt.skipped && !busy
  const handwriting = question.kind === 'handwriting'
  const unconfirmedSpeech = question.kind === 'speaking' && !attempt?.speaking?.heard && attempt?.speaking?.match !== false
  const feedbackTitle = ready ? (handwriting ? 'Shape goal met!' : 'Correct!')
    : revealNow ? 'Here’s the answer'
    : missNow ? 'Not quite'
    : unconfirmedSpeech ? 'Try another recording' : 'Not quite'
  const feedbackText = ready ? resultMessage(question, attempt!)
    : revealNow ? answerMessage(question)
    : missNow ? `${missMessage(question, attempt!)} This one comes back at the end of the lesson.`.trim()
    : unconfirmedSpeech ? `The review couldn’t confirm “${question.kind === 'speaking' ? question.word : ''}”. Try a new recording.`
    : question.kind === 'signing' ? 'No letter was recognized. Hold your hand in view and check again.'
    : ''
  const continueHint = question.kind === 'speaking' ? `Say “${question.word}” and review it to continue.`
    : question.kind === 'signing' ? `Check your ${question.letter} to continue.`
    : question.kind === 'sentence-signing' ? 'Verify a full match to continue.'
    : `Check a sample of your writing to continue.`

  return (
    <div>
      {feedbackPlay && <NabuAnswerAnimation key={feedbackPlay.id} correct={feedbackPlay.correct} recovered={feedbackPlay.recovered} onDone={() => setFeedbackPlay(null)} />}
      {returning && !settled && <p className="mb-4 inline-flex rounded-full border bg-card px-3 py-1 text-sm font-bold">Coming back to this one</p>}
      {!knowledgeQuestion && missNow ? (
        // After a miss the camera or microphone closes: no instant retry, the question returns later.
        <MissedActivity question={question} revealed={revealNow} />
      ) : question.kind === 'speaking' ? (
        <>
          <p className="mb-5 text-muted-foreground">{question.prompt}</p>
          {/* Without a server exercise the lesson supplies the words; phrases in other languages
              are checked by transcribing audio, the same way the server's own phrase exercises are. */}
          {question.exerciseId ? (
            <SpeakingActivity exerciseId={question.exerciseId} showReference={question.showReference}
              onComplete={speakingComplete} onAttemptReset={() => setAttempt(null)} onBusyChange={reportBusy} />
          ) : (
            <SpeakingActivity expectedText={question.word} language={question.language} capture="audio" prepareReview={Boolean(question.language)}
              showReference={question.showReference}
              onComplete={speakingComplete} onAttemptReset={() => setAttempt(null)} onBusyChange={reportBusy} />
          )}
        </>
      ) : question.kind === 'signing' ? (
        <SigningPractice question={question} onCheck={checkSign} />
      ) : question.kind === 'sentence-signing' ? (
        <SentenceSigning exerciseId={question.exerciseId} prompt={question.prompt} anyOrder onComplete={sentenceComplete} />
      ) : question.kind === 'handwriting' ? (
        <HandwritingPractice question={question} onReview={reviewHandwriting} onReset={() => setAttempt(null)} onBusyChange={reportBusy} />
      ) : (
        <section className="rounded-xl border bg-card p-5 shadow-card sm:p-8">
          {question.kind === 'choice' && question.picture && <LessonPicture picture={question.picture} />}
          {question.kind === 'choice' && question.signVideo && <SignVideo sign={question.signVideo} />}
          <h2 className="text-2xl">{question.prompt}</h2>
          {question.kind === 'choice' && question.handshapes && (
            // Decorative for screen readers: the written description below says the same thing,
            // and naming the letter would give the answer away.
            <ol className="mt-4 flex flex-wrap gap-3" aria-hidden="true">
              {question.handshapes.map((letter, index) => <li key={index}><HandshapePicture letter={letter} /></li>)}
            </ol>
          )}
          {question.kind === 'choice' && question.context && <p className="mt-4 rounded-lg bg-secondary p-4 text-lg">{question.context}</p>}
          {question.kind === 'choice' ? (
            <fieldset disabled={checked} className="mt-6 space-y-3">
              <legend className="sr-only">Choose one answer</legend>
              {question.options.map((option) => <label key={option.id} className={`flex min-h-14 cursor-pointer items-center gap-3 rounded-lg border p-4 ${selected[0] === option.id ? 'border-primary bg-primary/10' : 'bg-card hover:bg-secondary'}`}>
                <input type="radio" name={question.id} value={option.id} checked={selected[0] === option.id} onChange={() => setSelected([option.id])} className="size-4 shrink-0 accent-primary" />
                {option.handshape && <HandshapePicture letter={option.handshape} size="size-20" />}
                <span>{option.text}</span>
              </label>)}
            </fieldset>
          ) : question.kind === 'text' ? (
            <label className="mt-6 block font-bold">
              Your reply
              <input type="text" value={written} onChange={(event) => setWritten(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing && written.trim()) checkAnswer()
                }}
                disabled={checked} maxLength={200}
                className="mt-2 block min-h-12 w-full rounded-lg border border-input bg-background px-4 py-2 font-normal" />
            </label>
          ) : (
            <div className="mt-6">
              <div aria-label="Your sentence" className="flex min-h-20 flex-wrap items-center gap-2 rounded-lg border border-dashed bg-secondary p-4">
                {selected.length === 0 && <p className="text-sm text-muted-foreground">Choose tiles below. Tap a chosen tile to remove it.</p>}
                {selected.map((id, index) => <button key={id} type="button" disabled={checked} onClick={() => setSelected(selected.filter((_, position) => position !== index))} aria-label={`Remove ${question.tokens.find((token) => token.id === id)?.text}`} className={secondary}>{question.tokens.find((token) => token.id === id)?.text}</button>)}
              </div>
              <div aria-label="Available words" className="mt-4 flex flex-wrap gap-2">{question.tokens.map((token) => <button key={token.id} type="button" disabled={checked || selected.includes(token.id)} onClick={() => setSelected([...selected, token.id])} aria-label={`Add ${token.text}`} className={secondary}>{token.text}</button>)}</div>
              <button type="button" disabled={checked || selected.length === 0} onClick={() => setSelected([])} className="mt-4 min-h-11 text-sm font-bold text-muted-foreground disabled:opacity-40">Clear sentence</button>
            </div>
          )}
        </section>
      )}
      {showFeedback && feedbackText && <div role="status" className={`mt-6 flex items-start gap-4 rounded-xl border p-5 shadow-card ${ready ? 'border-success bg-success/15' : 'border-warning bg-warning/15'}`}>
        <span aria-hidden="true" className={`grid size-10 shrink-0 place-items-center rounded-full text-xl font-extrabold ${ready ? 'bg-success/25' : 'bg-warning/30'}`}>{ready ? '✓' : '!'}</span>
        <div>
          <p className="font-heading text-2xl leading-tight font-semibold">{feedbackTitle}</p>
          <p className="mt-1 text-sm text-muted-foreground">{feedbackText}</p>
        </div>
      </div>}
      <footer className="mt-6 flex flex-wrap items-center justify-between gap-3">
        {!knowledgeQuestion ? (
          <div>
            {/* Sentence signing can't be skipped into a finished lesson: leaving awards nothing. */}
            {question.kind === 'sentence-signing'
              ? <a href={courseLessonHref('asl', '')} className="inline-flex min-h-11 items-center px-2 text-sm text-muted-foreground underline underline-offset-4">Leave for now</a>
              : !settled && <button type="button" disabled={busy} onClick={() => onSkip(makeAttempt([], '', null, true))} className="min-h-11 px-2 text-sm text-muted-foreground underline underline-offset-4 disabled:opacity-40">Skip this question</button>}
            {!settled && !showFeedback && <p className="text-xs text-muted-foreground">{continueHint}</p>}
          </div>
        ) : !checked && (
          <button type="button" onClick={checkAnswer} disabled={question.kind === 'text' ? !written.trim() : selected.length === 0 || (question.kind === 'sentence' && selected.length !== question.tokens.length)} className={primary}>Check answer</button>
        )}
        <button ref={continueButton} type="button" disabled={busy || !settled} onClick={onAdvance} className={`ml-auto ${primary}`}>Continue →</button>
      </footer>
    </div>
  )
}

// What a third miss fills in for the questions with a visible answer.
function revealedSelection(question: Question): string[] {
  if (question.kind === 'choice') return [question.answer]
  if (question.kind === 'sentence') return question.order
  return []
}

// Stands in for the camera, microphone or upload after a miss. On the third miss it shows the
// answer itself: the phrase, the letter, or the handshape drawing.
function MissedActivity({ question, revealed }: { question: Question; revealed: boolean }) {
  return (
    <section className="rounded-xl border bg-card p-5 shadow-card sm:p-8">
      <h2 className="text-2xl">{question.prompt}</h2>
      {revealed && question.kind === 'signing' && isHandshapeLetter(question.letter) && (
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <HandshapePicture letter={question.letter} label={`Handshape for the letter ${question.letter}`} size="size-40" />
          <p className="min-w-0 flex-1 basis-48 text-lg">{question.cue}</p>
        </div>
      )}
      {revealed && question.kind === 'handwriting' && <p className="mt-4 font-heading text-8xl leading-none" aria-label={`The letter ${question.letter}`}>{question.letter}</p>}
      {revealed && question.kind === 'speaking' && <p className="mt-4 rounded-lg bg-secondary p-4 text-2xl font-semibold" lang={question.language}>{question.word}</p>}
      {!revealed && <p className="mt-3 text-muted-foreground">You’ll get another go at the end of the lesson.</p>}
    </section>
  )
}
