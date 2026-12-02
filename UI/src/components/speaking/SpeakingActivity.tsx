import { useEffect, useRef, useState } from 'react'
import { getSpeakingExercise } from '../../api/speaking'
import type { PracticeWord } from '../../api/pronounciation'
import type { CaptureMode, SpeakingExercise, SpeakingResult } from '../../api/speaking'
import { listPracticeWords, mediaUrl } from '../../api/pronounciation'
import useSpeakingActivity from '../../hooks/use_speaking_activity'
import ListenControls from './ListenControls'
import VideoRecorder from '../VideoRecorder'
import RecordingPreview from './recording_preview'
import SpeakingResults from './speaking_results'
import NabuAnswerAnimation from '../feedback/NabuAnswerAnimation'

export type SpeakingActivityProps = {
  exerciseId?: string
  expectedText?: string
  language?: string
  capture?: CaptureMode
  showReference?: boolean
  reference?: PracticeWord | null
  referencePlaceholder?: string
  showExpectedText?: boolean
  showHeading?: boolean
  showAnalysis?: boolean
  previousMismatch?: boolean
  prepareReview?: boolean
  maxDurationMs?: number
  onComplete?: (result: SpeakingResult) => void
  onAttemptReset?: () => void
  onBusyChange?: (busy: boolean) => void
  onRecordingSaved?: () => void
}

type SessionProps = SpeakingActivityProps & { referenceWord?: string | null }

