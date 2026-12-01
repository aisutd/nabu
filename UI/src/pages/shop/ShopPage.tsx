import { useState } from 'react'
import { ClayBall } from '../../components/learner/ClayCounter'
import NabuPortrait from '../../components/learner/NabuPortrait'
import { clayBalance, readLedger } from '../../data/clay'
import type { ClayLedger } from '../../data/clay'
import { announceShopChange, bucketPrice, buyBucket, buySkin, maxBuckets, readShop, savePurchase, saveShop, skinPrices, wearSkin } from '../../data/shop'
import type { Purchase, ShopState } from '../../data/shop'
import useClay from '../../hooks/use_clay'
import useShop from '../../hooks/use_shop'

const card = 'flex flex-col rounded-xl border bg-card p-5 shadow-card sm:p-6'
const primary = 'min-h-11 rounded-lg bg-primary px-4 py-2 font-bold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground'
const secondary = 'min-h-11 rounded-lg border px-4 py-2 font-bold hover:bg-secondary'

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? '' : 's'}`
}

// A wooden bucket of water, drawn from the water and clay tokens.
function WaterBucket() {
  return (
    <svg aria-hidden="true" viewBox="0 0 64 64" className="size-20 shrink-0">
      <path d="M16 18 C16 4 48 4 48 18" fill="none" stroke="var(--clay-edge)" strokeWidth="3" strokeLinecap="round" />
      <path d="M12 20 H52 L47 56 H17 Z" fill="var(--clay-ball)" stroke="var(--clay-edge)" strokeWidth="3" strokeLinejoin="round" />
      <ellipse cx="32" cy="22" rx="18" ry="4" fill="var(--water)" stroke="var(--water-surface)" strokeWidth="2" />
      <path d="M14 34 H50 M16 46 H48" stroke="var(--clay-edge)" strokeWidth="2" />
    </svg>
  )
}

function Price({ amount }: { amount: number }) {
  return <span className="inline-flex items-center gap-1 font-heading text-lg font-semibold"><ClayBall className="size-5" />{amount}<span className="sr-only"> clay</span></span>
}

// Why a buy button can't be pressed, said in words next to it (never by colour alone).
function shortBy(balance: number, price: number) {
  return balance >= price ? '' : `You need ${price - balance} more clay. Finish a new lesson to earn 10.`
}

export default function ShopPage() {
  const balance = useClay()
  const shop = useShop()
  const [notice, setNotice] = useState('')

  // Reads fresh saved state, so a second tab or a quick double tap can't spend clay twice.
  function buy(makePurchase: (ledger: ClayLedger, saved: ShopState) => Purchase, bought: string) {
    const ledger = readLedger()
    const purchase = makePurchase(ledger, readShop())
    if (!purchase.ok) {
      setNotice(purchase.reason === 'not-enough-clay' ? 'Not enough clay yet.' : 'You already have that.')
      return
    }
    setNotice(savePurchase(ledger, purchase)
      ? `${bought} You have ${clayBalance(purchase.ledger)} clay left.`
      : 'This browser couldn’t save the purchase, so no clay was spent.')
  }

  function toggleHat() {
    const next = wearSkin(readShop(), shop.wearing === 'top-hat' ? null : 'top-hat')
    if (!saveShop(next)) {
      setNotice('This browser couldn’t save that change.')
      return
    }
    announceShopChange()
    setNotice(next.wearing ? 'Nabu is wearing his red top hat.' : 'Nabu took his hat off.')
  }

  const bucketsFull = shop.buckets >= maxBuckets
  const ownsHat = Boolean(shop.owned['top-hat'])
  const hatPrice = skinPrices['top-hat']

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">Shop</h1>
          <p className="mt-2 text-muted-foreground">Spend the clay you earn by finishing lessons for the first time.</p>
        </div>
        <p className="flex items-center gap-2 rounded-full border bg-card px-4 py-2 shadow-card">
          <ClayBall className="size-7" />
          <span className="font-heading text-2xl font-semibold">{balance}</span>
          <span className="font-bold">clay</span>
        </p>
      </header>

      <p role="status" className="min-h-6 font-bold">{notice}</p>

      <section aria-labelledby="tablet-care" className="space-y-4">
        <h2 id="tablet-care" className="text-2xl font-semibold">Keep the tablet soft</h2>
        <article className={card}>
          <div className="flex flex-wrap items-start gap-4">
            <WaterBucket />
            <div className="min-w-0 flex-1 basis-60">
              <h3 className="text-xl font-semibold">Water bucket</h3>
              <p className="mt-1 text-muted-foreground">Away for a week? A bucket keeps Nabu’s tablet from cracking, so no lesson needs refreshing. It’s used on its own when you need it.</p>
              <p className="mt-3 font-bold">You have {shop.buckets} of {maxBuckets}.</p>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3 border-t pt-4">
            <Price amount={bucketPrice} />
            <button type="button" className={`${primary} ml-auto`} disabled={bucketsFull || balance < bucketPrice}
              onClick={() => buy(buyBucket, 'Bought a water bucket.')}>
              Buy a bucket
            </button>
            <p className="basis-full text-sm text-muted-foreground">
              {bucketsFull ? `You’re holding the most you can (${plural(maxBuckets, 'bucket')}).` : shortBy(balance, bucketPrice)}
            </p>
          </div>
        </article>
      </section>

      <section aria-labelledby="skins" className="space-y-4">
        <h2 id="skins" className="text-2xl font-semibold">Skins for Nabu</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <article className={card}>
            <NabuPortrait withHat className="relative mx-auto size-32" />
            <h3 className="mt-4 text-xl font-semibold">Red top hat</h3>
            <p className="mt-1 mb-4 text-muted-foreground">Nabu’s classic hat. He wears it on Home, the Lessons climb and your profile.</p>
            <div className="mt-auto flex flex-wrap items-center gap-3 border-t pt-4">
              {ownsHat ? (
                <>
                  <span className="font-bold">Owned · {shop.wearing === 'top-hat' ? 'Nabu is wearing it' : 'Not wearing it'}</span>
                  {/* A toggle keeps one label; aria-pressed and the text beside it say which way it's set. */}
                  <button type="button" className={`${secondary} ml-auto aria-pressed:bg-secondary`} aria-pressed={shop.wearing === 'top-hat'} onClick={toggleHat}>
                    Wear the hat
                  </button>
                </>
              ) : (
                <>
                  <Price amount={hatPrice} />
                  <button type="button" className={`${primary} ml-auto`} disabled={balance < hatPrice}
                    onClick={() => buy((ledger, saved) => buySkin(ledger, saved, 'top-hat', new Date()), 'Bought the red top hat. Nabu has it on.')}>
                    Buy the hat
                  </button>
                  <p className="basis-full text-sm text-muted-foreground">{shortBy(balance, hatPrice)}</p>
                </>
              )}
            </div>
          </article>
          <article className={`${card} items-center justify-center border-dashed text-center`}>
            <h3 className="text-xl font-semibold">More skins</h3>
            <p className="mt-1 text-muted-foreground">Coming soon.</p>
          </article>
        </div>
      </section>
    </div>
  )
}
