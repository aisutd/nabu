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
  vm.runInNewContext(code, { exports, require: (name) => dependencies[name] ?? {}, Promise }, { filename: file })
  return exports
}
const data = load('lessons.ts')
const courses = load('courses.ts', { './lessons': data })
const catalog = load('asl_catalog.ts', { './courses': courses })
const signing = load('sentence_signing.ts')
const plain = (value) => JSON.parse(JSON.stringify(value))
// The camera lessons the catalog code can place as warm-ups (the app now passes none, but the
// placing rules are still tested with the original set).
const aslLessons = [...data.fingerspellingLessons, courses.happyBirthdayLesson, courses.watchRequestsLesson]

const question = (id, exerciseId, prompt, kind = 'fingerspelling', supports = true) => ({ id, exercise_id: exerciseId, prompt, kind, model_supports_targets: supports })
// Shaped like the real catalog: Greetings, Names, Requests, Celebrations, Mixed review.
const reply = {
  units: [
    { title: 'Greetings', questions: [question('q-hi', 'fs-hi', 'Fingerspell HI')] },
    { title: 'Names', questions: [question('q-name', 'fs-name', 'Fingerspell NAME')] },
    { title: 'Requests', questions: [
      question('q-sign-cup', 'sign-cup', 'Sign CUP', 'word-signing', false),
      question('q-spell-cup', 'fs-cup', 'Fingerspell CUP'),
      // The same verifier used twice is expected; each question keeps its own ID.
      question('q-spell-cup-again', 'fs-cup', 'Fingerspell CUP once more'),
    ] },
    { title: 'Celebrations', questions: [question('q-hb', 'celebrations-birthday-greeting', 'Sign HAPPY BIRTHDAY', 'word-signing', true)] },
    { title: 'Mixed review', questions: [question('q-day', 'fs-day', 'Fingerspell DAY')] },
  ],
}
const units = () => catalog.buildAslCourse(catalog.parseCatalog(reply), aslLessons)
const keysOf = (unit) => unit.items.map((item) => item.key)
const unknown = () => plain(courses.unknownAslAvailability)
const checks = (change = {}) => ({ lessonRuns: {}, practice: {}, known: unknown(), ...change })
const finished = (id) => ({ cursor: aslLessons.find((lesson) => lesson.id === id).questions.length, completed: true, attempts: [] })
const verified = { firstDoneAt: '2026-11-30T12:00:00.000Z', lastDoneAt: '2026-11-30T12:00:00.000Z' }

test('the catalog is read defensively: bad or repeated question IDs are skipped, shared exercise IDs are kept', () => {
  const parsed = catalog.parseCatalog({ units: [
    { title: ' Requests ', questions: [
      question('a', 'fs-cup', 'Fingerspell CUP'),
      question('a', 'fs-pen', 'A repeated ID'),
      question('b', 'fs-cup', 'Same verifier, new question'),
      { id: 'c', exercise_id: 'x', prompt: 'Unknown kind', kind: 'mime', model_supports_targets: true },
      { id: 'd', exercise_id: 'x', prompt: 'Missing flag', kind: 'word-signing' },
      { id: '', exercise_id: 'x', prompt: 'No ID', kind: 'fingerspelling', model_supports_targets: true },
    ] },
    { title: 'Empty', questions: [] },
    { title: 'Broken', questions: 'nope' },
  ] })
  assert.deepEqual(plain(parsed), [{ title: 'Requests', questions: [
    { id: 'a', exerciseId: 'fs-cup', prompt: 'Fingerspell CUP', kind: 'fingerspelling', modelSupportsTargets: true },
    { id: 'b', exerciseId: 'fs-cup', prompt: 'Same verifier, new question', kind: 'fingerspelling', modelSupportsTargets: true },
    { id: 'd', exerciseId: 'x', prompt: 'Missing flag', kind: 'word-signing', modelSupportsTargets: false },
  ] }])
  assert.equal(catalog.parseCatalog(null), null)
  assert.equal(catalog.parseCatalog({ units: 'nope' }), null)
  assert.equal(catalog.parseCatalog([]), null)
})

