import { useEffect, useRef, useState } from 'react'

export default function ListenControls({ word, language = 'en-US' }: { word: string; language?: string }) {
  const [slow, setSlow] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [error, setError] = useState('')
  const currentSpeech = useRef<SpeechSynthesisUtterance | null>(null)

  useEffect(() => () => {
    if (currentSpeech.current) {
      currentSpeech.current = null
      window.speechSynthesis.cancel()
    }
  }, [])

  function listen() {
    if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
      setError('Audio playback is unavailable in this browser.')
      return
    }
    const synth = window.speechSynthesis
    const utterance = new SpeechSynthesisUtterance(word)
    utterance.lang = language
    utterance.rate = slow ? 0.65 : 1
    const voices = synth.getVoices()
    const preferredLanguage = language.toLowerCase()
    const exactMatches = voices.filter((voice) => voice.lang.toLowerCase() === preferredLanguage)
    const matchingVoices = exactMatches.length ? exactMatches : voices.filter(
      (voice) => voice.lang.toLowerCase().split('-')[0] === preferredLanguage.split('-')[0],
    )
    utterance.voice = matchingVoices.find((voice) => voice.localService) ?? matchingVoices[0] ?? null
    function finish() {
      if (currentSpeech.current !== utterance) return false
      currentSpeech.current = null
      setPlaying(false)
      return true
    }
    utterance.onend = finish
    utterance.onerror = () => {
      if (finish()) setError('Could not play the word. Check that a voice for this language is available on this device.')
    }
    currentSpeech.current = utterance
    synth.cancel()
    setError('')
    setPlaying(true)
    synth.speak(utterance)
  }

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={listen}
          className="flex min-h-12 items-center gap-2 rounded-lg bg-primary px-5 font-bold text-primary-foreground hover:bg-primary/90">
          <span aria-hidden="true" className="text-xs">▶</span>{playing ? 'Play again' : 'Listen'}
        </button>
        <button type="button" aria-pressed={slow} onClick={() => setSlow(!slow)}
          className="min-h-12 rounded-lg border bg-card px-4 text-sm font-bold text-secondary-foreground aria-pressed:border-primary aria-pressed:text-primary">
          Slow
        </button>
      </div>
      {error && <p className="mt-2 text-sm text-destructive" role="status">{error}</p>}
    </div>
  )
}
