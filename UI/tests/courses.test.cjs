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
  vm.runInNewContext(code, { exports, require: (name) => dependencies[name] ?? {} }, { filename: file })
  return exports
}
const data = load('lessons.ts')
const courses = load('courses.ts', { './lessons': data })
const progress = load('lesson_progress.ts', { './lessons': data })
const clay = load('clay.ts')
const plain = (value) => JSON.parse(JSON.stringify(value))
const finished = (id) => {
  const lesson = courses.courseLessons('asl').find((item) => item.id === id) ?? data.lessons.find((item) => item.id === id)
  return { cursor: lesson.questions.length, completed: true, attempts: [] }
}

test('the ASL course reuses the six fingerspelling lessons and adds Happy birthday', () => {
  const ids = courses.courseLessons('asl').map((lesson) => lesson.id)
  assert.deepEqual(plain(ids), [...courses.fingerspellingLessonIds, 'asl-happy-birthday'])
  for (const id of courses.fingerspellingLessonIds) {
    assert.equal(courses.courseLessons('asl').find((lesson) => lesson.id === id), data.lessons.find((lesson) => lesson.id === id), 'same lesson content')
  }
  assert.equal(courses.courseLessons('english'), data.lessons, 'English is unchanged')
  assert.equal(courses.aslActivityOf(courses.happyBirthdayLesson), 'sentence')
  assert.equal(courses.aslActivityOf(data.lessons.find((lesson) => lesson.id === 'fingerspell-cup')), 'fingerspelling')
})

test('English keeps its storage key; ASL gets its own', () => {
  assert.equal(courses.courseProgressKeys.english, 'nabu.english-lessons.v1')
  assert.notEqual(courses.courseProgressKeys.asl, courses.courseProgressKeys.english)
})

test('lesson addresses: English unchanged, ASL under asl/', () => {
  assert.equal(courses.courseLessonHref('english', 'fingerspell-cup'), '#/lesson/fingerspell-cup')
  assert.equal(courses.courseLessonHref('asl', 'fingerspell-cup'), '#/lesson/asl/fingerspell-cup')
  assert.deepEqual(plain(courses.parseLessonRoute('fingerspell-cup')), { course: 'english', lessonId: 'fingerspell-cup' })
  assert.deepEqual(plain(courses.parseLessonRoute('asl/fingerspell-cup')), { course: 'asl', lessonId: 'fingerspell-cup' })
  assert.deepEqual(plain(courses.parseLessonRoute('asl')), { course: 'asl', lessonId: '' })
  assert.deepEqual(plain(courses.parseLessonRoute('')), { course: null, lessonId: '' })
})

test('progress is read per course: an ASL-only lesson is dropped from English, kept in ASL', () => {
  const saved = JSON.stringify({ 'asl-happy-birthday': finished('asl-happy-birthday'), 'fingerspell-cup': finished('fingerspell-cup') })
  assert.deepEqual(plain(Object.keys(progress.parseProgress(saved)).sort()), ['fingerspell-cup'])
  assert.deepEqual(plain(Object.keys(progress.parseProgress(saved, courses.courseLessons('asl'))).sort()), ['asl-happy-birthday', 'fingerspell-cup'])
})

test('a shared lesson pays clay once, whichever course finishes it first', () => {
  const now = new Date('2026-11-30T12:00:00Z')
  const afterAsl = clay.claimLesson(clay.emptyLedger(), 'fingerspell-cup', now)
  assert.equal(afterAsl.earned, clay.ballsPerLesson)
  const afterEnglish = clay.claimLesson(afterAsl.ledger, 'fingerspell-cup', now)
  assert.equal(afterEnglish.earned, 0)
})

test('ASL Continue: started first, then not started; known-unavailable activities are passed over', () => {
  const none = () => false
  assert.equal(courses.nextAslLesson({}, none).id, 'sign-it')
  const started = { 'sign-it': finished('sign-it'), 'fingerspell-cup': { cursor: 1, completed: false, attempts: [] } }
  assert.equal(courses.nextAslLesson(started, none).id, 'fingerspell-cup', 'a started lesson comes first')
  const onlySentenceLeft = Object.fromEntries(courses.fingerspellingLessonIds.map((id) => [id, finished(id)]))
  assert.equal(courses.nextAslLesson(onlySentenceLeft, none).id, 'asl-happy-birthday')
  const sentenceUnavailable = (lesson) => courses.aslActivityOf(lesson) === 'sentence'
  assert.equal(courses.nextAslLesson(onlySentenceLeft, sentenceUnavailable).id, 'asl-happy-birthday', 'still offered when nothing else is left')
  const sentenceStarted = { 'asl-happy-birthday': { cursor: 0, completed: false, attempts: [] } }
  assert.equal(courses.nextAslLesson(sentenceStarted, sentenceUnavailable).id, 'sign-it', 'another unfinished activity is offered instead')
  const everything = Object.fromEntries(courses.courseLessons('asl').map((lesson) => [lesson.id, finished(lesson.id)]))
  assert.equal(courses.nextAslLesson(everything, none), undefined)
})

test('availability labels only claim "works" with evidence', () => {
  const known = (change) => ({ ...plain(courses.unknownAslAvailability), ...change })
  assert.deepEqual(plain(courses.activityStatus('sentence', known({}))), { usable: 'unknown', label: 'Checks when you start' })
  assert.equal(courses.activityStatus('fingerspelling', known({ service: 'up' })).label, 'Checks when you start', 'a server reply alone is not evidence')
  assert.equal(courses.activityStatus('fingerspelling', known({ fingerspellingWorks: true })).label, 'Available')
  assert.equal(courses.activityStatus('sentence', known({ sentence: 'unavailable' })).usable, 'no')
  assert.equal(courses.activityStatus('sentence', known({ sentence: 'works' })).label, 'Available')
  for (const activity of ['fingerspelling', 'sentence']) {
    assert.equal(courses.activityStatus(activity, known({ service: 'down', fingerspellingWorks: true })).usable, 'no', 'service down wins')
  }
})

test('a proxy that cannot reach the ASL service (502, 504) counts as no answer; real replies do not', () => {
  assert.equal(courses.isProxyNoAnswer(502), true)
  assert.equal(courses.isProxyNoAnswer(504), true)
  for (const status of [200, 404, 409, 503]) assert.equal(courses.isProxyNoAnswer(status), false, `${status} is the service's own reply`)
})
