const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// Same loader as lesson-progress.test.cjs: compile the TypeScript data file and run it here.
function load(file, dependencies = {}) {
  const source = fs.readFileSync(path.join(__dirname, '../src/data', file), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const exports = {}
  vm.runInNewContext(code, { exports, require: (name) => dependencies[name] }, { filename: file })
  return exports
}
const data = load('lessons.ts')
const map = load('lesson_map.ts', { './lessons': data })
const lessonById = (id) => data.lessons.find((lesson) => lesson.id === id)
// Values made inside the vm come from another realm; copy them so deepEqual compares plain data.
const plain = (value) => JSON.parse(JSON.stringify(value))

test('every lesson is in exactly one rank, with the approved rank sizes', () => {
  const ids = map.englishRanksV1.flatMap((rank) => rank.lessonIds)
  assert.equal(new Set(ids).size, ids.length)
  assert.deepEqual(plain([...ids].sort()), plain(data.lessons.map((lesson) => lesson.id).sort()))
  assert.deepEqual(plain(map.englishRanksV1.map((rank) => rank.lessonIds.length)), [10, 9, 7, 6, 5, 4, 2])
})

test('the map keeps curriculum order and shows each unit heading once, then continued', () => {
  const bands = map.buildLessonMap()
  assert.equal(bands.length, 7)
  const order = bands.flatMap((band) => band.runs.flatMap((run) => run.lessons.map((item) => item.lesson.id)))
  assert.deepEqual(plain(order), plain(data.lessons.map((lesson) => lesson.id)))
  const runs = bands.flatMap((band) => band.runs)
  assert.equal(runs.filter((run) => !run.continued).length, data.lessonUnits.length)
  const unit2 = runs.filter((run) => run.unit.number === 2)
  assert.deepEqual(plain(unit2.map((run) => run.continued)), [false, true])
})

test('rank lookup handles known and unknown lesson IDs', () => {
  assert.equal(map.rankForLesson('meet-the-words'), 'Clay Gatherer')
  assert.equal(map.rankForLesson('order-at-a-cafe'), 'Keeper of the Tablet')
  assert.equal(map.rankForLesson('no-such-lesson'), undefined)
})

test('ranks unlock in order only after the earlier ranks are complete', () => {
  const [first, second, third] = map.englishRanksV1
  // Everything but the top lesson: finishing the top would jump ahead (tested below).
  const top = first.lessonIds.filter((id) => lessonById(id).status === 'ready').at(-1)
  const progress = Object.fromEntries(first.lessonIds.filter((id) => id !== top).map((id) => [id, { completed: true }]))
  progress[second.lessonIds[0]] = { completed: true }
  let unfinished = map.firstUnfinishedRank(progress, {})
  assert.equal(map.rankPrerequisite(first.lessonIds[0], unfinished), undefined)
  assert.equal(map.rankPrerequisite(second.lessonIds[0], unfinished)?.name, first.name)
  assert.equal(map.rankPrerequisite(third.lessonIds[0], unfinished)?.name, second.name)

  progress[top] = { completed: true }
  unfinished = map.firstUnfinishedRank(progress, {})
  assert.equal(map.rankPrerequisite(second.lessonIds[0], unfinished), undefined)
  assert.equal(map.rankPrerequisite(third.lessonIds[0], unfinished)?.name, second.name)

  // Restarting a finished lesson clears its run, but the first-completion claim remains.
  progress[top] = { completed: false }
  unfinished = map.firstUnfinishedRank(progress, { [top]: '2026-11-30' })
  assert.equal(map.rankPrerequisite(second.lessonIds[0], unfinished), undefined)
})

test('band completion counts only completed lessons in that band', () => {
  const [first] = map.buildLessonMap()
  const progress = {
    'meet-the-words': { cursor: 3, completed: true, attempts: [] },
    'find-the-meaning': { cursor: 1, completed: false, attempts: [] },
    'order-at-a-cafe': { cursor: 11, completed: true, attempts: [] },
  }
  assert.equal(map.bandCompletedCount(first, progress), 1)
})

test('tile status labels cover unstarted, partial, completed and preview lessons', () => {
  const lesson = lessonById('meet-the-words')
  const total = lesson.questions.length
  assert.deepEqual({ ...map.tileStatus(lesson) }, { kind: 'start', label: 'Start', fill: 0 })
  assert.deepEqual({ ...map.tileStatus(lesson, { cursor: 0, completed: false, attempts: [] }) }, { kind: 'start', label: 'Start', fill: 0 })
  assert.deepEqual({ ...map.tileStatus(lesson, { cursor: 2, completed: false, attempts: [] }) }, { kind: 'resume', label: `Resume · 2 of ${total}`, fill: 2 / total })
  assert.deepEqual({ ...map.tileStatus(lesson, { cursor: total, completed: true, attempts: [] }) }, { kind: 'completed', label: 'Completed · Review', fill: 1 })
  assert.equal(map.tileStatus({ ...lesson, status: 'coming-soon' }).kind, 'preview')
})

test('search matches unit, title, description and category, ignoring accents and case', () => {
  assert.deepEqual(plain(map.searchLessons('   ')), [])
  assert.deepEqual(plain(map.searchLessons('zzzz-nothing')), [])
  assert.ok(map.searchLessons('CAFE').some((item) => item.lesson.id === 'order-at-a-cafe'))
  assert.ok(map.searchLessons('introduce yourself').every((item) => item.unit.number === 2 || /introduce yourself/i.test(item.lesson.title + item.lesson.description)))
  assert.ok(map.searchLessons('picture matching').some((item) => item.lesson.id === 'meet-the-words'))
  assert.ok(map.searchLessons('Foundations').length >= 7)
})

test('the climb puts lesson 1 at the bottom and keeps curriculum order going up', () => {
  const layout = map.climbLayout(map.buildLessonMap())
  assert.equal(layout.tiles.length, data.lessons.length)
  assert.equal(layout.tiles[0].item.lesson.id, data.lessons[0].id)
  for (let i = 1; i < layout.tiles.length; i++) {
    assert.ok(layout.tiles[i].y > layout.tiles[i - 1].y, `tile ${i + 1} sits above tile ${i}`)
    assert.notEqual(layout.tiles[i].side, layout.tiles[i - 1].side, 'the path zigzags')
  }
  assert.ok(layout.height > layout.tiles.at(-1).y)
})

test('the zigzag keeps the same width all the way up', () => {
  const layout = map.climbLayout(map.buildLessonMap())
  assert.ok(layout.tiles.every((tile) => Math.abs(tile.x - 50) === map.climbSwing), 'every rank swings the same distance')
  assert.ok(layout.tiles.every((tile) => tile.x > 0 && tile.x < 100), 'every tile stays inside the track')
})

test('tiers cover the whole track without gaps, and tierAt finds them', () => {
  const layout = map.climbLayout(map.buildLessonMap())
  assert.equal(layout.tiers[0].start, 0)
  assert.equal(layout.tiers.at(-1).end, layout.height)
  layout.tiers.slice(1).forEach((tier, i) => assert.equal(tier.start, layout.tiers[i].end))
  for (const tile of layout.tiles) assert.equal(map.tierAt(layout.tiers, tile.y).index, tile.tier)
  assert.deepEqual(plain(map.tierAt(layout.tiers, -50)), { index: 0, within: 0 })
  assert.deepEqual(plain(map.tierAt(layout.tiers, layout.height + 50)), { index: 6, within: 1 })
})

test('climb position follows the next lesson, rank by rank', () => {
  const bands = map.buildLessonMap()
  const done = (ids) => Object.fromEntries(ids.map((id) => [id, { cursor: 1, completed: true, attempts: [] }]))
  const fresh = map.climbPosition({}, 'meet-the-words')
  assert.deepEqual(plain([fresh.band.name, fresh.done, fresh.total, fresh.nextRankName, fresh.allDone]), ['Clay Gatherer', 0, 10, 'Tablet-House Student', false])
  const firstRank = done(bands[0].lessonIds)
  const second = map.climbPosition(firstRank, bands[1].lessonIds[0])
  assert.deepEqual(plain([second.band.number, second.done, second.total]), [2, 0, 9])
  // On the last lesson of a rank, you're still in that rank with one to go.
  const lastOfFirst = done(bands[0].lessonIds.slice(0, -1))
  const nearlyThere = map.climbPosition(lastOfFirst, bands[0].lessonIds.at(-1))
  assert.deepEqual(plain([nearlyThere.band.number, nearlyThere.done, nearlyThere.total]), [1, 9, 10])
  const top = map.climbPosition(done(bands[6].lessonIds), bands[6].lessonIds[0])
  assert.equal(top.nextRankName, undefined, 'nothing above the top rank')
})

test('climb position handles finishing everything and an unknown next lesson', () => {
  const bands = map.buildLessonMap()
  const all = Object.fromEntries(data.lessons.map((lesson) => [lesson.id, { cursor: 1, completed: true, attempts: [] }]))
  const finished = map.climbPosition(all, undefined)
  assert.deepEqual(plain([finished.allDone, finished.band.name, finished.done, finished.total]), [true, 'Keeper of the Tablet', 2, 2])
  const firstRankDone = Object.fromEntries(bands[0].lessonIds.map((id) => [id, { cursor: 1, completed: true, attempts: [] }]))
  const unknown = map.climbPosition(firstRankDone, 'no-such-lesson')
  assert.deepEqual(plain([unknown.allDone, unknown.band.number]), [false, 2])
})

test('finishing a rank’s top lesson passes the lessons below it, which unlocks the next rank', () => {
  const [first, second] = map.buildLessonMap()
  const ready = first.lessonIds.filter((id) => lessonById(id).status === 'ready')
  const top = ready.at(-1)
  const done = (id) => ({ cursor: lessonById(id).questions.length, completed: true, attempts: [] })
  const progress = { [top]: done(top), [ready[0]]: done(ready[0]) }
  assert.deepEqual(plain(map.passedLessonIds(progress, {})), plain(ready.slice(1, -1)), 'everything below the top that isn’t already finished')
  const climbed = map.withPassedLessons(progress, {})
  assert.equal(climbed[ready[1]].passed, true)
  assert.equal(climbed[ready[0]].passed, undefined, 'a lesson really finished stays finished, not passed')
  assert.equal(map.tileStatus(lessonById(ready[1]), climbed[ready[1]]).label, 'Passed · Review')
  assert.equal(map.bandCompletedCount(first, climbed), first.lessonIds.filter((id) => lessonById(id).status === 'ready').length)
  const unfinished = map.firstUnfinishedRank(progress, {})
  assert.equal(unfinished.name, second.name)
  assert.equal(map.rankPrerequisite(second.lessonIds[0], unfinished), undefined, 'the next rank is open')
  assert.equal(progress[ready[1]], undefined, 'nothing is written into saved progress')
})

test('only the top lesson jumps ahead; a replay of it keeps the rank passed', () => {
  const [first] = map.buildLessonMap()
  const ready = first.lessonIds.filter((id) => lessonById(id).status === 'ready')
  const middle = ready[Math.floor(ready.length / 2)]
  assert.deepEqual(plain(map.passedLessonIds({ [middle]: { cursor: 1, completed: true, attempts: [] } }, {})), [])
  // "Practice again" clears the run, but the clay ledger remembers the first finish.
  const top = ready.at(-1)
  assert.equal(map.passedLessonIds({ [top]: { cursor: 0, completed: false, attempts: [] } }, { [top]: '2026-12-01' }).length, ready.length - 1)
})

test('passed lessons can be found from the clay ledger alone, for paying them', () => {
  const [first, second] = map.buildLessonMap()
  const ready = first.lessonIds.filter((id) => lessonById(id).status === 'ready')
  assert.deepEqual(plain(map.passedLessonIds({}, { [ready.at(-1)]: '2026-12-01' })), plain(ready.slice(0, -1)))
  assert.deepEqual(plain(map.passedLessonIds({}, { [second.lessonIds[0]]: '2026-12-01' })), [], 'no top lesson finished, nothing passed')
})
