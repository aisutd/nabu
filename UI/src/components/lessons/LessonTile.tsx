import type { CSSProperties, KeyboardEvent } from 'react'
import type { LessonProgress } from '../../data/lesson_progress'
import { lessonHref } from '../../data/learner_dashboard'
import { lessonTileId, tileStatus } from '../../data/lesson_map'
import type { ClimbTile, TileStatus } from '../../data/lesson_map'
import handUrl from '../../assets/Nabu - Hand.png'
import blushUrl from '../../assets/Nabu - blush.png'
import eyesUrl from '../../assets/Nabu - Eyes.png'
import mouthUrl from '../../assets/Nabu - mouth.png'

const actionWords: Record<TileStatus['kind'], string> = { start: 'Start', resume: 'Resume', completed: 'Review', preview: 'Preview' }
const progressNotes: Record<TileStatus['kind'], string> = { start: 'Not started yet', resume: '', completed: 'Completed', preview: 'Coming soon' }

// "Resume · 2 of 5" already says the action on the button, so the card shows only "2 of 5 done".
function progressNote(status: TileStatus) {
  if (status.kind !== 'resume') return progressNotes[status.kind]
  return `${status.label.split(' · ')[1]} done`
}

type Props = {
  tile: ClimbTile
  progress?: LessonProgress
  current: boolean
  open: boolean
  onOpen: (lessonId: string) => void
  onLeave: (lessonId: string) => void
  onClose: () => void
}

export default function LessonTile({ tile, progress, current, open, onOpen, onLeave, onClose }: Props) {
  const { lesson, unit, position } = tile.item
  const status = tileStatus(lesson, progress)
  const tileId = lessonTileId(lesson.id)
  const cardId = `${tileId}-card`
  const tileSize = current ? 'var(--size-tile-current)' : 'var(--size-tile)'
  // The card opens on the side with more room: tile on the right, card on the left.
  const cardOnLeft = tile.side === 'right'
  const roomPercent = cardOnLeft ? tile.x : 100 - tile.x
  const cardStyle: CSSProperties = {
    width: `min(var(--size-lesson-card), calc(${roomPercent}cqw - ${tileSize} / 2 - 1rem))`,
    ...(cardOnLeft ? { right: '100%' } : { left: '100%' }),
  }

  // A tapped card near the panel's edge would be cut off; nudge the climb just enough to show it.
  // Hover doesn't do this, or the map would jump under the mouse.
  function openFromTap() {
    onOpen(lesson.id)
    window.setTimeout(() => document.getElementById(cardId)?.scrollIntoView({ block: 'nearest' }), 0)
  }

  function closeOnEscape(event: KeyboardEvent<HTMLLIElement>) {
    if (event.key !== 'Escape' || !open) return
    onClose()
    document.getElementById(tileId)?.focus()
  }

  return (
    <li data-climb-tile={lesson.id} onMouseEnter={() => onOpen(lesson.id)} onMouseLeave={() => onLeave(lesson.id)} onFocus={() => onOpen(lesson.id)} onKeyDown={closeOnEscape}
      className={`absolute -translate-x-1/2 translate-y-1/2 ${open ? 'z-20' : 'z-10'}`} style={{ left: `${tile.x}%`, bottom: tile.y }}>
      {current && (
        <span aria-hidden="true" className="absolute bottom-full left-1/2 size-20 -translate-x-1/2 translate-y-6">
          {[handUrl, blushUrl, eyesUrl, mouthUrl].map((layer) => <img key={layer} src={layer} alt="" className="absolute inset-0 size-full" />)}
        </span>
      )}
      <button id={tileId} type="button" aria-expanded={open} aria-controls={cardId} onClick={openFromTap}
        style={{ width: tileSize, height: tileSize }}
        // The cream ring inside the red outline keeps focus visible on every kiln band.
        className={`relative grid place-items-center overflow-hidden rounded-xl border-2 bg-card shadow-card focus-visible:outline-4 focus-visible:outline-offset-4 focus-visible:outline-action focus-visible:ring-4 focus-visible:ring-card ${current ? 'border-action ring-4 ring-action/30' : status.kind === 'start' ? 'border-dashed border-kiln-6' : 'border-kiln-6'}`}>
        {status.fill > 0 && <span aria-hidden="true" className="absolute inset-x-0 bottom-0 border-t-2 border-water-surface bg-water" style={{ height: `${status.fill * 100}%` }} />}
        <span aria-hidden="true" className="relative font-heading text-xl font-semibold">{status.kind === 'completed' ? '✓' : position}</span>
        <span className="sr-only">Lesson {position}: {lesson.title}, {status.label}{current ? ', recommended next' : ''}</span>
      </button>
      {/* The padding bridges the gap to the tile, so moving the mouse onto the card doesn't close it. */}
      <div id={cardId} hidden={!open} className={`absolute top-1/2 -translate-y-1/2 ${cardOnLeft ? 'pr-3' : 'pl-3'}`} style={cardStyle}>
        <div className="rounded-xl border bg-card p-3 text-left shadow-card">
          {/* Kept short so an open card doesn't hide the next tile up the path. */}
          <p className="text-xs font-bold text-muted-foreground">{current && <span className="text-action">Next up · </span>}Unit {unit.number} · {unit.title}</p>
          <p className="mt-0.5 font-heading text-lg leading-tight font-semibold">{lesson.title}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">{lesson.category} · {lesson.duration}</p>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-extrabold">{progressNote(status)}</span>
            <a href={lessonHref(lesson.id)} className="inline-flex min-h-11 items-center rounded-lg bg-action px-4 py-2 font-extrabold text-action-foreground focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-action">
              {actionWords[status.kind]}<span className="sr-only"> lesson {position}: {lesson.title}</span>
            </a>
          </div>
        </div>
      </div>
    </li>
  )
}
