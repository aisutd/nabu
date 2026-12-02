import { handshapeSrc } from '../../data/lessons'
import type { HandshapeLetter } from '../../data/lessons'

// A black line drawing of an ASL handshape, on its own card-coloured tile.
// label: what a screen reader hears. Leave it empty when the written description sits right
// beside the picture, and never name the letter when the question asks for it.
export default function HandshapePicture({ letter, label = '', size = 'size-28' }: { letter: HandshapeLetter; label?: string; size?: string }) {
  return (
    <span className={`flex shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-card p-2 ${size}`}>
      <img src={handshapeSrc(letter)} alt={label} className="max-h-full max-w-full object-contain" />
    </span>
  )
}