test('the original lessons join matching units as warm-ups; none are lost; steps go letters, words, watch, signs', () => {
  const course = units()
  assert.deepEqual(plain(course.map((unit) => unit.title)), ['Greetings', 'Names', 'Requests', 'Celebrations', 'Mixed review'], 'no extra unit for the real catalog')
  assert.equal(course.every((unit) => unit.fromCatalog), true)
  assert.deepEqual(plain(keysOf(course[0])), ['lesson:sign-it', 'practice:q-hi'])
  assert.deepEqual(plain(keysOf(course[1])), ['lesson:fingerspell-maya', 'practice:q-name'])
  assert.deepEqual(plain(keysOf(course[2])), ['lesson:fingerspell-cup', 'practice:q-spell-cup', 'practice:q-spell-cup-again', 'lesson:asl-watch-requests', 'practice:q-sign-cup'], 'watching comes before signing')
  assert.deepEqual(plain(keysOf(course[3])), ['lesson:asl-happy-birthday', 'practice:q-hb'])
  assert.deepEqual(plain(keysOf(course[4])), ['lesson:fingerspell-day', 'lesson:fingerspell-map', 'lesson:fingerspell-tea', 'practice:q-day'], 'lessons with no unit of their own go to the review')
  const lessonKeys = course.flatMap((unit) => unit.items).filter((item) => item.type === 'lesson').map((item) => item.lesson.id).sort()
  assert.deepEqual(plain(lessonKeys), plain(aslLessons.map((lesson) => lesson.id).sort()), 'every original ASL lesson appears exactly once')
  assert.equal(course[2].items[0].lesson, aslLessons.find((lesson) => lesson.id === 'fingerspell-cup'), 'the same lesson content, not a copy')
  assert.deepEqual(plain(catalog.unitSteps(course[2]).map((step) => step.name)), ['Warm up letter by letter', 'Fingerspell whole words', 'Watch and recognize the signs', 'Sign the words'])
  assert.equal(catalog.isRequestsUnit(course[2]), true)
  assert.equal(catalog.isRequestsUnit(course[0]), false)
})

test('a catalog without a review unit still shows every lesson, in "More practice" at the end', () => {
  const course = catalog.buildAslCourse(catalog.parseCatalog({ units: [reply.units[2]] }), aslLessons)
  assert.deepEqual(plain(course.map((unit) => unit.title)), ['Requests', catalog.moreLessonsTitle])
  assert.equal(course[1].fromCatalog, false)
  const lessonKeys = course.flatMap((unit) => unit.items).filter((item) => item.type === 'lesson').map((item) => item.lesson.id).sort()
  assert.deepEqual(plain(lessonKeys), plain(aslLessons.map((lesson) => lesson.id).sort()))
})

test('the legacy Happy birthday lesson keeps its address and question ID but uses the Celebrations check', () => {
  const lesson = aslLessons.find((item) => item.id === 'asl-happy-birthday')
  assert.equal(lesson.questions.length, 1)
  assert.equal(lesson.questions[0].id, 'happy-birthday', 'saved attempts stay matched to it')
  assert.equal(lesson.questions[0].exerciseId, 'celebrations-birthday-greeting')
  assert.equal(courses.courseLessonHref('asl', lesson.id), '#/lesson/asl/asl-happy-birthday')
})

test('offline (or an empty catalog), the course is the original activities, still browsable', () => {
  for (const missing of [null, []]) {
    const course = catalog.buildAslCourse(missing, aslLessons)
    assert.deepEqual(plain(course.map((unit) => unit.title)), [catalog.offlineUnitTitles.letters, catalog.offlineUnitTitles.signing])
    assert.deepEqual(plain(course.flatMap(keysOf)), plain(aslLessons.map((lesson) => `lesson:${lesson.id}`)))
    assert.equal(course.every((unit) => !unit.fromCatalog), true)
  }
})

