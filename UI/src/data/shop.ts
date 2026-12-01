import { announceClayChange, clayBalance, saveLedger } from './clay'
import type { ClayLedger } from './clay'

// The shop spends clay only. What you own lives here; what it cost is added
// to the clay ledger's `spent`, so the balance stays a single subtraction.
export const shopKey = 'nabu.shop.v1'
// Fired in this tab when what you own changes (other tabs get the browser's storage event).
export const shopChangedEvent = 'nabu.shop.v1'

// A water bucket keeps Nabu's tablet from cracking for one week away. Two at most, so a
// long break still costs something.
export const bucketPrice = 30
export const maxBuckets = 2

export type SkinId = 'top-hat'
// The red top hat is the team's own art (the hat from Nabu's icon).
export const skinPrices: Record<SkinId, number> = { 'top-hat': 100 }

// buckets: how many are waiting to be used. owned: skins bought, and when. wearing: the skin
// Nabu has on, or null for none.
export type ShopState = { buckets: number; owned: Partial<Record<SkinId, string>>; wearing: SkinId | null }

export type Purchase =
  | { ok: true; ledger: ClayLedger; shop: ShopState }
  | { ok: false; reason: 'not-enough-clay' | 'bucket-limit' | 'already-owned' }

export function emptyShop(): ShopState {
  return { buckets: 0, owned: {}, wearing: null }
}

function isSkinId(value: unknown): value is SkinId {
  return value === 'top-hat'
}

export function parseShop(raw: string | null): ShopState {
  try {
    const value = JSON.parse(raw ?? '{}') as Partial<ShopState> | null
    if (!value || typeof value !== 'object' || Array.isArray(value)) return emptyShop()
    const buckets = Number.isInteger(value.buckets) ? Math.min(Math.max(value.buckets as number, 0), maxBuckets) : 0
    const owned: ShopState['owned'] = {}
    if (value.owned && typeof value.owned === 'object' && !Array.isArray(value.owned)) {
      for (const [skin, date] of Object.entries(value.owned)) {
        if (isSkinId(skin) && typeof date === 'string') owned[skin] = date
      }
    }
    // Only a skin you own can be worn.
    const wearing = isSkinId(value.wearing) && owned[value.wearing] ? value.wearing : null
    return { buckets, owned, wearing }
  } catch {
    return emptyShop()
  }
}

function spend(ledger: ClayLedger, price: number): ClayLedger | null {
  return clayBalance(ledger) >= price ? { ...ledger, spent: ledger.spent + price } : null
}

export function buyBucket(ledger: ClayLedger, shop: ShopState): Purchase {
  if (shop.buckets >= maxBuckets) return { ok: false, reason: 'bucket-limit' }
  const paid = spend(ledger, bucketPrice)
  if (!paid) return { ok: false, reason: 'not-enough-clay' }
  return { ok: true, ledger: paid, shop: { ...shop, buckets: shop.buckets + 1 } }
}

// A new skin goes straight on: that's what the learner just paid to see.
export function buySkin(ledger: ClayLedger, shop: ShopState, skin: SkinId, now: Date): Purchase {
  if (shop.owned[skin]) return { ok: false, reason: 'already-owned' }
  const paid = spend(ledger, skinPrices[skin])
  if (!paid) return { ok: false, reason: 'not-enough-clay' }
  return { ok: true, ledger: paid, shop: { ...shop, owned: { ...shop.owned, [skin]: now.toISOString() }, wearing: skin } }
}

export function wearSkin(shop: ShopState, skin: SkinId | null): ShopState {
  if (skin !== null && !shop.owned[skin]) return shop
  return { ...shop, wearing: skin }
}

// Time away uses buckets on its own; this takes them off what's left.
export function takeBuckets(shop: ShopState, count: number): ShopState {
  return count > 0 ? { ...shop, buckets: Math.max(0, shop.buckets - count) } : shop
}

// ---- Storage (blocked storage means a purchase simply doesn't happen, never a crash) ----

export function readShop(): ShopState {
  try { return parseShop(localStorage.getItem(shopKey)) } catch { return emptyShop() }
}

export function saveShop(shop: ShopState): boolean {
  try {
    localStorage.setItem(shopKey, JSON.stringify(shop))
    return true
  } catch {
    return false
  }
}

export function announceShopChange() {
  window.dispatchEvent(new Event(shopChangedEvent))
}

// Clay and what you own are saved under two keys. If the second save fails, the first is
// undone, so clay is never taken without the item arriving.
export function savePurchase(before: ClayLedger, purchase: Extract<Purchase, { ok: true }>): boolean {
  if (!saveLedger(purchase.ledger)) return false
  if (!saveShop(purchase.shop)) {
    saveLedger(before)
    return false
  }
  announceClayChange()
  announceShopChange()
  return true
}
