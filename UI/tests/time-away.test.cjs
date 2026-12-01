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
  vm.runInNewContext(code, { exports, require: (name) => dependencies[name], Date, JSON, Math, Number, Array, Set }, { filename: file })
  return exports
}
const away = load('time_away.ts')
// Values made inside the vm come from another realm; copy them so deepEqual compares plain data.
const plain = (value) => JSON.parse(JSON.stringify(value))

// Builds the day that is `days` after 2026-11-01, so tests can time-travel.
function dayAfterStart(days) {
  const date = new Date('2026-11-01T12:00:00')
  date.setDate(date.getDate() + days)
  return away.localDay(date)
}
const start = dayAfterStart(0)
const finishedInOrder = ['l1', 'l2', 'l3', 'l4']
const finished = (createdAt = '2026-11-01T10:00:00.000Z') => ({ completed: true, attempts: [{ createdAt }] })
const progress = Object.fromEntries(finishedInOrder.map((id) => [id, finished()]))

test('the tablet dries at 3 days and cracks at 7', () => {
  const moodAfter = (days) => away.tabletMood([start], dayAfterStart(days), 0)
  assert.deepEqual([0, 2, 3, 6, 7, 14, 30].map(moodAfter), ['soft', 'soft', 'dried', 'dried', 'cracked', 'cracked', 'cracked'])
  assert.equal(away.tabletMood([], dayAfterStart(10), 0), 'soft', 'a brand-new learner has nothing to dry out')
  assert.equal(away.tabletMood([start], start, 2), 'cracked', 'lessons left to refresh keep it cracked')
})

test('coming back after 3+ days and practising rehydrates the tablet for that day', () => {
  const back = dayAfterStart(5)
  assert.equal(away.tabletMood([start, back], back, 0), 'rehydrated')
  assert.equal(away.tabletMood([start, dayAfterStart(1), dayAfterStart(2)], dayAfterStart(2), 0), 'soft', 'daily practice stays soft')
  assert.equal(away.tabletMood([start, back], dayAfterStart(6), 0), 'soft', 'the next day it is just soft again')
})

test('each 7 days away adds one lesson to refresh, most recent first, once per absence', () => {
  const input = (days) => ({ lastActive: start, today: dayAfterStart(days), finishedInOrder, progress, maxLevels: 10, now: new Date('2026-11-20T09:00:00Z') })
  const state = (days) => away.applyAbsence(away.emptyTimeAway(), input(days))
  assert.equal(state(6).refresh.length, 0)
  assert.deepEqual(plain(state(7).refresh.map((entry) => entry.lessonId)), ['l4'])
  assert.deepEqual(plain(state(14).refresh.map((entry) => entry.lessonId)), ['l4', 'l3'])
  // Opening the app again during the same absence adds nothing more.
  const once = state(14)
  assert.equal(away.applyAbsence(once, input(14)), once)
  // Staying away longer adds only the difference.
  assert.deepEqual(plain(away.applyAbsence(once, input(21)).refresh.map((entry) => entry.lessonId)), ['l4', 'l3', 'l2'])
})

test('a long break is capped at one rank of levels, and runs out of lessons gracefully', () => {
  const longBreak = away.applyAbsence(away.emptyTimeAway(), { lastActive: start, today: dayAfterStart(70), finishedInOrder, progress, maxLevels: 2, now: new Date() })
  assert.equal(longBreak.refresh.length, 2)
  const fewLessons = away.applyAbsence(away.emptyTimeAway(), { lastActive: start, today: dayAfterStart(70), finishedInOrder: ['l1'], progress, maxLevels: 10, now: new Date() })
  assert.equal(fewLessons.refresh.length, 1)
})

test('a refresh lesson is mended by finishing it again after it was added', () => {
  const entry = { lessonId: 'l4', addedAt: '2026-11-20T09:00:00.000Z' }
  assert.equal(away.isMended(entry, finished('2026-11-01T10:00:00.000Z')), false, 'the old run does not count')
  assert.equal(away.isMended(entry, { completed: false, attempts: [{ createdAt: '2026-11-21T10:00:00.000Z' }] }), false, 'half-done does not count')
  assert.equal(away.isMended(entry, finished('2026-11-21T10:00:00.000Z')), true)
  const state = { ...away.emptyTimeAway(), refresh: [entry, { lessonId: 'l3', addedAt: entry.addedAt }] }
  const pending = away.pendingRefresh(state, { ...progress, l4: finished('2026-11-21T10:00:00.000Z') })
  assert.deepEqual(plain(pending.map((item) => item.lessonId)), ['l3'])
})

