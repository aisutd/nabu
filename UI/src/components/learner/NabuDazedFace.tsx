export default function NabuDazedFace({ className }: { className: string }) {
  return (
    <g className={className} fill="none" stroke="var(--foreground)" strokeLinecap="round" strokeLinejoin="round">
      {/* Closed eyes: lids drawn where the open eyes sit, with small lashes. */}
      <path d="M362 420 Q420 458 482 420" strokeWidth="9" />
      <path d="M376 432 l-12 14 M420 441 l0 17 M464 432 l12 14" strokeWidth="6" />
      <path d="M590 422 Q648 460 708 422" strokeWidth="9" />
      <path d="M604 434 l-12 14 M648 443 l0 17 M692 434 l12 14" strokeWidth="6" />
      {/* Neutral mouth. */}
      <path d="M470 652 Q532 646 594 652" strokeWidth="10" />
    </g>
  )
}
