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
const lessonMap = load('lesson_map.ts', { './lessons': data })
const courseRanks = load('course_ranks.ts', { './courses': courses, './lesson_map': lessonMap })
const plain = (value) => JSON.parse(JSON.stringify(value))
const finished = (id) => {
  const lesson = courses.courseLessons('asl').find((item) => item.id === id) ?? data.lessons.find((item) => item.id === id)
  return { cursor: lesson.questions.length, completed: true, attempts: [] }
}

test('the ASL course reuses the six fingerspelling lessons and adds Happy birthday and a watching lesson', () => {
  const ids = courses.courseLessons('asl').map((lesson) => lesson.id)
  assert.deepEqual(plain(ids), [...courses.fingerspellingLessonIds, 'asl-happy-birthday', 'asl-watch-requests'])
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

test('Spanish and French lesson links round-trip with isolated progress', () => {
  for (const course of ['spanish', 'french']) {
    const lesson = courses.courseLessons(course).find(({ id }) => id === `${course}-greetings`)
    const href = courses.courseLessonHref(course, lesson.id)
    assert.deepEqual(plain(courses.parseLessonRoute(href.slice('#/lesson/'.length))), { course, lessonId: lesson.id })
    assert.notEqual(courses.courseProgressKeys[course], courses.courseProgressKeys.english)
    assert.ok(lesson.questions.every((question) => question.kind === 'speaking'))
  }
  assert.notEqual(courses.courseProgressKeys.spanish, courses.courseProgressKeys.french)
})

test('Spanish and French share the ranked climb and keep rank progress independent', () => {
  const ledger = clay.emptyLedger()
  const now = new Date('2026-12-01T18:00:00Z')
  for (const course of ['spanish', 'french']) {
    const bands = courseRanks.rankedBands[course]
    assert.deepEqual(plain(bands.map(({ name }) => name)), plain(lessonMap.englishRanksV1.map(({ name }) => name)))
    assert.deepEqual(plain(bands.flatMap(({ lessonIds }) => lessonIds)), plain(courses.courseLessons(course).map(({ id }) => id)))
    assert.ok(courses.courseLessons(course).every(({ questions }) => questions.every(({ kind }) => kind !== 'handwriting')))
    const [first, second] = bands
    const layout = lessonMap.climbLayout(bands)
    const viewport = 1100
    const marker = lessonMap.climbViewportMarker(layout.height, viewport, layout.height - viewport)
    assert.equal(lessonMap.tierAt(layout.tiers, marker).index, 0)
    const topMarker = lessonMap.climbViewportMarker(layout.height, viewport, 0)
    assert.equal(lessonMap.tierAt(layout.tiers, topMarker).index, 6)
    const position = lessonMap.climbPosition({}, first.lessonIds[0], bands)
    assert.equal(position.band.number, 1)
    assert.equal(position.total, first.lessonIds.length)
    const checkpoint = first.lessonIds.at(-1)
    const firstUnfinished = lessonMap.firstUnfinishedRank({}, {}, bands)
    assert.equal(lessonMap.rankPrerequisite(second.lessonIds[0], firstUnfinished, bands)?.name, first.name)
    const { ledger: finished } = clay.claimLesson(ledger, checkpoint, now, course)
    const ownClaims = courseRanks.courseClaims(course, finished.claimed)
    assert.equal(lessonMap.firstUnfinishedRank({}, ownClaims, bands).name, second.name)
    assert.deepEqual(plain(lessonMap.passedLessonIds({}, ownClaims, bands)), plain(first.lessonIds.slice(0, -1)))
    assert.equal(courseRanks.nextRankedLesson(course, {}, finished.claimed).id, second.lessonIds[0])
    const other = course === 'spanish' ? 'french' : 'spanish'
    assert.deepEqual(plain(courseRanks.courseClaims(other, finished.claimed)), {})
  }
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

// The same file with every sign marked as reviewed, as it will be once the clips arrive.
function loadReviewed() {
  const source = fs.readFileSync(path.join(__dirname, '../src/data/courses.ts'), 'utf8')
  const reviewed = source.replace('export const reviewedSignVideos: string[] = []', "export const reviewedSignVideos: string[] = ['more', 'thank_you']")
  assert.notEqual(reviewed, source, 'the reviewed list is still declared where this test expects it')
  const code = ts.transpileModule(reviewed, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const exports = {}
  vm.runInNewContext(code, { exports, require: (name) => ({ './lessons': data })[name] ?? {} })
  return exports
}

test('watching questions are ordinary multiple choice with a clip, and every answer is one of the options', () => {
  const lesson = courses.watchRequestsLesson
  assert.equal(courses.aslActivityOf(lesson), 'watching')
  for (const question of lesson.questions) {
    assert.equal(question.kind, 'choice')
    assert.ok(question.signVideo, `${question.id} has a clip`)
    assert.ok(question.options.some((option) => option.id === question.answer), `${question.id} answer is an option`)
    assert.equal(courses.signVideoSrc(question.signVideo), `/asl/signs/${question.signVideo}.mp4`)
  }
  assert.equal(new Set(lesson.questions.map((question) => question.id)).size, lesson.questions.length, 'question IDs are unique')
})

test('until its clips are reviewed the watching lesson is coming soon and Continue skips it', () => {
  assert.deepEqual(plain(courses.reviewedSignVideos), [])
  assert.equal(courses.watchRequestsLesson.status, 'coming-soon')
  assert.equal(courses.lessonStatus(courses.watchRequestsLesson, plain(courses.unknownAslAvailability)).usable, 'no')
  const allElseDone = Object.fromEntries(courses.courseLessons('asl').filter((lesson) => lesson.status === 'ready').map((lesson) => [lesson.id, finished(lesson.id)]))
  assert.equal(courses.nextAslLesson(allElseDone, () => false), undefined)
})

test('once reviewed, the watching lesson opens and needs no camera, even with the ASL service down', () => {
  const reviewed = loadReviewed()
  assert.equal(reviewed.watchRequestsLesson.status, 'ready')
  const down = { ...plain(reviewed.unknownAslAvailability), service: 'down' }
  assert.deepEqual(plain(reviewed.lessonStatus(reviewed.watchRequestsLesson, down)), { usable: 'yes', label: 'Available · no camera needed' })
  assert.equal(reviewed.lessonStatus(reviewed.happyBirthdayLesson, down).usable, 'no', 'camera activities still need the service')
  const allElseDone = Object.fromEntries(reviewed.courseLessons('asl').filter((lesson) => lesson.id !== 'asl-watch-requests').map((lesson) => [lesson.id, finished(lesson.id)]))
  assert.equal(reviewed.nextAvailableAslLesson(allElseDone, down)?.id, 'asl-watch-requests')
})
