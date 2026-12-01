import type { SidebarEntry } from './sidebar_items'

type Props = {
  item: SidebarEntry
  active: boolean
  onNavigate: () => void
  // Skill pages listed under Lessons: indented and a little smaller.
  nested?: boolean
}

export default function SidebarItem({ item, active, onNavigate, nested = false }: Props) {
  return (
    <a href={item.href} aria-current={active ? 'page' : undefined} onClick={onNavigate}
      className={`flex items-center rounded-lg font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 ${nested ? 'min-h-11 px-3 py-2 text-sm' : 'min-h-12 px-4 py-3'} ${active
        ? 'bg-sidebar-primary text-sidebar-primary-foreground'
        : 'text-sidebar-foreground hover:bg-sidebar-accent'}`}>
      {item.label}
    </a>
  )
}
