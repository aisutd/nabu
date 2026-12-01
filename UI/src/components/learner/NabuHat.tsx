import { useId } from 'react'

const iconUrl = `${import.meta.env.BASE_URL}Nabu_Icon.png`

// Reuse the icon's artwork and crop along the brim where it meets the fingers.
export default function NabuHat() {
  const clipId = useId()
  return (
    <g className="nabu-hat">
      <defs>
        <clipPath id={clipId}>
          <path d="M250 0H620V250H574C540 259 480 266 432 266S325 261 304 253L250 240Z" />
        </clipPath>
      </defs>
      <image href={iconUrl} width="800" height="800" transform="translate(0 -25) scale(1.25)" clipPath={`url(#${clipId})`} />
    </g>
  )
}
