import { useEffect, useSyncExternalStore } from 'react'
import { fetchAslCatalog } from '../api/asl_exercises'
import { parseCatalog } from '../data/asl_catalog'
import type { CatalogUnit } from '../data/asl_catalog'
import { reportAslAvailability } from './use_asl_availability'

// The catalog is fetched once per page load and shared by every screen that needs it.
// When there's no catalog, screens fall back to the built-in lessons and say why:
//   offline: the ASL service didn't answer at all.
//   no-catalog: it answered, but without a usable exercise list (an older server, or an empty one).
export type CatalogStatus = 'loading' | 'ready' | 'offline' | 'no-catalog'
export type CatalogLoad = { status: CatalogStatus; units: CatalogUnit[] }

let current: CatalogLoad = { status: 'loading', units: [] }
let pending: Promise<void> | null = null
const listeners = new Set<() => void>()

function publish(next: CatalogLoad) {
  current = next
  listeners.forEach((listener) => listener())
}

// Safe to call often: a load already on its way is reused.
export function loadAslCatalog(): Promise<void> {
  if (pending) return pending
  if (current.status !== 'loading') publish({ status: 'loading', units: [] })
  pending = fetchAslCatalog().then((reply) => {
    if (reply.kind === 'network') {
      reportAslAvailability({ service: 'down' })
      publish({ status: 'offline', units: [] })
      return
    }
    // Any reply proves the server is up (not that the camera works).
    reportAslAvailability({ service: 'up' })
    const units = parseCatalog(reply.body)
    publish(units && units.length > 0 ? { status: 'ready', units } : { status: 'no-catalog', units: [] })
  }).finally(() => { pending = null })
  return pending
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export default function useAslCatalog(): CatalogLoad {
  const state = useSyncExternalStore(subscribe, () => current)
  // A catalog that failed earlier gets another try whenever a screen that needs it opens.
  useEffect(() => {
    if (current.status !== 'ready') void loadAslCatalog()
  }, [])
  return state
}