function SpeakingSession({
  exerciseId, expectedText, language, capture = 'video', referenceWord,
  showReference = false, reference: providedReference, referencePlaceholder,
  showExpectedText = true, showHeading = true, showAnalysis = false, prepareReview = false, maxDurationMs,
  previousMismatch = false, onComplete, onAttemptReset, onBusyChange, onRecordingSaved,
}: SessionProps) {
  const activity = useSpeakingActivity({ exerciseId, expectedText, language, capture, prepareReview })
  const word = referenceWord ?? (expectedText?.trim().split(/\s+/).length === 1 ? expectedText.trim().toLowerCase() : null)
  const [fetchedReference, setReference] = useState<PracticeWord | null>(null)
  const reference = providedReference === undefined ? fetchedReference : providedReference
  const hasReferencePanel = showReference && Boolean(reference || referencePlaceholder)
  const [referenceError, setReferenceError] = useState('')
  const [feedbackPlay, setFeedbackPlay] = useState<{ correct: boolean; recovered: boolean; id: number } | null>(null)
  const missed = useRef(previousMismatch)
  useEffect(() => {
    if (!showReference || !word || providedReference !== undefined) return
    const controller = new AbortController()
    listPracticeWords(controller.signal).then((items) => {
      if (!controller.signal.aborted) setReference(items.find((item) => item.id === word) ?? null)
    }).catch(() => {
      if (!controller.signal.aborted) setReferenceError('Reference preview unavailable. You can still record an attempt.')
    })
    return () => controller.abort()
  }, [showReference, word, providedReference])

  useEffect(() => {
    onBusyChange?.(activity.busy || activity.capturing)
    return () => onBusyChange?.(false)
  }, [activity.busy, activity.capturing, onBusyChange])

  const duration = maxDurationMs ?? (capture === 'video' && expectedText?.trim().split(/\s+/).length === 1 ? 4500 : 30000)

  function changeRecording(file: File | null) {
    setFeedbackPlay(null)
    activity.changeRecording(file)
    onAttemptReset?.()
  }

  function retry() {
    setFeedbackPlay(null)
    activity.retry()
    onAttemptReset?.()
  }

  async function review() {
    const result = await activity.review()
    if (result) {
      const match = result.transcription?.match
      if (typeof match === 'boolean') {
        setFeedbackPlay({ correct: match, recovered: match && missed.current, id: Date.now() })
        missed.current = !match
      } else {
        setFeedbackPlay(null)
      }
      onComplete?.(result)
    }
  }

  return (
    <section aria-label="Speaking activity" className="min-w-0 [overflow-wrap:anywhere]">
      {feedbackPlay && <NabuAnswerAnimation key={feedbackPlay.id} correct={feedbackPlay.correct} recovered={feedbackPlay.recovered} onDone={() => setFeedbackPlay(null)} />}
      {showHeading && <h2 className="mb-5 text-2xl font-medium">{expectedText && showExpectedText ? `Say “${expectedText}”` : 'Your response'}</h2>}
      {exerciseId && language && language !== 'en' && expectedText && (
        <div className="mb-4"><ListenControls word={expectedText} language={language} /></div>
      )}
      {referenceError && <p className="mb-4 text-sm text-muted-foreground">{referenceError}</p>}
      <div className={`grid min-w-0 grid-cols-1 gap-4 md:gap-6 ${hasReferencePanel ? 'md:grid-cols-2' : ''}`}>
        {hasReferencePanel && (
          <section className="min-w-0 rounded-xl border bg-card p-4 shadow-card sm:p-5">
            <h3 className="mb-4 text-lg font-semibold">Watch the example</h3>
            {reference ? <><video key={word} controls playsInline preload="metadata" src={mediaUrl(reference.video_url)}
              className="aspect-video w-full rounded-xl bg-foreground object-contain" aria-label={`Reference for ${word}`} />
            <p className="mt-3 text-xs text-muted-foreground">{reference.has_audio ? 'Reference example' : referencePlaceholder || reference.source ? 'Silent video · use Listen to hear the word' : 'Visual demo reference · no audio'}</p>
            {reference.source === 'confusable-100' && (
              <>
                {exerciseId && !reference.has_audio && expectedText && <div className="mt-3"><ListenControls word={expectedText} /></div>}
                <p className="mt-3 text-xs text-muted-foreground">
                  From <a className="underline" href="https://huggingface.co/datasets/diddmstjr/confusable-100-lipreading">Confusable-100 Lipreading</a> by diddmstjr, re-encoded for playback.{' '}
                  <a className="underline" href="https://creativecommons.org/licenses/by-nc-sa/4.0/">CC BY-NC-SA 4.0</a>
                </p>
              </>
            )}
            </> :
              <div className="grid aspect-video place-items-center rounded-xl border border-dashed bg-muted p-4 text-center text-sm text-muted-foreground">
                {referencePlaceholder}
              </div>}
          </section>
        )}
        <section className="min-w-0 rounded-xl border bg-card p-4 shadow-card sm:p-5">
          <h3 className="mb-4 text-lg font-semibold">Your turn</h3>
          {activity.recording ? <RecordingPreview file={activity.recording} capture={capture} /> : (
            <VideoRecorder capture={capture} maxDurationMs={duration} disabled={activity.busy}
              onRecording={(file) => {
                changeRecording(file)
                onRecordingSaved?.()
              }}
              onRecordingChange={activity.setCapturing} />
          )}
          <p className="mt-3 text-xs text-muted-foreground">{expectedText ? 'Record the expected text.' : 'Speak freely; there is no fixed correct answer.'} Recording stops after {duration / 1000} seconds.</p>
          <details className="mt-4">
            <summary className="cursor-pointer text-sm text-muted-foreground">Upload a recording instead</summary>
            <label className="mt-3 grid gap-2 text-sm">{capture === 'audio' ? 'Audio file' : 'Video file'}
              <input type="file" disabled={activity.busy || activity.capturing}
                accept={capture === 'audio' ? 'audio/*,.webm,.m4a,.mp4' : 'video/mp4,video/quicktime,video/webm,.m4v'}
                onChange={(event) => {
                  const file = event.target.files?.[0] ?? null
                  event.currentTarget.value = ''
                  changeRecording(file)
                }}
                className="min-h-11 w-full min-w-0 max-w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-secondary file:px-3 file:py-2 file:text-secondary-foreground" />
            </label>
          </details>
        </section>
      </div>
      <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <button type="button" disabled={!activity.recording || activity.busy || activity.capturing} onClick={() => void review()}
          className="rounded-lg bg-primary px-5 py-3 font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-40">{activity.busy ? 'Reviewing…' : 'Review my attempt'}</button>
        {activity.recording && <button type="button" disabled={activity.busy} onClick={retry}
          className="rounded-lg border px-4 py-3 text-sm disabled:opacity-40">Record another attempt</button>}
      </div>
      <p role="status" aria-live="polite" className="mt-3 text-sm text-muted-foreground">{activity.busy || activity.preparation === 'preparing' ? 'Preparing your review…' : activity.result ? 'Your review is ready.' : activity.preparation === 'ready' ? 'Review ready to open.' : ''}</p>
      {activity.error && <p role="alert" className="mt-3 text-sm text-destructive">{activity.error}</p>}
      {activity.result && <SpeakingResults result={activity.result} showAnalysis={showAnalysis} onRetry={retry} />}
      {showAnalysis && !activity.result && <p className="mt-5 text-sm text-muted-foreground">{prepareReview ? 'Analysis starts as soon as your recording is ready.' : 'Analysis results will appear after review.'}</p>}
      {activity.previous && <details className="mt-5"><summary className="cursor-pointer text-sm text-muted-foreground">Replay previous attempt</summary>
        <div className="mt-3 max-w-md"><RecordingPreview file={activity.previous} capture={capture} /></div>
      </details>}
    </section>
  )
}

function ExerciseActivity(props: SpeakingActivityProps & { exerciseId: string }) {
  const [exercise, setExercise] = useState<SpeakingExercise | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    getSpeakingExercise(props.exerciseId, controller.signal).then((result) => {
      if (!controller.signal.aborted) setExercise(result)
    }).catch((err) => {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not load this exercise.')
    })
    return () => controller.abort()
  }, [props.exerciseId])
  if (error) return <p role="alert" className="text-destructive">{error}</p>
  if (!exercise) return <p role="status">Loading speaking exercise…</p>
  return <SpeakingSession {...props} expectedText={exercise.expected_text} language={exercise.language ?? props.language} prepareReview={props.prepareReview ?? Boolean(exercise.language)} referenceWord={exercise.reference_word} capture={props.capture ?? exercise.capture} />
}

export default function SpeakingActivity(props: SpeakingActivityProps) {
  // A different task gets a fresh recording session; unmounting releases media tracks and aborts requests.
  const key = JSON.stringify([props.exerciseId, props.expectedText, props.language, props.capture, props.maxDurationMs])
  return props.exerciseId
    ? <ExerciseActivity key={key} {...props} exerciseId={props.exerciseId} />
    : <SpeakingSession key={key} {...props} />
}
