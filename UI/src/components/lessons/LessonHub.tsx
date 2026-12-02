import { useEffect, useRef, useState } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import { unitWords } from '../../data/lessons'
import type { Lesson } from '../../data/lessons'
import { runLength } from '../../data/lesson_progress'
import type { ProgressMap } from '../../data/lesson_progress'
import { learningDashboard } from '../../data/learner_dashboard'
import { firstUnfinishedRank, lessonTileId, searchLessons, withPassedLessons } from '../../data/lesson_map'
import type { RankBand } from '../../data/lesson_map'
import { aslWords, courseLessonHref, courseLessons, courseNames, parseLessonRoute } from '../../data/courses'
import type { CourseId } from '../../data/courses'
import { courseClaims, nextRankedLesson, rankedBands } from '../../data/course_ranks'
import { dayKey } from '../../data/pronunciation_progress'
import { readLedger } from '../../data/clay'
import useLearnerPreferences from '../../hooks/use_learner_preferences'
import useTimeAway from '../../hooks/use_time_away'
import CourseSwitch from '../learner/CourseSwitch'
import LessonMap from './LessonMap'
import LessonSearchResults from './LessonSearchResults'
import AslServicePractice from './AslActivityList'
import NabuPortrait from '../learner/NabuPortrait'

// Remembers which lesson was opened so coming back lands on its tile, once.
const returnKey = 'nabu.lesson-map.return'
const lessonLinkPrefix = '#/lesson/'
const rankSoundKey = 'nabu.lesson-map.rank-sound'

// Sound is off unless the learner turned it on; blocked storage just means off.
function readRankSound() {
  try { return localStorage.getItem(rankSoundKey) === 'on' } catch { return false }
}

function saveRankSound(on: boolean) {
  try { localStorage.setItem(rankSoundKey, on ? 'on' : 'off') } catch { /* stays on for this visit only */ }
}

// Storage can be blocked (private mode, site settings); then the map simply starts at the top.
function rememberReturnLesson(lessonId: string) {
  try { sessionStorage.setItem(returnKey, lessonId) } catch { /* start at the top next time */ }
}

function takeReturnLesson(): string | null {
  try {
    const lessonId = sessionStorage.getItem(returnKey)
    sessionStorage.removeItem(returnKey)
    return lessonId
  } catch {
    return null
  }
}

function focusLessonTile(lessonId: string, smooth: boolean) {
  const tile = document.getElementById(lessonTileId(lessonId))
  if (!tile) return
  tile.scrollIntoView({ block: 'center', behavior: smooth ? 'smooth' : 'auto' })
  tile.focus({ preventScroll: true })
}

// One listener for every lesson link on the page (tiles, results, Continue), so no
// component needs to know about the return marker.
function rememberClickedLesson(event: MouseEvent<HTMLDivElement>) {
  const link = (event.target as Element).closest(`a[href^="${lessonLinkPrefix}"]`)
  const href = link?.getAttribute('href')
  if (href) rememberReturnLesson(parseLessonRoute(href.slice(lessonLinkPrefix.length)).lessonId)
}

function systemPrefersReducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

// total: the questions in the run so far, counting any coming back after a miss.
type NextLessonProps = { course: CourseId; lesson: Lesson; cursor: number; total: number; refreshing: boolean; extraAction?: ReactNode }

// Kiln colour is only the top band and border; every word sits on the card surface,
// because the kiln tones are too weak behind text.
function NextLessonCard({ course, lesson, cursor, total, refreshing, extraAction }: NextLessonProps) {
  const label = refreshing ? 'Refresh to mend the tablet' : cursor ? 'Continue' : 'Next lesson'
  const detail = refreshing ? 'Finish it again to mend your tablet.'
    : cursor ? `${cursor} of ${total} questions done` : lesson.duration
  const action = refreshing ? 'Refresh' : cursor ? 'Resume' : 'Start'
  return (
    <section aria-label="Your next lesson" className="overflow-hidden rounded-xl border-2 border-kiln-3 bg-card shadow-card">
      <div aria-hidden="true" className="h-2 bg-kiln-2" />
      <div className="p-4">
        <p className="text-xs font-extrabold tracking-wider text-clay-text uppercase">{label}</p>
        <h2 className="mt-1 font-heading text-xl leading-tight font-semibold">{lesson.title}</h2>
        <p className="mt-1 text-sm font-semibold text-muted-foreground">{detail}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <a href={courseLessonHref(course, lesson.id)} className="inline-flex min-h-11 items-center rounded-lg bg-action px-4 py-2 font-extrabold text-action-foreground focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-action">
            {action}<span className="sr-only">: {lesson.title}</span>
          </a>
          {extraAction}
        </div>
      </div>
    </section>
  )
}

