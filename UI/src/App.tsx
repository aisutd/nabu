import { useEffect, useState } from 'react'
import AppLayout from './components/layout/AppLayout'
import { sidebarItems } from './components/sidebar/sidebar_items'
import type { PageId } from './components/sidebar/sidebar_items'
import HomePage from './pages/home/HomePage'
import LessonPage from './pages/lesson/LessonPage'
import PronunciationPage from './pages/pronunciation/PronunciationPage'
import ASLPage from './pages/asl/ASLPage'
import HandwritingPage from './pages/handwriting/HandwritingPage'
import ProfilePage from './pages/profile/ProfilePage'
import SettingsPage from './pages/settings/SettingsPage'
import ShopPage from './pages/shop/ShopPage'
import LevelsPage from './pages/levels/LevelsPage'

function currentPage(): PageId {
  const path = window.location.hash.slice(1)
  if (path.startsWith('/lesson/')) return 'lesson'
  if (path === '/settings') return 'settings'
  if (path === '/levels' || path.startsWith('/levels/')) return 'levels'
  return sidebarItems.find((item) => item.href.slice(1) === path)?.id ?? 'home'
}

const pages = {
  home: HomePage,
  lesson: LessonPage,
  pronunciation: PronunciationPage,
  asl: ASLPage,
  handwriting: HandwritingPage,
  profile: ProfilePage,
  settings: SettingsPage,
  shop: ShopPage,
  levels: LevelsPage,
}

export default function App() {
  const [page, setPage] = useState<PageId>(currentPage)
  useEffect(() => {
    const navigate = () => { setPage(currentPage()); window.scrollTo(0, 0) }
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [])
  useEffect(() => {
    const label = page === 'settings' ? 'Settings' : page === 'levels' ? 'CEFR levels' : sidebarItems.find((item) => item.id === page)?.label ?? 'Learn'
    document.title = `Nabu · ${label}`
  }, [page])
  const Page = pages[page]
  // The levels page belongs to Lessons, so the menu keeps Lessons selected there.
  return <AppLayout currentPage={page === 'levels' ? 'lesson' : page}><Page /></AppLayout>
}
