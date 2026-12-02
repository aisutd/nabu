import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ProgressMap } from '../../data/lesson_progress'
import { bandCompletedCount, climbLayout, climbSpacing, climbViewportMarker, englishRanksV1, rankPrerequisite, tierAt } from '../../data/lesson_map'
import type { RankBand } from '../../data/lesson_map'
import { courseLessonHref } from '../../data/courses'
import type { SpokenCourse } from '../../data/courses'
import { rankedBands } from '../../data/course_ranks'
import useLearnerPreferences from '../../hooks/use_learner_preferences'
import LessonTile from './LessonTile'
import RankBanner from './RankBanner'

const kilnCount = englishRanksV1.length
// The background moves at most 60% of the way to the next tier's colour, so each tier keeps its own look.
const maxBlendPercent = 60
// From rank 6 (tier index 5) up, the page's cards turn a warmer cream (data-climb-warm in index.css).
const warmCardsFromTier = 5
const reducedMotionQuery = '(prefers-reduced-motion: reduce)'

// Passed tiles whose fill has already risen, so it plays once per lesson, not every visit.
const fillShownKey = 'nabu.passed-fill-shown.v1'

function readFillShown(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(fillShownKey) ?? '[]')
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

function saveFillShown(ids: string[]) {
  try { localStorage.setItem(fillShownKey, JSON.stringify(ids)) } catch { /* it plays again next visit */ }
}

// A short, quiet knock from the brand kit demo: a falling low tone plus a muffled tap.
// Higher ranks knock a little higher. Only ever played after the learner turns the sound on.
let audio: AudioContext | null = null
function playKnock(tier: number) {
  try {
    audio ??= new AudioContext()
    void audio.resume()
    const now = audio.currentTime
    const tone = audio.createOscillator()
    const toneVolume = audio.createGain()
    tone.type = 'sine'
    tone.frequency.setValueAtTime(140 + tier * 22, now)
    tone.frequency.exponentialRampToValueAtTime(60, now + 0.18)
    toneVolume.gain.setValueAtTime(0.25, now)
    toneVolume.gain.exponentialRampToValueAtTime(0.001, now + 0.2)
    tone.connect(toneVolume).connect(audio.destination)
    tone.start(now)
    tone.stop(now + 0.22)
    const noise = audio.createBufferSource()
    const samples = audio.createBuffer(1, Math.floor(audio.sampleRate * 0.05), audio.sampleRate)
    const data = samples.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length)
    noise.buffer = samples
    const muffle = audio.createBiquadFilter()
    muffle.type = 'lowpass'
    muffle.frequency.value = 900
    const noiseVolume = audio.createGain()
    noiseVolume.gain.value = 0.15
    noise.connect(muffle).connect(noiseVolume).connect(audio.destination)
    noise.start(now)
  } catch {
    // No audio available: the banner already shows the new rank.
  }
}

function useMediaQuery(query: string) {
  const subscribe = useCallback((onChange: () => void) => {
    const list = window.matchMedia(query)
    list.addEventListener('change', onChange)
    return () => list.removeEventListener('change', onChange)
  }, [query])
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches)
}

// Bands past the seventh (new lessons) reuse the top tier's colours.
function kilnNumber(tier: number) {
  return Math.min(tier, kilnCount - 1) + 1
}

// The climb is the page's background: the page itself scrolls it, and its colour fills the
// whole content area (never the sidebar). The Lessons header (marked data-climb-header) and
// the rank banner stay pinned above it. These set and clear that page-wide styling.
function pageArea(element: HTMLElement | null) {
  return element?.closest('main') ?? null
}

function pinnedHeader() {
  return document.querySelector<HTMLElement>('[data-climb-header]')
}

type Props = { progress: ProgressMap; recommendedId?: string; rankSound: boolean }

