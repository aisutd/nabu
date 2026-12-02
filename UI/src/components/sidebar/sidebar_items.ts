import type { CourseId } from '../../data/courses'

// `courses` lists which course's menu shows the page. Skill practice sits under Lessons
// (`under: 'lesson'`): signing for ASL, handwriting and pronunciation for the spoken languages. Profile
// isn't in the menu; it has its own footer at the bottom of the sidebar.
export const sidebarItems = [
  { id: 'home', label: 'Learn', href: '#/home', courses: ['english', 'spanish', 'french', 'asl'] },
  { id: 'lesson', label: 'Lessons', href: '#/lesson', courses: ['english', 'spanish', 'french', 'asl'] },
  { id: 'shop', label: 'Shop', href: '#/shop', courses: ['english', 'spanish', 'french', 'asl'] },
  { id: 'asl', label: 'Signing Recognition', href: '#/asl', courses: ['asl'], under: 'lesson' },
  { id: 'handwriting', label: 'Handwriting', href: '#/handwriting', courses: ['english', 'spanish', 'french'], under: 'lesson' },
  { id: 'pronunciation', label: 'Pronunciation', href: '#/pronunciation', courses: ['english', 'spanish', 'french'], under: 'lesson' },
  { id: 'profile', label: 'Profile', href: '#/profile', courses: [] },
] as const satisfies readonly { id: string; label: string; href: string; courses: readonly CourseId[]; under?: string }[]

// Settings and the CEFR levels page aren't in the menu.
export type PageId = typeof sidebarItems[number]['id'] | 'settings' | 'levels'
export type SidebarEntry = typeof sidebarItems[number]

function inCourse(item: SidebarEntry, course: CourseId): boolean {
  return (item.courses as readonly CourseId[]).includes(course)
}

function isNested(item: SidebarEntry): boolean {
  return 'under' in item
}

export function topMenuItems(course: CourseId): SidebarEntry[] {
  return sidebarItems.filter((item) => item.id !== 'profile' && !isNested(item) && inCourse(item, course))
}

// The page you're on stays listed even if it belongs to the other course, so an old link
// never leaves you with nothing highlighted.
export function lessonSubItems(course: CourseId, currentPage: PageId): SidebarEntry[] {
  return sidebarItems.filter((item) => isNested(item) && (inCourse(item, course) || item.id === currentPage))
}