test('progress follows question IDs, so a reordered catalog keeps every item’s state', () => {
  const practice = { 'q-spell-cup': verified, 'q-removed-later': verified }
  const before = catalog.courseCounts(units(), checks({ practice }))
  const reordered = { units: [...reply.units].reverse().map((unit) => ({ ...unit, questions: [...unit.questions].reverse() })) }
  const after = catalog.courseCounts(catalog.buildAslCourse(catalog.parseCatalog(reordered), aslLessons), checks({ practice }))
  assert.deepEqual(plain(after), plain(before))
  assert.equal(before.done, 1, 'a record for a question no longer listed is not counted')
  const saved = catalog.parsePracticeProgress(JSON.stringify(practice))
  assert.deepEqual(plain(Object.keys(saved).sort()), ['q-removed-later', 'q-spell-cup'], 'but it is kept for when the question returns')
})

test('practice records: first finish stays, the latest is updated; damaged records are dropped', () => {
  const once = catalog.recordPracticeDone({}, 'q-hi', new Date('2026-11-30T10:00:00Z'))
  const twice = catalog.recordPracticeDone(once, 'q-hi', new Date('2026-12-01T09:00:00Z'))
  assert.deepEqual(plain(twice), { 'q-hi': { firstDoneAt: '2026-11-30T10:00:00.000Z', lastDoneAt: '2026-12-01T09:00:00.000Z' } })
  assert.deepEqual(plain(catalog.parsePracticeProgress('{"a":{"firstDoneAt":"soon","lastDoneAt":"later"},"b":1}')), {})
  assert.deepEqual(plain(catalog.parsePracticeProgress('not json')), {})
  assert.deepEqual(plain(catalog.parsePracticeProgress('[1]')), {})
  assert.equal(catalog.practiceClayId('q-hi'), 'asl-practice:q-hi', 'clay keys never collide with lesson IDs')
})

test('word signing without a model is unavailable and never the suggested next step', () => {
  const course = units()
  const signCup = course[2].items.find((item) => item.key === 'practice:q-sign-cup')
  assert.equal(catalog.itemStatus(signCup, unknown()).usable, 'no')
  assert.equal(catalog.itemStatus(signCup, { ...unknown(), sentence: 'works' }).usable, 'no', 'evidence elsewhere does not make it checkable')
  const unsupportedSpelling = catalog.parseCatalog({ units: [{ title: 'x', questions: [question('z', 'fs-jaz', 'Fingerspell JAZZ', 'fingerspelling', false)] }] })[0].questions[0]
  assert.equal(catalog.practiceStatus(unsupportedSpelling, unknown()).usable, 'no')
  assert.equal(catalog.itemAfter(course, 'practice:q-spell-cup-again', checks()).key, 'lesson:asl-happy-birthday', 'the unavailable step is passed over')
  const allButSignCup = Object.fromEntries(course.flatMap((unit) => unit.items).filter((item) => item.type === 'practice' && item.key !== 'practice:q-sign-cup').map((item) => [item.question.id, verified]))
  const lessonRuns = Object.fromEntries(aslLessons.map((lesson) => [lesson.id, finished(lesson.id)]))
  assert.equal(catalog.nextAslItem(course, checks({ practice: allButSignCup, lessonRuns })).key, 'practice:q-sign-cup', 'still offered when nothing else is left, so nothing hides')
})

test('Continue: a started lesson first, then the first unfinished item in course order', () => {
  const course = units()
  assert.equal(catalog.nextAslItem(course, checks()).key, 'lesson:sign-it')
  assert.equal(catalog.nextAslItem(course, checks({ lessonRuns: { 'sign-it': finished('sign-it') }, practice: { 'q-hi': verified } })).key, 'lesson:fingerspell-maya')
  assert.equal(catalog.nextAslItem(course, checks({ lessonRuns: { 'fingerspell-cup': { cursor: 1, completed: false, attempts: [] } } })).key, 'lesson:fingerspell-cup')
})

