import { useEffect, useRef, useState } from 'react'
import { listPracticeWords } from '../api/pronounciation'
import type { PracticeWord } from '../api/pronounciation'
import { listSpeakingLanguages } from '../api/speaking'
import type { PracticeLanguage } from '../api/speaking'
import { dayKey, practiceStreak, pronunciationProgressKey, readPracticeHistory } from '../data/pronunciation_progress'
import SpeakingActivity from './speaking/SpeakingActivity'
import ListenControls from './speaking/ListenControls'
import useCourse from '../hooks/use_course'
import { courseSpeechLanguage } from '../data/courses'

type Mode = 'guided' | 'independent' | 'read-aloud' | 'free'

const englishLanguage: PracticeLanguage = { code: 'en', name: 'English', transcription: { supported: true } }

type Translator = {
  translate(text: string, options: { signal: AbortSignal }): Promise<string>
  destroy(): void
}

type LanguageDetector = {
  detect(text: string, options: { signal: AbortSignal }): Promise<{ detectedLanguage: string; confidence: number }[]>
  destroy(): void
}

type TranslationBrowser = Window & {
  Translator?: {
    availability(options: { sourceLanguage: string; targetLanguage: string }): Promise<string>
    create(options: { sourceLanguage: string; targetLanguage: string; signal: AbortSignal }): Promise<Translator>
  }
  LanguageDetector?: { create(options: { signal: AbortSignal }): Promise<LanguageDetector> }
}

const sourceCodes = 'ar bg bn cs da de el en es fi fr he hi hr hu id it ja kn ko lt mr nl no pl pt ro ru sk sl sv ta te th tr uk vi zh zh-Hant'.split(' ')
const languageNames = new Intl.DisplayNames(['en'], { type: 'language' })
const sourceOptions = sourceCodes.map((code) => ({ code, name: languageNames.of(code) ?? code }))
  .sort((first, second) => first.name.localeCompare(second.name, 'en'))

const commonTranslations: ReadonlyArray<Record<string, string>> = [
  { en: 'hello', es: 'hola', fr: 'bonjour' },
  { en: 'thank you', es: 'gracias', fr: 'merci' },
  { en: 'goodbye', es: 'adiós', fr: 'au revoir' },
  { en: 'please', es: 'por favor', fr: 's’il vous plaît' },
  { en: 'good evening', es: 'buenas noches', fr: 'bonsoir' },
  { en: 'water', es: 'agua', fr: 'eau' },
]

function findCommonTranslation(text: string, source: string, target: string) {
  const normalized = text.normalize('NFC').trim().toLowerCase().replace(/^[¡¿]+|[.!?]+$/g, '').trim().replaceAll("'", '’')
  for (const row of commonTranslations) {
    const match = Object.entries(row).find(([code, word]) => (source === 'auto' || code === source) && word === normalized)
    if (match && row[target]) return { source: match[0], text: row[target] }
  }
}

const starterWords = [
  { id: 'bad', word: 'bad', ipa: '/bæd/', cue: 'Open your jaw for “aa” and finish with a soft D.' },
  { id: 'back', word: 'back', ipa: '/bæk/', cue: 'Keep the same vowel as “bad” and finish with a K sound.' },
  { id: 'bail', word: 'bail', ipa: '/beɪl/', cue: 'Glide through the vowel in “day,” then touch your tongue just behind your upper teeth for L.' },
  { id: 'june', word: 'June', ipa: '/dʒuːn/', cue: 'Round your lips for “oo,” then finish with your tongue behind your upper teeth.' },
  { id: 'kent', word: 'Kent', ipa: '/kɛnt/', cue: 'Use the vowel in “bed,” then move from N to T.' },
]

const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const monthFormat = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' })

const playbackBars = [22, 42, 65, 38, 78, 100, 54, 74, 42, 62, 33, 18]

