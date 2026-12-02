const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// Same loader as the other tests: compile the TypeScript data file and run it here.
function load(file, dependencies = {}) {
  const source = fs.readFileSync(path.join(__dirname, '../src/data', file), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const exports = {}
  vm.runInNewContext(code, { exports, require: (name) => dependencies[name], JSON, Math, Number, Object }, { filename: file })
  return exports
}
const clay = load('clay.ts')
const shop = load('shop.ts', { './clay': clay })
// Values made inside the vm come from another realm; copy them so deepEqual compares plain data.
const plain = (value) => JSON.parse(JSON.stringify(value))
const now = new Date('2026-12-01T12:00:00Z')

// A ledger holding `lessons` lessons' worth of clay.
function ledgerWith(lessons) {
  let ledger = clay.emptyLedger()
  for (let index = 0; index < lessons; index += 1) ledger = clay.claimLesson(ledger, `lesson-${index}`, now).ledger
  return ledger
}

test('buying a bucket spends its price and adds one bucket', () => {
  const ledger = ledgerWith(5)
  const bought = shop.buyBucket(ledger, shop.emptyShop())
  assert.equal(bought.ok, true)
  assert.equal(clay.clayBalance(bought.ledger), 50 - shop.bucketPrice)
  assert.equal(bought.shop.buckets, 1)
  assert.equal(clay.clayBalance(ledger), 50, 'the old ledger is left as it was')
})

test('you can hold at most two buckets, and need enough clay', () => {
  const full = { ...shop.emptyShop(), buckets: shop.maxBuckets }
  assert.deepEqual(plain(shop.buyBucket(ledgerWith(10), full)), { ok: false, reason: 'bucket-limit' })
  assert.deepEqual(plain(shop.buyBucket(ledgerWith(2), shop.emptyShop())), { ok: false, reason: 'not-enough-clay' })
})

test('the hat is bought once, goes straight on, and can be taken off', () => {
  const bought = shop.buySkin(ledgerWith(10), shop.emptyShop(), 'top-hat', now)
  assert.equal(bought.ok, true)
  assert.equal(clay.clayBalance(bought.ledger), 100 - shop.skinPrices['top-hat'])
  assert.equal(bought.shop.wearing, 'top-hat')
  assert.deepEqual(plain(shop.buySkin(ledgerWith(20), bought.shop, 'top-hat', now)), { ok: false, reason: 'already-owned' })
  assert.equal(shop.wearSkin(bought.shop, null).wearing, null)
  assert.equal(shop.wearSkin(shop.emptyShop(), 'top-hat').wearing, null, 'a skin you do not own cannot be worn')
  assert.deepEqual(plain(shop.buySkin(ledgerWith(9), shop.emptyShop(), 'top-hat', now)), { ok: false, reason: 'not-enough-clay' })
})

test('used buckets come off what is left, never below zero', () => {
  const two = { ...shop.emptyShop(), buckets: 2 }
  assert.equal(shop.takeBuckets(two, 1).buckets, 1)
  assert.equal(shop.takeBuckets(two, 5).buckets, 0)
  assert.equal(shop.takeBuckets(two, 0), two)
})

test('saved shop data survives bad values', () => {
  for (const raw of [null, '', 'oops', '[]', '{"buckets":-1,"owned":"x","wearing":"crown"}']) {
    assert.deepEqual(plain(shop.parseShop(raw)), { buckets: 0, owned: {}, wearing: null })
  }
  assert.equal(shop.parseShop('{"buckets":9}').buckets, shop.maxBuckets)
  assert.equal(shop.parseShop('{"wearing":"top-hat"}').wearing, null, 'wearing needs owning')
  assert.equal(shop.parseShop('{"owned":{"top-hat":"2026-12-01"},"wearing":"top-hat"}').wearing, 'top-hat')
})