test('practice addresses round-trip any question ID; lesson addresses are untouched', () => {
  const id = 'requests/cup #2'
  const href = catalog.practiceHref(id)
  assert.equal(href.startsWith('#/lesson/asl/practice/'), true)
  const route = courses.parseLessonRoute(href.slice('#/lesson/'.length))
  assert.equal(route.course, 'asl')
  assert.equal(catalog.parsePracticeId(route.lessonId), id)
  assert.equal(catalog.parsePracticeId('fingerspell-cup'), null)
  assert.equal(catalog.parsePracticeId('practice/'), null)
  assert.equal(catalog.parsePracticeId('practice/%E0%A4%A'), null, 'a broken address is not a crash')
  const firstLesson = units()[0].items[0]
  assert.equal(catalog.itemHref(firstLesson), '#/lesson/asl/sign-it', 'original lessons keep their addresses')
})

test('fingerspelling drafts start with the exercise ID and count letters, not signs', async () => {
  assert.equal(signing.recognizedMessage([{ index: 0, sign: 'c', text: 'C', matched: true }, { index: 1, sign: 'u', text: 'U', matched: false }], 'letter'), '1 of 2 letters recognized.')
  assert.equal(signing.recognizedMessage([{ index: 0, sign: 'cup', text: 'CUP', matched: true }], 'word'), 'Word recognized.')
  assert.equal(signing.draftPartName([{ index: 0, sign: 'c', text: 'C', matched: false }], 'fingerspelling'), 'letter')
  assert.equal(signing.draftPartName([{ index: 0, sign: 'cup', text: 'CUP', matched: false }], 'fingerspelling'), 'word')
  assert.equal(signing.draftPartName([], 'sentence'), 'sign')
  const started = []
  const words = [{ index: 0, sign: 'c', text: 'C', matched: true }, { index: 1, sign: 'u', text: 'U', matched: true }, { index: 2, sign: 'p', text: 'P', matched: false }]
  const draft = (id) => ({ session_id: id, exercise_id: 'fs-cup', phase: 'signing', words, result: null, capture_error: null })
  const session = signing.createSigningSession({
    exerciseId: 'fs-cup', activity: 'fingerspelling', newId: () => 'id-1',
    api: { start: (exerciseId, id) => { started.push(exerciseId); return Promise.resolve({ ok: true, draft: draft(id) }) }, poll: () => new Promise(() => {}), submit: () => Promise.resolve({ ok: false, status: 'network' }), cancel: () => Promise.resolve() },
    wait: () => () => {}, onChange: () => {}, onComplete: () => {},
  })
  await session.start()
  assert.deepEqual(started, ['fs-cup'])
  assert.equal(session.getView().announcement, '2 of 3 letters recognized.')
  assert.equal(session.getView().status, 'signing', 'nothing is graded until Verify')
  session.stop()
})

test('the watching lesson waits for reviewed videos: shown as coming soon, never suggested, never startable', () => {
  const course = units()
  const watch = course[2].items.find((item) => item.key === 'lesson:asl-watch-requests')
  assert.equal(watch.lesson.status, 'coming-soon')
  assert.deepEqual(plain(catalog.itemStatus(watch, unknown())), { usable: 'no', label: 'Coming soon: videos are being reviewed' })
  const everythingBeforeDone = checks({
    lessonRuns: { 'sign-it': finished('sign-it'), 'fingerspell-maya': finished('fingerspell-maya'), 'fingerspell-cup': finished('fingerspell-cup') },
    practice: { 'q-hi': verified, 'q-name': verified, 'q-spell-cup': verified, 'q-spell-cup-again': verified },
  })
  assert.notEqual(catalog.nextAslItem(course, everythingBeforeDone).key, watch.key)
  assert.equal(catalog.itemAfter(course, 'practice:q-spell-cup-again', everythingBeforeDone)?.key === watch.key, false)
})
