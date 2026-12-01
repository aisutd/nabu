import { useSyncExternalStore } from 'react'
import { aslServiceAnswers } from '../api/asl_exercises'
import { unknownAslAvailability } from '../data/courses'
import type { AslAvailability } from '../data/courses'

// Kept for this visit only (sessionStorage): availability can change whenever the
// backend restarts, so yesterday's answer shouldn't decide today's labels.
const storageKey = 'nabu.asl-availability'
const listeners = new Set<() => void>()

function readSaved(): AslAvailability {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null') as Partial<AslAvailability> | null
    return { ...unknownAslAvailability, ...(saved ?? {}) }
  } catch {
    return unknownAslAvailability
  }
}

let current = readSaved()

export function reportAslAvailability(change: Partial<AslAvailability>) {
  const next = { ...current, ...change }
  if (next.service === current.service && next.fingerspellingWorks === current.fingerspellingWorks && next.sentence === current.sentence) return
  current = next
  try { sessionStorage.setItem(storageKey, JSON.stringify(current)) } catch { /* kept in memory for this page */ }
  listeners.forEach((listener) => listener())
}

// Only tells whether the server answers; it can turn "down" back to "up" after a restart.
export async function checkAslService() {
  reportAslAvailability({ service: (await aslServiceAnswers()) ? 'up' : 'down' })
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export default function useAslAvailability(): AslAvailability {
  return useSyncExternalStore(subscribe, () => current)
}
