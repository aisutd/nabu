import type { TabletMood } from '../../data/time_away'

// How each mood looks. Text near the tablet always says the mood too, so the drawing
// is never the only signal.
const moodLooks: Record<TabletMood, { fill: string; edge: string; marks: string }> = {
  soft: { fill: 'var(--kiln-2)', edge: 'var(--kiln-5)', marks: 'var(--kiln-5)' },
  // Dried: paler and dustier, with faded marks.
  dried: { fill: 'var(--kiln-1)', edge: 'var(--kiln-4)', marks: 'var(--kiln-4)' },
  cracked: { fill: 'var(--kiln-1)', edge: 'var(--kiln-4)', marks: 'var(--kiln-4)' },
  // Rehydrated: darker, wet clay with a shine.
  rehydrated: { fill: 'var(--kiln-3)', edge: 'var(--kiln-6)', marks: 'var(--kiln-6)' },
}

const markRows = [18, 32, 46, 60]
const markColumns = [14, 26, 38, 50]
const dustSpecks = [[12, 25], [44, 14], [52, 40], [20, 54], [40, 68], [9, 44]]

export default function ClayTablet({ mood = 'soft', className = '' }: { mood?: TabletMood; className?: string }) {
  const look = moodLooks[mood]
  return (
    <svg aria-hidden="true" viewBox="0 0 64 80" className={className}>
      <rect x="3" y="3" width="58" height="74" rx="10" fill={look.fill} stroke={look.edge} strokeWidth="3" />
      {/* Rows of wedge marks, like cuneiform pressed into wet clay. */}
      {markRows.map((y) => (
        <g key={y} fill={look.marks}>
          {markColumns.slice(0, y === 60 ? 2 : 4).map((x) => <path key={x} d={`M${x - 4} ${y - 3}h8l-4 7z`} />)}
        </g>
      ))}
      {(mood === 'dried' || mood === 'cracked') && dustSpecks.map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.3" fill="var(--kiln-4)" />)}
      {mood === 'cracked' && (
        <polyline points="30,3 26,20 34,30 24,44 32,56 28,77" fill="none" stroke="var(--kiln-6)" strokeWidth="2.5" strokeLinejoin="round" />
      )}
      {mood === 'rehydrated' && <path d="M12 10 Q 9 30 12 46" fill="none" stroke="var(--kiln-1)" strokeWidth="3" strokeLinecap="round" opacity="0.8" />}
    </svg>
  )
}