function AllCompleteCard({ course }: { course: CourseId }) {
  return (
    <section aria-label="All lessons complete" className="rounded-xl border bg-card p-5 shadow-card">
      <p className="text-xs font-extrabold tracking-wider text-muted-foreground uppercase">Every lesson complete</p>
      <h2 className="mt-2 text-2xl font-semibold">You’ve finished {courseNames[course]} for now</h2>
      <p className="mt-2 text-sm text-muted-foreground">Revisit any lesson to keep your words fresh.</p>
      <a href={courseLessonHref(course, courseLessons(course)[0].id)} className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-action px-4 py-2 font-extrabold text-action-foreground focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-action">Review a lesson</a>
    </section>
  )
}

function EnglishLessonHub({ progress }: { progress: ProgressMap }) {
  const { next, refreshLessons } = useTimeAway(progress)
  const { completedThisWeek } = learningDashboard(progress)
  return <RankedLessonHub course="english" progress={progress} next={next} completedThisWeek={completedThisWeek}
    refreshing={next !== undefined && refreshLessons.some((lesson) => lesson.id === next.id)} />
}

// The phrases said aloud in the unit holding the next lesson (the first unit when all are done).
function currentUnitPhrases(bands: RankBand[], next?: Lesson): string[] {
  const items = bands.flatMap((band) => band.runs.flatMap((run) => run.lessons))
  const unit = (items.find((item) => item.lesson.id === next?.id) ?? items[0])?.unit.number
  const phrases = items.filter((item) => item.unit.number === unit)
    .flatMap(({ lesson }) => lesson.questions.flatMap((question) => question.kind === 'speaking' ? [question.word] : []))
  return [...new Set(phrases)]
}

export default function LessonHub({ course, progress }: { course: CourseId; progress: ProgressMap }) {
  if (course === 'english') return <EnglishLessonHub progress={progress} />
  const today = new Date()
  const weekStart = new Date(today)
  weekStart.setDate(weekStart.getDate() - (weekStart.getDay() + 6) % 7)
  const start = dayKey(weekStart)
  const end = dayKey(today)
  const completedThisWeek = Object.values(progress).filter((run) => {
    const timestamp = run.attempts.at(-1)?.createdAt
    if (!run.completed || !timestamp) return false
    const day = dayKey(new Date(timestamp))
    return day >= start && day <= end
  }).length
  return <RankedLessonHub course={course} progress={progress}
    next={nextRankedLesson(course, progress, readLedger().claimed)} completedThisWeek={completedThisWeek} refreshing={false} />
}

