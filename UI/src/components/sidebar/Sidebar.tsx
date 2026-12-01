import { useEffect, useState } from 'react'
import SidebarItem from './SidebarItem'
import ClayCounter from '../learner/ClayCounter'
import nabuLogo from '../../assets/NABU_Logo.png'
import { lessonSubItems, topMenuItems } from './sidebar_items'
import type { PageId } from './sidebar_items'
import useCourse from '../../hooks/use_course'
import useLearnerPreferences from '../../hooks/use_learner_preferences'

type Props = { currentPage: PageId; open: boolean; onNavigate: () => void }

function initialsOf(name: string): string {
  return name.split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase()).join('') || 'N'
}

// How long the skills take to fold shut, read from the design tokens.
function accordionMs(): number {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--motion-accordion')) || 0
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

// The usual account footer: who you are, and the way into your profile and settings.
function ProfileFooter({ active, onNavigate }: { active: boolean; onNavigate: () => void }) {
  const { name } = useLearnerPreferences()
  return (
    <a href="#/profile" aria-current={active ? 'page' : undefined} onClick={onNavigate}
      className={`flex min-h-14 items-center gap-3 rounded-lg p-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 ${active
        ? 'bg-sidebar-primary text-sidebar-primary-foreground'
        : 'text-sidebar-foreground hover:bg-sidebar-accent'}`}>
      <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-info font-heading font-semibold text-primary-foreground">{initialsOf(name)}</span>
      <span className="min-w-0">
        <span className="block truncate font-bold">{name || 'Nabu learner'}</span>
        <span className="block text-sm">Profile and settings</span>
      </span>
    </a>
  )
}

// The skills under Lessons. On a course switch they fold shut, change, then open again; with
// reduced motion they simply change.
function LessonSkills({ currentPage, onNavigate }: Pick<Props, 'currentPage' | 'onNavigate'>) {
  const course = useCourse()
  const { reducedMotion } = useLearnerPreferences()
  const [shownCourse, setShownCourse] = useState(course)
  const folding = course !== shownCourse
  const still = reducedMotion || prefersReducedMotion()

  useEffect(() => {
    if (!folding) return
    const timer = window.setTimeout(() => setShownCourse(course), still ? 0 : accordionMs())
    return () => window.clearTimeout(timer)
  }, [course, folding, still])

  return (
    <div inert={folding} className={`grid ${still ? '' : 'transition-[grid-template-rows] duration-(--motion-accordion) ease-in-out'} ${folding ? 'grid-rows-[0fr]' : 'grid-rows-[1fr]'}`}>
      <ul aria-label="Skills" className="ml-4 grid min-h-0 gap-1 overflow-hidden border-l-2 border-sidebar-border pl-2">
        {lessonSubItems(shownCourse, currentPage).map((item) => (
          <li key={item.id}><SidebarItem item={item} active={currentPage === item.id} onNavigate={onNavigate} nested /></li>
        ))}
        {(shownCourse === 'spanish' || shownCourse === 'french') && (
          <li className="px-3 pb-2 text-xs font-semibold text-muted-foreground">More coming soon</li>
        )}
      </ul>
    </div>
  )
}

export default function Sidebar({ currentPage, open, onNavigate }: Props) {
  const course = useCourse()
  return (
    <aside id="app-sidebar" className={`${open ? 'flex' : 'hidden'} flex-col border-b border-sidebar-border bg-sidebar p-4 md:sticky md:top-0 md:flex md:h-dvh md:w-60 md:shrink-0 md:border-r md:border-b-0 md:p-6`}>
      <a href="#/home" onClick={onNavigate} className="mb-8 hidden rounded-lg md:block">
        <img src={nabuLogo} alt="Nabu home" width={192} height={64} className="h-auto w-full" />
      </a>
      <nav aria-label="Main navigation" className="grid gap-2">
        {topMenuItems(course).map((item) => (
          <div key={item.id} className="grid gap-1">
            <SidebarItem item={item} active={currentPage === item.id} onNavigate={onNavigate} />
            {item.id === 'lesson' && <LessonSkills currentPage={currentPage} onNavigate={onNavigate} />}
          </div>
        ))}
      </nav>
      <div className="mt-4 grid gap-3 border-t border-sidebar-border pt-4 md:mt-auto">
        {/* Desktop only: phones show the counter in the top header, which is always visible. */}
        <ClayCounter className="hidden self-start md:flex" />
        <ProfileFooter active={currentPage === 'profile' || currentPage === 'settings'} onNavigate={onNavigate} />
      </div>
    </aside>
  )
}