test('the "oh no" screen shows once per absence, and again only when it gets worse', () => {
  const fresh = away.emptyTimeAway()
  assert.equal(away.awayScreenToShow(fresh, start, dayAfterStart(2)), null)
  assert.equal(away.awayScreenToShow(fresh, start, dayAfterStart(3)), 'dried')
  const seenDried = away.markScreenSeen(fresh, start, 'dried')
  assert.equal(away.awayScreenToShow(seenDried, start, dayAfterStart(5)), null)
  assert.equal(away.awayScreenToShow(seenDried, start, dayAfterStart(8)), 'cracked')
  const seenCracked = away.markScreenSeen(seenDried, start, 'cracked')
  assert.equal(away.awayScreenToShow(seenCracked, start, dayAfterStart(20)), null)
  // A new absence (practised since) can show it again.
  assert.equal(away.awayScreenToShow(seenCracked, dayAfterStart(21), dayAfterStart(25)), 'dried')
  assert.equal(away.awayScreenToShow(fresh, null, dayAfterStart(25)), null, 'never for a brand-new learner')
})

test('saved data survives bad values', () => {
  for (const raw of [null, '', 'oops', '[]', '{"refresh":"x","levelsApplied":-3,"seenMood":"angry"}']) {
    assert.deepEqual(plain(away.parseTimeAway(raw)), { refresh: [], absenceFrom: null, levelsApplied: 0, seenMood: null, bucketsUsed: 0 })
  }
  assert.equal(away.lastActiveDay(['2026-11-03', '2026-11-12', '2026-11-07']), '2026-11-12')
  assert.equal(away.daysBetween('2026-11-01', '2026-11-08'), 7)
})

test('practising ASL CUP counts as activity, but an English CUP refresh stays outstanding', () => {
  // English CUP was added to the refresh list after a long break; the learner then
  // finished CUP today in the ASL course, whose progress is kept separately.
  const refresh = { lessonId: 'fingerspell-cup', addedAt: '2026-11-20T09:00:00.000Z' }
  const state = { ...away.emptyTimeAway(), refresh: [refresh] }
  const englishProgress = { 'fingerspell-cup': finished('2026-11-01T10:00:00.000Z') }
  const aslProgress = { 'fingerspell-cup': finished('2026-11-21T10:00:00.000Z') }
  // Refresh is judged on English progress only, so it stays outstanding.
  assert.equal(away.pendingRefresh(state, englishProgress).length, 1)
  assert.equal(away.pendingRefresh(state, aslProgress).length, 0, '(the same run would mend it if it were English)')
  // The ASL practice day still counts as activity: no days away, but cracked until refreshed.
  const today = '2026-11-21'
  const activeDays = ['2026-11-01', today]
  assert.equal(away.daysBetween(away.lastActiveDay(activeDays), today), 0)
  assert.equal(away.tabletMood(activeDays, today, away.pendingRefresh(state, englishProgress).length), 'cracked')
})

test('a water bucket covers a week away instead of a refresh lesson, and is used only once', () => {
  const input = (days, bucketsHeld) => ({ lastActive: start, today: dayAfterStart(days), finishedInOrder, progress, maxLevels: 10, bucketsHeld, now: new Date('2026-11-20T09:00:00Z') })
  const fresh = away.emptyTimeAway()
  // Under a week away, nothing is owed, so the bucket stays in the shop.
  assert.equal(away.applyAbsence(fresh, input(6, 1)).bucketsUsed, 0)
  const week = away.applyAbsence(fresh, input(7, 1))
  assert.equal(week.refresh.length, 0)
  assert.equal(away.bucketsUsedSince(fresh, week), 1)
  // Opening the app again during the same absence uses nothing more.
  assert.equal(away.bucketsUsedSince(week, away.applyAbsence(week, input(7, 0))), 0)
  // A second week with no bucket left costs the most recent lesson.
  const twoWeeks = away.applyAbsence(week, input(14, 0))
  assert.deepEqual(plain(twoWeeks.refresh.map((entry) => entry.lessonId)), ['l4'])
  assert.equal(twoWeeks.bucketsUsed, 1)
  // Two buckets cover two weeks; a third week still costs a lesson.
  const threeWeeks = away.applyAbsence(fresh, input(21, 2))
  assert.equal(threeWeeks.bucketsUsed, 2)
  assert.equal(threeWeeks.refresh.length, 1)
})

test('a bucket is not wasted when there is nothing to refresh', () => {
  const nothingFinished = away.applyAbsence(away.emptyTimeAway(), { lastActive: start, today: dayAfterStart(14), finishedInOrder: [], progress: {}, maxLevels: 10, bucketsHeld: 2, now: new Date() })
  assert.equal(nothingFinished.bucketsUsed, 0)
})

test('covered weeks keep the tablet dried instead of cracked, and the screen matches', () => {
  assert.equal(away.tabletMood([start], dayAfterStart(7), 0, 1), 'dried')
  assert.equal(away.tabletMood([start], dayAfterStart(13), 0, 1), 'dried')
  assert.equal(away.tabletMood([start], dayAfterStart(14), 0, 1), 'cracked')
  const covered = { ...away.emptyTimeAway(), absenceFrom: start, levelsApplied: 1, bucketsUsed: 1 }
  assert.equal(away.weeksCovered(covered, start), 1)
  assert.equal(away.weeksCovered(covered, dayAfterStart(20)), 0, 'a new absence starts uncovered')
  assert.equal(away.awayScreenToShow(covered, start, dayAfterStart(8)), 'dried')
  assert.equal(away.awayScreenToShow(covered, start, dayAfterStart(14)), 'cracked')
})