function RankedLessonHub({ course, progress, next, completedThisWeek, refreshing }: {
  course: CourseId; progress: ProgressMap; next?: Lesson; completedThisWeek: number; refreshing: boolean
}) {
  const [search, setSearch] = useState('')
  const [rankSound, setRankSound] = useState(readRankSound)
  const searchBox = useRef<HTMLInputElement>(null)
  const { reducedMotion } = useLearnerPreferences()
  const bands = rankedBands[course]
  const claimed = courseClaims(course, readLedger().claimed)
  const unfinished = firstUnfinishedRank(progress, claimed, bands)
  const climbed = withPassedLessons(progress, claimed, bands)
  const vocabulary = course === 'english' ? unitWords : course === 'asl' ? aslWords : currentUnitPhrases(bands, next)
  // A finished lesson being refreshed starts over, so it shouldn't say "Resume".
  const nextCursor = next && !refreshing ? progress[next.id]?.cursor ?? 0 : 0
  const query = search.trim()
  const results = searchLessons(query, bands)

  // App scrolls to the top in its own hashchange listener, which can run after this
  // effect; waiting one turn lets the restored spot win. (A timer, not an animation
  // frame, because frames pause in background tabs.) The marker is read inside the
  // timer so a cancelled run (React's dev double-mount) doesn't use it up.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const lessonId = takeReturnLesson()
      if (lessonId) focusLessonTile(lessonId, false)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [])

  function jumpToCurrentLesson() {
    if (next) focusLessonTile(next.id, !(reducedMotion || systemPrefersReducedMotion()))
  }

  function toggleRankSound() {
    saveRankSound(!rankSound)
    setRankSound(!rankSound)
  }

  function clearSearch() {
    setSearch('')
    searchBox.current?.focus()
  }

  const searchMessage = !query ? '' : results.length
    ? `${results.length} ${results.length === 1 ? 'lesson matches' : 'lessons match'} “${query}”`
    : `No lessons match “${query}”. Try a unit or skill, like “café” or “pronunciation”.`
  const jumpButton = next && !query && (
    <button type="button" onClick={jumpToCurrentLesson}
      className="min-h-11 rounded-lg border bg-card px-4 py-2 text-sm font-bold hover:bg-secondary focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-action">
      Jump to current lesson
    </button>
  )

  return (
    <div className="space-y-6 pb-6" onClickCapture={rememberClickedLesson}>
      {/* While the climb shows, this header stays pinned at the top and the climb scrolls
          beneath it as the page's background. Its band wears the climb's colour so tiles
          disappear under it; every word sits on the card, because kiln colours are too weak
          behind text. The map measures it (data-climb-header) to know where the climb starts. */}
      <div data-climb-header className={query ? '' : 'sticky top-0 z-40 -mt-8 bg-(--climb-bg) pt-3 pb-1 md:-mt-10 md:pt-4'}>
        <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-xl border bg-card p-4 shadow-card">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Lessons</h1>
            <p className="mt-1 hidden text-sm text-muted-foreground sm:block">Meet the words, put them together, and make them your own.</p>
          </div>
          <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto">
            <CourseSwitch shown={course} opensList />
            <div className="flex min-w-0 flex-1 basis-48 gap-2 sm:flex-none sm:basis-auto">
              <input ref={searchBox} aria-label="Search lessons" type="search" placeholder="Search lessons" value={search} onChange={(event) => setSearch(event.target.value)}
                className="min-h-11 min-w-0 flex-1 rounded-lg border bg-card px-4 py-2 text-sm sm:w-48" />
              {query && <button type="button" onClick={clearSearch} className="min-h-11 rounded-lg border bg-card px-4 py-2 text-sm font-bold hover:bg-secondary focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-action">Clear</button>}
            </div>
          </div>
        </header>
      </div>

      {/* Always present, so screen readers announce each new count. */}
      <p role="status" className={query ? 'text-sm font-semibold text-muted-foreground' : 'sr-only'}>{searchMessage}</p>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,2.5fr)_minmax(14rem,1fr)]">
        <div>{query ? <LessonSearchResults results={results} progress={climbed} course={course} unfinished={unfinished} /> : <LessonMap progress={climbed} course={course} unfinished={unfinished} recommendedId={next?.id} rankSound={rankSound} />}</div>
        {/* Wide screens: pinned beside the climb, just under the header. Phones: after the climb. */}
        <aside className="grid gap-4 lg:sticky lg:top-[calc(var(--climb-header-h,0px)+0.75rem)]">
          {!query && <div className="lg:hidden">{next ? <NextLessonCard course={course} lesson={next} cursor={nextCursor} total={runLength(progress[next.id], next)} refreshing={refreshing} extraAction={jumpButton} /> : <AllCompleteCard course={course} />}</div>}
          <div className="hidden gap-4 lg:grid">
            {next ? <NextLessonCard course={course} lesson={next} cursor={nextCursor} total={runLength(progress[next.id], next)} refreshing={refreshing} /> : <AllCompleteCard course={course} />}
            {jumpButton}
            <NabuPortrait className="relative mx-auto size-32" />
          </div>
          <section className="rounded-xl border bg-card p-5 shadow-card">
            <h2 className="text-xl font-semibold">Lesson goal</h2>
            <p className="mt-1 text-sm text-muted-foreground">Complete 3 lessons this week.</p>
            <progress value={Math.min(completedThisWeek, 3)} max={3} aria-label="Weekly lesson goal" className="lesson-progress mt-4 block h-2 w-full" />
            <p className="mt-2 text-right text-xs font-bold text-muted-foreground">{completedThisWeek >= 3 ? `Goal reached · ${completedThisWeek} completed` : `${completedThisWeek} of 3`}</p>
          </section>
          <section className="rounded-xl border bg-card p-5 shadow-card">
            <h2 className="text-xl font-semibold">Rank sound</h2>
            <p className="mt-1 text-sm text-muted-foreground">A quiet knock when you climb into a new rank. The banner at the top of the climb always shows it too.</p>
            <button type="button" aria-pressed={rankSound} onClick={toggleRankSound}
              className="mt-3 min-h-11 rounded-lg border bg-card px-4 py-2 text-sm font-bold hover:bg-secondary focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-action">
              Rank sound: {rankSound ? 'On' : 'Off'}
            </button>
          </section>
        </aside>
      </div>
      {/* On a card, because the page behind it takes the climb's kiln colours. */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-4 shadow-card" aria-label="Unit vocabulary">
        <span className="mr-1 text-sm font-bold text-muted-foreground">Your words</span>
        {vocabulary.map((word) => <span key={word} className="rounded-full border bg-card px-3 py-1 text-sm">{word}</span>)}
      </div>
      {course === 'asl' && !query && <AslServicePractice />}
    </div>
  )
}
