import { useSyncExternalStore } from 'react'
import { emptyShop, parseShop, shopChangedEvent, shopKey } from '../data/shop'
import type { ShopState } from '../data/shop'

// React needs the same object back while nothing changed, so the parsed state is kept
// until the saved text changes.
let cachedRaw: string | null | undefined
let cachedShop: ShopState = emptyShop()

function snapshot(): ShopState {
  let raw: string | null = null
  try { raw = localStorage.getItem(shopKey) } catch { /* blocked storage: nothing owned */ }
  if (raw !== cachedRaw) {
    cachedRaw = raw
    cachedShop = parseShop(raw)
  }
  return cachedShop
}

function subscribe(onChange: () => void) {
  function fromOtherTab(event: StorageEvent) { if (event.key === shopKey) onChange() }
  window.addEventListener(shopChangedEvent, onChange)
  window.addEventListener('storage', fromOtherTab)
  return () => {
    window.removeEventListener(shopChangedEvent, onChange)
    window.removeEventListener('storage', fromOtherTab)
  }
}

// What the learner owns: water buckets waiting to be used, skins, and the skin Nabu wears.
export default function useShop(): ShopState {
  return useSyncExternalStore(subscribe, snapshot)
}