export default function PronunciationPractice() {
  const [languages, setLanguages] = useState([englishLanguage])
  const course = useCourse()
  const [language, setLanguage] = useState<string>(() => courseSpeechLanguage[course] ?? 'en')
  const [languageStatus, setLanguageStatus] = useState<'loading' | 'ready' | 'offline'>('loading')
  const [sourceLanguage, setSourceLanguage] = useState('auto')
  const [promptInput, setPromptInput] = useState('')
  const [translationError, setTranslationError] = useState('')
  const [translating, setTranslating] = useState(false)
  const translationRequest = useRef<AbortController | null>(null)
  const detector = useRef<LanguageDetector | null>(null)
  const detected = useRef<{ text: string; code: string } | null>(null)
  const translator = useRef<{ source: string; target: string; instance: Translator } | null>(null)
  const [detectedSource, setDetectedSource] = useState('')
  const [translatedWords, setTranslatedWords] = useState<Record<string, string[]>>({})
  const [translatedSelection, setTranslatedSelection] = useState('')
  const [audioMode, setAudioMode] = useState<Mode>('read-aloud')
  const english = language === englishLanguage.code
  const [references, setReferences] = useState<PracticeWord[]>([])
  const [referenceStatus, setReferenceStatus] = useState<'loading' | 'ready' | 'offline'>('loading')
  const wordIndex = useRef<HTMLDetailsElement>(null)
  const [selected, setSelected] = useState(starterWords[0].id)
  const [mode, setMode] = useState<Mode>('guided')
  const [busy, setBusy] = useState(false)
  const [history, setHistory] = useState(readPracticeHistory)
  const [today, setToday] = useState(() => new Date())
  const [storageUnavailable, setStorageUnavailable] = useState(false)

  useEffect(() => () => {
    translationRequest.current?.abort()
    detector.current?.destroy()
    translator.current?.instance.destroy()
    detector.current = null
    translator.current = null
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    listSpeakingLanguages(controller.signal).then(({ languages }) => {
      if (!controller.signal.aborted) {
        setLanguages([englishLanguage, ...languages.filter((item) => (item.code === 'es' || item.code === 'fr') && item.transcription.supported)])
        setLanguageStatus('ready')
      }
    }).catch(() => {
      if (!controller.signal.aborted) setLanguageStatus('offline')
    })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    listPracticeWords(controller.signal).then((items) => {
      if (!controller.signal.aborted) {
        setReferences(items)
        setReferenceStatus('ready')
      }
    }).catch(() => {
      if (!controller.signal.aborted) setReferenceStatus('offline')
    })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    function refreshDay() {
      setToday(new Date())
    }
    function syncHistory(event: StorageEvent) {
      if (event.key === pronunciationProgressKey || event.key === null) setHistory(readPracticeHistory())
    }
    const timer = window.setInterval(refreshDay, 30_000)
    window.addEventListener('focus', refreshDay)
    window.addEventListener('storage', syncHistory)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refreshDay)
      window.removeEventListener('storage', syncHistory)
    }
  }, [])

  const practiced = new Set(Object.values(history).flat())
  const prefix = `${language}:`
  const savedTranslations = [...practiced].filter((id) => id.startsWith(prefix)).map((id) => id.slice(prefix.length))
  const languageWords = new Set([...(translatedWords[language] ?? []), ...savedTranslations])
  const catalog = english ? [
    ...starterWords,
    ...references.filter((item) => !starterWords.some((word) => word.id === item.id))
      .map((item) => ({ id: item.id, word: item.word, ipa: '', cue: 'Listen to the word, then say it at a comfortable pace.' })),
  ] : []
  const catalogWords = new Set(catalog.map(({ word }) => word.toLowerCase()))
  const words = [
    ...catalog,
    ...[...languageWords].filter((word) => !catalogWords.has(word.toLowerCase()))
      .map((word) => ({ id: `${language}:${word}`, word, ipa: '', cue: 'Listen to the phrase, then record your take.' })),
  ].sort((first, second) => first.word.localeCompare(second.word, language))
  const active = words.find((word) => word.id === (english ? selected : translatedSelection)) ?? words[0]
  const withCatalog = english && !active?.id.startsWith(prefix)
  const activity = withCatalog ? mode : audioMode
  const free = activity === 'free'
  const reference = english ? references.find((item) => item.id === active?.id) ?? null : null
  const practicedCount = words.filter((word) => practiced.has(word.id)).length
  const completedToday = Object.hasOwn(history, dayKey(today))
  const streak = practiceStreak(history, today)
  const year = today.getFullYear()
  const month = today.getMonth()
  const firstDay = new Date(year, month, 1)
  const monthLabel = monthFormat.format(firstDay)
  const leadingDays = (firstDay.getDay() + 6) % 7
  const monthLength = new Date(year, month + 1, 0).getDate()
  const calendarDays = Array.from({ length: 42 }, (_, index) => {
    const day = index - leadingDays + 1
    return day >= 1 && day <= monthLength ? new Date(year, month, day) : null
  })

  async function translatePrompt() {
    const text = promptInput.trim()
    if (!text || busy || translationRequest.current) return
    setTranslationError('')
    const browser = window as TranslationBrowser
    const controller = new AbortController()
    const { signal } = controller
    translationRequest.current = controller
    setTranslating(true)
    setDetectedSource('')
    try {
      const common = findCommonTranslation(text, sourceLanguage, language)
      let source = common?.source ?? sourceLanguage
      if (source === 'auto') {
        if (!browser.LanguageDetector) throw new Error('Automatic detection requires a supported desktop browser. You can also select the source language.')
        if (detected.current?.text === text) {
          source = detected.current.code
        } else {
          if (!detector.current) {
            const instance = await browser.LanguageDetector.create({ signal })
            if (signal.aborted) {
              instance.destroy()
              return
            }
            detector.current = instance
          }
          const [result] = await detector.current.detect(text, { signal })
          signal.throwIfAborted()
          if (!result || result.detectedLanguage === 'und' || result.confidence < 0.35) {
            throw new Error('Could not identify the language. Try a longer phrase or choose the source language.')
          }
          source = result.detectedLanguage === 'cmn' ? 'zh' : result.detectedLanguage
          detected.current = { text, code: source }
        }
      }
      if (sourceLanguage === 'auto') setDetectedSource(languageNames.of(source) ?? source)

      let translated = common?.text ?? text
      if (!common && source !== language) {
        if (!browser.Translator) throw new Error('Translation requires a supported desktop browser, such as Chrome.')
        if (translator.current?.source !== source || translator.current.target !== language) {
          const pair = { sourceLanguage: source, targetLanguage: language }
          if (await browser.Translator.availability(pair) === 'unavailable') {
            throw new Error('This browser does not have translation available for the selected language pair.')
          }
          signal.throwIfAborted()
          const instance = await browser.Translator.create({ ...pair, signal })
          if (signal.aborted) {
            instance.destroy()
            return
          }
          translator.current?.instance.destroy()
          translator.current = { source, target: language, instance }
        }
        translated = (await translator.current.instance.translate(text, { signal })).trim()
      }
      signal.throwIfAborted()
      if (!translated || translated.length > 500) throw new Error('Try a shorter word or phrase.')
      setTranslatedWords((previous) => {
        const existing = previous[language] ?? []
        return existing.includes(translated) ? previous : { ...previous, [language]: [...existing, translated] }
      })
      const catalogMatch = catalog.find(({ word }) => word.toLowerCase() === translated.toLowerCase())
      const translatedId = `${language}:${translated}`
      if (english) {
        setSelected(catalogMatch?.id ?? translatedId)
        if (catalogMatch && mode === 'free') setMode('guided')
      } else {
        setTranslatedSelection(translatedId)
      }
      setAudioMode('read-aloud')
    } catch (error) {
      if (signal.aborted) return
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        setTranslationError('The browser needs another click to download this language pair. Press Translate again.')
      } else {
        setTranslationError(error instanceof Error && !(error instanceof DOMException)
          ? error.message : 'The browser couldn’t load or run the translation model. Check your connection and try Translate again.')
      }
    } finally {
      translationRequest.current = null
      if (!signal.aborted) setTranslating(false)
    }
  }

  function closeWordIndex() {
    const index = wordIndex.current
    if (!index?.open) return
    index.open = false
    index.querySelector('summary')?.focus()
  }

  function markPractice() {
    const date = new Date()
    const key = dayKey(date)
    const latest = { ...history, ...readPracticeHistory() }
    const wordsToday = new Set(latest[key] ?? [])
    if (!free && active) wordsToday.add(active.id)
    const updated = { ...latest, [key]: [...wordsToday] }
    setToday(date)
    setHistory(updated)
    try {
      localStorage.setItem(pronunciationProgressKey, JSON.stringify(updated))
      setStorageUnavailable(false)
    } catch {
      setStorageUnavailable(true)
    }
  }

  const referencePlaceholder = referenceStatus === 'loading' ? 'Looking for a video example…'
    : referenceStatus === 'offline' ? 'The video is offline. You can still listen and record.'
    : 'No video example is installed for this word.'

  return (
    <div className="space-y-6 pb-10">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">Pronunciation studio</h1>
          <p className="mt-2 text-muted-foreground">Listen, record your take, and play it back.</p>
        </div>
        <div>
          <label className="flex flex-wrap items-center gap-2 text-sm font-bold">
            Practice language
            <select
              value={language}
              disabled={busy || translating || languageStatus !== 'ready'}
              onChange={(event) => {
                setLanguage(event.target.value)
                setDetectedSource('')
                setTranslationError('')
              }}
              className="min-h-11 rounded-lg border bg-card px-3 font-semibold disabled:opacity-50"
            >
              {languages.map((item) => <option key={item.code} value={item.code}>{item.name}</option>)}
              <option disabled>More coming soon</option>
            </select>
          </label>
          {languageStatus === 'offline' && <p role="status" className="mt-1 text-xs text-muted-foreground">Other languages are unavailable right now.</p>}
        </div>
      </header>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2.3fr)_minmax(15rem,1fr)]">
        <section aria-label="Practice prompt" className="relative isolate flex min-h-56 flex-col justify-between gap-5 overflow-hidden rounded-xl border bg-secondary p-5 shadow-card sm:p-7">
          {!free && <div aria-hidden="true" className="absolute inset-y-0 right-0 -z-10 hidden w-1/3 items-center justify-center gap-1.5 text-primary/15 sm:flex">
            {playbackBars.map((height, index) => <span key={index} style={{ height: `${height * 0.9}px` }} className="w-1.5 rounded-full bg-current" />)}
          </div>}
          <div>
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <h2 lang={free || !active ? undefined : language} className="break-words font-heading text-5xl font-semibold tracking-tight text-foreground sm:text-6xl">
                {free ? 'Free response' : active?.word ?? 'Translate a prompt'}
              </h2>
              {!free && active?.ipa && <span aria-label="Phonetic spelling" className="text-lg font-semibold text-primary">{active.ipa}</span>}
            </div>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{free ? 'Say whatever you like, then replay your recording.' : active?.cue}</p>
          </div>
          {!free && active && <ListenControls key={active.id} word={active.word} language={english ? undefined : language} />}
          <details key={language} open={!english} className="max-w-lg space-y-3">
            <summary className="cursor-pointer text-sm font-bold">Translate into {languages.find((item) => item.code === language)?.name}</summary>
            <form className="space-y-3" onSubmit={(event) => {
              event.preventDefault()
              void translatePrompt()
            }}>
              <label className="flex flex-wrap items-center gap-2 text-sm font-bold">
                Translate from
                <select
                  value={sourceLanguage}
                  disabled={busy || translating}
                  onChange={(event) => {
                    setSourceLanguage(event.target.value)
                    setDetectedSource('')
                    setTranslationError('')
                  }}
                  className="min-h-11 rounded-lg border bg-card px-3"
                >
                  <option value="auto">Auto-detect</option>
                  {sourceOptions.map((item) => <option key={item.code} value={item.code}>{item.name}</option>)}
                </select>
              </label>
              <label htmlFor="pronunciation-prompt" className="block text-sm font-bold">Word or phrase you know</label>
              <div className="flex flex-wrap gap-2">
                <input
                  id="pronunciation-prompt"
                  lang={sourceLanguage === 'auto' ? undefined : sourceLanguage}
                  value={promptInput}
                  onChange={(event) => { setPromptInput(event.target.value); setDetectedSource(''); setTranslationError('') }}
                  maxLength={500}
                  disabled={busy || translating}
                  className="min-h-11 min-w-0 flex-1 rounded-lg border bg-card px-3"
                />
                <button type="submit" disabled={busy || translating || !promptInput.trim()}
                  className="min-h-11 rounded-lg bg-primary px-4 font-bold text-primary-foreground disabled:opacity-50">
                  {sourceLanguage === language ? 'Set prompt' : 'Translate'}
                </button>
              </div>
            </form>
            {translating && <p role="status" className="text-sm text-muted-foreground">Translating… Your browser may download a language pack on first use.</p>}
            {translationError && <p role="alert" className="text-sm text-destructive">{translationError}</p>}
            {detectedSource && <p role="status" className="text-sm text-muted-foreground">Detected {detectedSource}</p>}
          </details>
        </section>
        <aside aria-label="Practice streak" className="flex flex-col gap-4 rounded-xl border bg-card p-5 shadow-card">
          <div>
            <h2 className="text-xl font-semibold">Daily streak</h2>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-heading text-5xl font-semibold leading-none text-primary">{streak}</span>
              <span className="font-bold text-muted-foreground">{streak === 1 ? 'day' : 'days'}</span>
            </div>
          </div>
          <div>
            <h3 className="mb-2 text-sm font-bold">{monthLabel}</h3>
            <ol aria-label={`Practice days for ${monthLabel}`} className="grid grid-cols-7 gap-1 text-center">
              {weekdays.map((day) => <li key={day} className="text-[0.65rem] font-bold text-muted-foreground">{day}</li>)}
              {calendarDays.map((date, index) => {
                if (!date) return <li key={`empty-${index}`} aria-hidden="true" className="min-h-7" />
                const key = dayKey(date)
                const done = Object.hasOwn(history, key)
                const isToday = key === dayKey(today)
                return (
                  <li key={key} aria-current={isToday ? 'date' : undefined}
                    className={`grid min-h-7 place-items-center rounded-md text-xs font-bold ${done ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'} ${isToday ? 'ring-1 ring-inset ring-primary' : ''}`}>
                    <span aria-hidden="true">{date.getDate()}{done && <span className="ml-0.5">·</span>}</span>
                    <span className="sr-only">{date.toLocaleDateString()}, {done ? 'practiced' : 'no practice'}</span>
                  </li>
                )
              })}
            </ol>
          </div>
          <p role="status" className="text-xs text-muted-foreground">
            {storageUnavailable ? 'Progress could not be saved in this browser.'
              : completedToday ? 'Today’s practice is complete.' : 'Record a take to count today.'}
          </p>
        </aside>
      </div>
      <section aria-labelledby="practice-words-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="practice-words-heading" className="text-xl font-semibold">Practice words</h2>
            <p className="text-xs text-muted-foreground">{practicedCount} of {words.length} practiced</p>
          </div>
          <label className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-bold">Activity
            <select value={activity} disabled={busy || translating} onChange={(event) => (withCatalog ? setMode : setAudioMode)(event.target.value as Mode)}
              className="min-h-11 max-w-full rounded-lg border bg-card px-3 text-sm font-semibold disabled:opacity-50">
              {withCatalog && <option value="guided">With visual reference</option>}
              {withCatalog && <option value="independent">Try without watching</option>}
              <option value="read-aloud">Microphone only</option>
              <option value="free">Free response</option>
            </select>
          </label>
        </div>
        <details
          ref={wordIndex}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && wordIndex.current?.open) {
              event.preventDefault()
              closeWordIndex()
            }
          }}
          className="group max-w-xl overflow-hidden rounded-xl border bg-card shadow-card"
        >
          <summary
            aria-disabled={busy}
            onClick={(event) => { if (busy) event.preventDefault() }}
            className="flex min-h-16 cursor-pointer list-none items-center gap-3 bg-secondary px-4 hover:bg-accent/35 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring group-open:border-b aria-disabled:cursor-default aria-disabled:opacity-50 [&::-webkit-details-marker]:hidden"
          >
            <span aria-hidden="true" className="relative block size-7 shrink-0 rounded-md border-2 border-primary bg-card">
              <span className="absolute -top-1.5 left-1 right-1 flex justify-between">
                <span className="h-2 w-0.5 rounded-full bg-primary" />
                <span className="h-2 w-0.5 rounded-full bg-primary" />
              </span>
              <span className="absolute inset-x-0 top-1.5 border-t-2 border-primary" />
              <span className="absolute inset-x-1.5 bottom-1.5 h-1 rounded-sm bg-primary/45" />
            </span>
            <span className="font-heading text-lg font-medium">Word index</span>
            <span className="ml-auto min-w-0 truncate text-sm font-bold text-muted-foreground">{free ? 'Choose a word' : active?.word ?? 'No words yet'}</span>
            <span aria-hidden="true" className="size-2 shrink-0 -translate-y-0.5 rotate-45 border-b-2 border-r-2 border-muted-foreground group-open:translate-y-0.5 group-open:rotate-225" />
          </summary>
          {!words.length && <p className="p-3 text-sm text-muted-foreground">Translated prompts appear here.</p>}
          <ul aria-label="Practice words in alphabetical order" className="grid max-h-72 grid-cols-3 gap-1.5 overflow-y-auto p-3 sm:grid-cols-5">
            {words.map((word) => (
              <li key={word.id}>
                <button
                  type="button"
                  disabled={busy || translating}
                  aria-pressed={!free && active?.id === word.id}
                  onClick={() => {
                    if (english) {
                      setSelected(word.id)
                      if (word.id.startsWith(prefix)) setAudioMode('read-aloud')
                      else if (mode === 'free') setMode('guided')
                    } else {
                      setTranslatedSelection(word.id)
                      setAudioMode('read-aloud')
                    }
                    closeWordIndex()
                  }}
                  className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-md border bg-secondary px-1 font-semibold hover:border-primary focus-visible:outline-2 focus-visible:outline-ring aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary disabled:opacity-50"
                >
                  <span lang={language} className="min-w-0 break-words">{word.word}</span>
                  {practiced.has(word.id) && (
                    <span className="grid size-4 shrink-0 place-items-center rounded-full border border-success bg-success/20 text-[0.625rem] font-bold leading-none text-foreground">
                      <span aria-hidden="true">✓</span><span className="sr-only">Practiced</span>
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </details>
      </section>
      {!translating && (active || free) && <SpeakingActivity
        key={`${language}:${activity}:${active?.id ?? ''}`}
        expectedText={free ? undefined : active?.word}
        language={english ? undefined : language}
        capture={activity === 'guided' || activity === 'independent' ? 'video' : 'audio'}
        showReference={activity === 'guided'}
        reference={reference}
        referencePlaceholder={referencePlaceholder}
        showHeading={false}
        showAnalysis
        prepareReview
        onRecordingSaved={markPractice}
        onBusyChange={setBusy}
      />}
    </div>
  )
}