export default function LessonMap({ course, unfinished, progress, recommendedId, rankSound }: Props) {
  const systemReducedMotion = useMediaQuery(reducedMotionQuery)
  const reducedMotion = useLearnerPreferences().reducedMotion || systemReducedMotion
  const layout = climbLayout(bands)
  const climb = useRef<HTMLDivElement>(null)
  const banner = useRef<HTMLDivElement>(null)
  // How far down the screen the pinned header and banner reach; the climb shows below that.
  const pinnedHeight = useRef(0)
  const frame = useRef(0)
  const [tierIndex, setTierIndex] = useState(0)
  // The current lesson's card starts open, so "what's next" never needs a hover.
  const [openId, setOpenId] = useState<string | null>(recommendedId ?? null)
  const completedTotal = bands.reduce((sum, band) => sum + bandCompletedCount(band, progress), 0)
  const activeBand = layout.tiers[tierIndex].band
  // Newly passed tiles, lowest first: each one's turn in the rising fill.
  const [fillOrders] = useState(() => {
    const shown = new Set(readFillShown())
    const fresh = layout.tiles.map((tile) => tile.item.lesson.id).filter((id) => progress[id]?.passed && !shown.has(id))
    return new Map(fresh.map((id, order) => [id, order]))
  })
  useEffect(() => {
    if (fillOrders.size) saveFillShown([...new Set([...readFillShown(), ...fillOrders.keys()])])
  }, [fillOrders])

  // Use the middle of the visible climb, except near the top, where a short final rank can sit above it.
  const updateClimb = useCallback(() => {
    frame.current = 0
    const area = pageArea(climb.current)
    if (!climb.current || !area) return
    const pinned = pinnedHeight.current
    // How much of the climb has scrolled up under the pinned header: the page's version of scrollTop.
    const scrolledUnder = Math.max(0, pinned - climb.current.getBoundingClientRect().top)
    const visible = window.innerHeight - pinned
    const markerOffset = Math.min(visible / 2, scrolledUnder + climbSpacing.padTop)
    const marker = layout.height - (scrolledUnder + markerOffset)
    const { index, within } = tierAt(layout.tiers, marker)
    const blend = reducedMotion ? 0 : Math.round(within * maxBlendPercent)
    const from = kilnNumber(index)
    const to = kilnNumber(index + 1)
    // Set directly rather than through state, so scrolling doesn't re-render every tile.
    area.style.setProperty('--climb-bg', `color-mix(in srgb, var(--kiln-${from}) ${100 - blend}%, var(--kiln-${to}))`)
    area.toggleAttribute('data-climb-warm', index >= warmCardsFromTier)
    setTierIndex(index)
  }, [layout.height, layout.tiers, reducedMotion])

  // Measures the pinned header and banner, so the banner pins right under the header, the
  // rail fits below them, and keyboard focus never lands a tile underneath them.
  const measurePinned = useCallback(() => {
    const area = pageArea(climb.current)
    // Rounded down, so the banner tucks under the header's edge instead of leaving a hairline gap.
    const headerHeight = Math.floor(pinnedHeader()?.getBoundingClientRect().height ?? 0)
    pinnedHeight.current = headerHeight + (banner.current?.offsetHeight ?? 0)
    area?.style.setProperty('--climb-header-h', `${headerHeight}px`)
    document.documentElement.style.scrollPaddingTop = `${pinnedHeight.current}px`
  }, [])

  function jumpToTop() {
    window.scrollTo({ top: 0, behavior: reducedMotion ? 'instant' : 'smooth' })
  }

  // The page area takes the climb's colour while the map is shown, and gives it back after.
  useEffect(() => {
    const area = pageArea(climb.current)
    if (!area) return
    area.style.backgroundColor = 'var(--climb-bg)'
    const onScroll = () => { if (!frame.current) frame.current = window.requestAnimationFrame(updateClimb) }
    const onResize = () => { measurePinned(); onScroll() }
    const watcher = new ResizeObserver(onResize)
    const header = pinnedHeader()
    if (header) watcher.observe(header)
    if (banner.current) watcher.observe(banner.current)
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onResize)
      watcher.disconnect()
      window.cancelAnimationFrame(frame.current)
      frame.current = 0
      area.style.backgroundColor = ''
      area.removeAttribute('data-climb-warm')
      area.style.removeProperty('--climb-bg')
      area.style.removeProperty('--climb-header-h')
      document.documentElement.style.scrollPaddingTop = ''
    }
  }, [measurePinned, updateClimb])

  // Knock only when the learner climbs into a different rank, never for the first rank shown.
  const shownTier = useRef<number | null>(null)
  useEffect(() => {
    if (shownTier.current !== null && shownTier.current !== tierIndex && rankSound) playKnock(tierIndex)
    shownTier.current = tierIndex
  }, [tierIndex, rankSound])

  // Open at the current lesson (new learners: at the bottom, on lesson 1), centred in the
  // part of the screen below the pinned header. Done again one turn later, because the app
  // scrolls to the top on navigation and that can run after this.
  useLayoutEffect(() => {
    function showStartTile() {
      if (!climb.current) return
      measurePinned()
      const startTile = layout.tiles.find((tile) => tile.item.lesson.id === recommendedId) ?? layout.tiles[0]
      const tileOnPage = climb.current.getBoundingClientRect().top + window.scrollY + layout.height - startTile.y
      const visible = window.innerHeight - pinnedHeight.current
      window.scrollTo({ top: tileOnPage - pinnedHeight.current - visible / 2, behavior: 'instant' })
      updateClimb()
    }
    showStartTile()
    const timer = window.setTimeout(showStartTile, 0)
    return () => window.clearTimeout(timer)
    // Only on first show; later scrolling belongs to the learner.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const panel = scroller.current
    if (!panel) return
    const observer = new ResizeObserver(updateClimb)
    observer.observe(panel)
    return () => observer.disconnect()
  }, [updateClimb])

  // A tap or click anywhere outside the open tile and its card closes the card.
  useEffect(() => {
    function closeOutside(event: PointerEvent) {
      if (!(event.target as Element).closest?.('[data-climb-tile]')) setOpenId(null)
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [])

  // Moving the mouse away closes the card, unless keyboard focus is still inside it.
  function leaveTile(lessonId: string) {
    const tile = document.querySelector(`[data-climb-tile="${lessonId}"]`)
    if (tile?.contains(document.activeElement)) return
    setOpenId((open) => (open === lessonId ? null : open))
  }

  const tileByLesson = new Map(layout.tiles.map((tile) => [tile.item.lesson.id, tile]))

  return (
    <div className="relative">
      {/* Pinned under the Lessons header, on the climb's own colour, so tiles slide away beneath it. */}
      <div ref={banner} className="sticky top-(--climb-header-h) z-30 h-22 bg-(--climb-bg)">
        <RankBanner band={activeBand} progress={progress} unlockedThrough={unfinished?.number ?? Infinity} />
        <button type="button" onClick={jumpToTop} aria-controls="lesson-map"
          className="absolute top-5 right-5 z-40 min-h-11 rounded-lg border bg-card px-3 text-xs font-bold hover:bg-secondary focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-action">
          Top of map
        </button>
      </div>
      {/* The rail rides down the left edge of the climb, pinned below the banner. A card-coloured
          trough keeps the green fill visible on the darkest tiers. */}
      <div className="pointer-events-none absolute top-22 bottom-0 left-0 z-20 w-2">
        <div role="progressbar" aria-label="Lessons complete" aria-valuemin={0} aria-valuemax={lessonTotal} aria-valuenow={completedTotal} aria-valuetext={`${completedTotal} of ${lessonTotal} lessons complete`}
          className="sticky top-[calc(var(--climb-header-h)+6.5rem)] h-[calc(100dvh-var(--climb-header-h)-8rem)] overflow-hidden rounded-full border border-kiln-6 bg-card">
          <div className="absolute inset-x-0 bottom-0 bg-rail" style={{ height: `${(completedTotal / lessonTotal) * 100}%` }} />
        </div>
      </div>
      <div id="lesson-map" role="region" aria-label="Lesson map">
        <div ref={climb} className="relative @container" style={{ height: layout.height }}>
          <svg aria-hidden="true" className="absolute inset-0 size-full" viewBox={`0 0 100 ${layout.height}`} preserveAspectRatio="none">
            {layout.tiles.slice(1).map((tile, index) => {
              const below = layout.tiles[index]
              const walked = Boolean(progress[below.item.lesson.id]?.completed)
              const ends = { x1: below.x, y1: layout.height - below.y, x2: tile.x, y2: layout.height - tile.y }
              // Solid where the learner has walked, dotted ahead.
              const dashes = walked ? undefined : '1 12'
              return (
                <g key={tile.item.lesson.id} strokeLinecap="round">
                  {/* A pale halo under the path keeps it visible on the darkest tiers, where path and background are close. */}
                  <line {...ends} stroke="var(--card)" strokeOpacity={0.45} strokeWidth={walked ? 10 : 9} strokeDasharray={dashes} vectorEffect="non-scaling-stroke" />
                  <line {...ends} stroke={`var(--path-${kilnNumber(tile.tier)})`} strokeWidth={walked ? 6 : 5} strokeDasharray={dashes} vectorEffect="non-scaling-stroke" />
                </g>
              )
            })}
          </svg>
          {bands.map((band) => {
            const lockedBy = rankPrerequisite(band.lessonIds[0], unfinished, bands)?.name
            return (
              <section key={band.name} aria-labelledby={`rank-${band.number}`}>
                <h2 id={`rank-${band.number}`} className="sr-only">{band.name}{band.number <= kilnCount ? `, rank ${band.number} of ${kilnCount}` : ''}, {lockedBy ? `locked until you complete ${lockedBy}` : `${bandCompletedCount(band, progress)} of ${band.total} complete`}</h2>
                {band.runs.map((run) => {
                  const first = tileByLesson.get(run.lessons[0].lesson.id)
                  const markerBottom = (first?.y ?? 0) - climbSpacing.levelGap / 2
                  return (
                    <div key={`${run.unit.number}-${run.lessons[0].position}`}>
                      {/* The unit marker sits on the path just below the unit's first lesson. A continued unit only needs its name for screen readers. */}
                      <h3 className={run.continued ? 'sr-only' : 'absolute left-1/2 z-10 -translate-x-1/2 translate-y-1/2 rounded-full border bg-card px-3 py-1 text-xs font-extrabold shadow-card'} style={run.continued ? undefined : { bottom: markerBottom }}>
                        Unit {run.unit.number}<span className="sr-only"> · {run.unit.title}{run.continued ? ' (continued)' : ''}</span>
                      </h3>
                      <ol start={run.lessons[0].position} className="list-none">
                        {run.lessons.map((item) => {
                          const tile = tileByLesson.get(item.lesson.id)
                          if (!tile) return null
                          return (
                            <LessonTile key={item.lesson.id} tile={tile} href={courseLessonHref(course, item.lesson.id)} progress={progress[item.lesson.id]} current={!lockedBy && item.lesson.id === recommendedId} lockedBy={lockedBy}
                              open={openId === item.lesson.id} onOpen={setOpenId} onLeave={leaveTile} onClose={() => setOpenId(null)}
                              fillOrder={reducedMotion ? undefined : fillOrders.get(item.lesson.id)} />
                          )
                        })}
                      </ol>
                    </div>
                  )
                })}
              </section>
            )
          })}
        </div>
      </div>
    </div>
  )
}
