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
  vm.runInNewContext(code, { exports, require: (name) => dependencies[name] }, { filename: file })
  return exports
}
const clay = load('clay.ts')
// Values made inside the vm come from another realm; copy them so deepEqual compares plain data.
const plain = (value) => JSON.parse(JSON.stringify(value))
const now = new Date('2026-11-29T12:00:00Z')

test('a lesson pays out once, however often it is claimed', () => {
  const first = clay.claimLesson(clay.emptyLedger(), 'meet-the-words', now)
  assert.equal(first.earned, clay.ballsPerLesson)
  assert.equal(clay.clayBalance(first.ledger), clay.ballsPerLesson)
  const again = clay.claimLesson(first.ledger, 'meet-the-words', now)
  assert.equal(again.earned, 0)
  assert.equal(again.ledger, first.ledger)
  const second = clay.claimLesson(first.ledger, 'find-the-meaning', now)
  assert.equal(clay.clayBalance(second.ledger), 2 * clay.ballsPerLesson)
})

test('backfill credits finished lessons once, skips unfinished and already-claimed ones', () => {
  const progress = {
    'meet-the-words': { cursor: 3, completed: true, attempts: [] },
    'find-the-meaning': { cursor: 1, completed: false, attempts: [] },
    'build-a-sentence': { cursor: 4, completed: true, attempts: [] },
  }
  const start = clay.claimLesson(clay.emptyLedger(), 'meet-the-words', new Date('2026-01-01T00:00:00Z')).ledger
  const filled = clay.backfillFinishedLessons(start, progress, now)
  assert.deepEqual(plain(Object.keys(filled.claimed).sort()), ['build-a-sentence', 'meet-the-words'])
  assert.equal(filled.claimed['meet-the-words'], '2026-01-01T00:00:00.000Z', 'an earlier claim keeps its date')
  assert.equal(filled.backfilled, true)
  // A lesson finished later is left for the summary to claim, with its animation.
  const later = { ...progress, 'find-the-meaning': { cursor: 2, completed: true, attempts: [] } }
  assert.equal(clay.backfillFinishedLessons(filled, later, now), filled)
})

test('the ledger survives bad saved data', () => {
  for (const raw of [null, '', 'not json', '[]', 'null', '{"claimed":[1],"spent":"lots"}']) {
    assert.deepEqual(plain(clay.parseLedger(raw)), { claimed: {}, spent: 0, backfilled: false })
  }
  const saved = clay.parseLedger('{"claimed":{"a":"2026-11-29","b":7},"spent":5,"backfilled":true}')
  assert.deepEqual(plain(saved), { claimed: { a: '2026-11-29' }, spent: 5, backfilled: true })
  assert.equal(clay.clayBalance(saved), clay.ballsPerLesson - 5)
  assert.equal(clay.clayBalance({ claimed: {}, spent: 50, backfilled: true }), 0, 'never below zero')
})

test('a shared lesson pays once and only an English finish counts toward English ranks', () => {
  const id = 'fingerspell-cup'
  const asl = clay.claimLesson(clay.emptyLedger(), id, now, 'asl')
  assert.equal(asl.earned, clay.ballsPerLesson)
  assert.equal(asl.ledger.claimed[id], undefined)
  assert.equal(clay.claimLesson(asl.ledger, id, now, 'asl').earned, 0)
  const english = clay.claimLesson(asl.ledger, id, now)
  assert.equal(english.earned, 0)
  assert.equal(english.ledger.claimed[id], now.toISOString())
  assert.equal(clay.clayBalance(english.ledger), clay.ballsPerLesson)
  assert.equal(clay.claimLesson(english.ledger, id, now, 'asl').earned, 0)
})

test('jumping ahead pays each passed lesson once, skipping lessons that already paid', () => {
  const start = { claimed: { top: '2026-11-28', 'already-done': '2026-11-28' }, spent: 0, backfilled: true }
  const first = clay.claimPassedLessons(start, ['one', 'two', 'already-done'], now)
  assert.equal(first.earned, 2 * clay.ballsPerLesson)
  assert.equal(first.count, 2)
  assert.equal(clay.clayBalance(first.ledger), 4 * clay.ballsPerLesson)
  const again = clay.claimPassedLessons(first.ledger, ['one', 'two', 'already-done'], now)
  assert.equal(again.earned, 0, 'a replay or second visit pays nothing more')
  assert.equal(again.count, 0)
})
