import SidebarItem from './SidebarItem'
import ClayCounter from '../learner/ClayCounter'
import nabuLogo from '../../assets/NABU_Logo.png'
import { sidebarItems } from './sidebar_items'
import type { PageId } from './sidebar_items'

type Props = { currentPage: PageId; open: boolean; onNavigate: () => void }

export default function Sidebar({ currentPage, open, onNavigate }: Props) {
  return (
    <aside id="app-sidebar" className={`${open ? 'block' : 'hidden'} border-b border-sidebar-border bg-sidebar p-4 md:sticky md:top-0 md:flex md:h-dvh md:flex-col md:w-60 md:shrink-0 md:border-r md:border-b-0 md:p-6`}>
      <a href="#/home" onClick={onNavigate} className="mb-8 hidden rounded-lg md:block">
        <img src={nabuLogo} alt="Nabu home" width={192} height={64} className="h-auto w-full" />
      </a>
      <nav aria-label="Main navigation" className="grid gap-2">
        {sidebarItems.map((item) => <SidebarItem key={item.id} item={item} active={currentPage === item.id} onNavigate={onNavigate} />)}
      </nav>
      {/* Desktop only: phones show the counter in the top header, which is always visible. */}
      <ClayCounter className="mt-auto hidden self-start md:flex" />
    </aside>
  )
}
