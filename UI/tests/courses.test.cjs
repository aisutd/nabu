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
const cefr = load('cefr.ts', { './lesson_map': lessonMap })
const plain = (value) => JSON.parse(JSON.stringify(value))
const finished = (id) => {
  const lesson = courses.courseLessons('asl').find((item) => item.id === id) ?? data.lessons.find((item) => item.id === id)
  return { cursor: lesson.questions.length, completed: true, attempts: [] }
}

test('the ASL climb: one unit per rank, reading handshapes before making them with the camera', () => {
  const asl = courses.courseLessons('asl')
  assert.deepEqual(plain(asl.map((lesson) => lesson.id)), plain(courses.aslUnits.flatMap((unit) => unit.lessons.map((lesson) => lesson.id))))
  assert.equal(courses.aslUnits.length, lessonMap.englishRanksV1.length, 'every rank has a unit')
  for (const lesson of data.fingerspellingLessons) {
    assert.equal(asl.find((item) => item.id === lesson.id), lesson, 'same lesson content and IDs')
  }
  for (const unit of courses.aslUnits) {
    const kinds = unit.lessons.filter((lesson) => lesson.status === 'ready').map((lesson) => lesson.questions[0].kind)
    assert.equal(kinds[0], 'choice', `${unit.title} starts with multiple choice`)
    assert.notEqual(kinds.at(-1), 'choice', `${unit.title} ends with signing`)
  }
  const kinds = new Set(asl.flatMap((lesson) => lesson.questions.map((question) => question.kind)))
  assert.deepEqual(plain([...kinds].sort()), ['choice', 'sentence-signing', 'signing'], 'ASL is multiple choice and sign recognition only')
  for (const question of asl.flatMap((lesson) => lesson.questions).filter((item) => item.kind === 'choice')) {
    assert.equal(question.options.filter((option) => option.id === question.answer).length, 1, `${question.id} has exactly one right answer`)
    assert.equal(new Set(question.options.map((option) => option.text)).size, 3, `${question.id} has three different options`)
  }
  assert.equal(courses.aslActivityOf(courses.happyBirthdayLesson), 'sentence')
  assert.equal(courses.aslActivityOf(data.fingerspellingLessons.find((lesson) => lesson.id === 'fingerspell-cup')), 'fingerspelling')
})

test('sign recognition is ASL-only: English has no fingerspelling left', () => {
  for (const course of ['english', 'spanish', 'french']) {
    const kinds = courses.courseLessons(course).flatMap((lesson) => lesson.questions.map((question) => question.kind))
    assert.ok(!kinds.includes('signing') && !kinds.includes('sentence-signing'), course)
  }
  assert.ok(courses.fingerspellingLessonIds.every((id) => !data.lessons.some((lesson) => lesson.id === id)))
})

test('ASL Continue starts at the first reading lesson and follows the climb', () => {
  assert.equal(courseRanks.nextRankedLesson('asl', {}, {}).id, 'asl-read-bad')
  assert.equal(courseRanks.nextRankedLesson('asl', { 'asl-read-bad': finished('asl-read-bad') }, {}).id, 'sign-it')
  const firstRank = { 'asl-read-bad': finished('asl-read-bad'), 'sign-it': finished('sign-it') }
  assert.equal(courseRanks.nextRankedLesson('asl', firstRank, {}).id, 'asl-read-maya')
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
    for (const unit of courses.extraSpokenUnits[course]) {
      const kinds = new Set(unit.lessons.flatMap(({ questions }) => questions.map(({ kind }) => kind)))
      assert.ok(kinds.has('choice') && kinds.has('speaking') && kinds.has('handwriting'), `${course} ${unit.title} has multiple choice, speaking and handwriting`)
    }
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

test('progress is read per course: ASL lessons are dropped from English, kept in ASL', () => {
  const saved = JSON.stringify({ 'asl-happy-birthday': finished('asl-happy-birthday'), 'fingerspell-cup': finished('fingerspell-cup') })
  assert.deepEqual(plain(Object.keys(progress.parseProgress(saved)).sort()), [])
  assert.deepEqual(plain(Object.keys(progress.parseProgress(saved, courses.courseLessons('asl'))).sort()), ['asl-happy-birthday', 'fingerspell-cup'])
})

test('a shared lesson pays clay once, whichever course finishes it first', () => {
  const now = new Date('2026-11-30T12:00:00Z')
  const afterAsl = clay.claimLesson(clay.emptyLedger(), 'fingerspell-cup', now)
  assert.equal(afterAsl.earned, clay.ballsPerLesson)
  const afterEnglish = clay.claimLesson(afterAsl.ledger, 'fingerspell-cup', now)
  assert.equal(afterEnglish.earned, 0)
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
  assert.equal(courseRanks.nextRankedLesson('asl', allElseDone, {}), undefined)
})

test('once reviewed, the watching lesson opens and needs no camera, even with the ASL service down', () => {
  const reviewed = loadReviewed()
  assert.equal(reviewed.watchRequestsLesson.status, 'ready')
  const down = { ...plain(reviewed.unknownAslAvailability), service: 'down' }
  assert.deepEqual(plain(reviewed.lessonStatus(reviewed.watchRequestsLesson, down)), { usable: 'yes', label: 'Available · no camera needed' })
  assert.equal(reviewed.lessonStatus(reviewed.happyBirthdayLesson, down).usable, 'no', 'camera activities still need the service')
  // Everything before it on the climb. (Finishing CUP, the rank's last lesson, would count it as passed.)
  const asl = reviewed.courseLessons('asl')
  const before = asl.slice(0, asl.findIndex((lesson) => lesson.id === 'asl-watch-requests'))
  const reviewedRanks = load('course_ranks.ts', { './courses': reviewed, './lesson_map': lessonMap })
  assert.equal(reviewedRanks.nextRankedLesson('asl', Object.fromEntries(before.map((lesson) => [lesson.id, finished(lesson.id)])), {})?.id, 'asl-watch-requests')
})

test('Spanish and French handwriting asks for accented letters first, from the unit’s own phrases', () => {
  for (const course of ['spanish', 'french']) {
    for (const unit of courses.extraSpokenUnits[course]) {
      const writing = unit.lessons.find((lesson) => lesson.id.endsWith('-write'))
      const letters = writing.questions.map((question) => question.letter)
      assert.equal(letters.length, 3, `${course} ${unit.title}`)
      assert.equal(new Set(letters).size, 3)
      const phrases = unit.lessons.flatMap((lesson) => lesson.questions.flatMap((question) => question.kind === 'speaking' ? [question.word] : []))
      for (const question of writing.questions) assert.ok(phrases.join(' ').includes(question.letter), `${question.letter} comes from the unit`)
      const accented = [...new Set(phrases.join('').normalize('NFC'))].filter((letter) => /\p{Ll}/u.test(letter) && !/[a-z]/.test(letter))
      if (accented.length) assert.ok(!/[a-z]/.test(letters[0]), `${course} ${unit.title} starts with an accented letter`)
    }
  }
  const spanishGreetings = courses.extraSpokenUnits.spanish[0].lessons.find((lesson) => lesson.id === 'spanish-greetings-write')
  assert.deepEqual(plain(spanishGreetings.questions.map((question) => question.letter)), ['ó', 'o', 'l'])
  assert.equal(spanishGreetings.questions[0].prompt, 'Write lowercase “ó” as it appears in “Adiós”.')
})

test('Spanish and French phrase speaking needs no server exercise: the lesson gives the words and language', () => {
  const say = courses.courseLessons('french').find((lesson) => lesson.id === 'french-introductions-say')
  assert.ok(say.questions.every((question) => question.kind === 'speaking' && question.exerciseId === undefined && question.language === 'fr'))
  assert.deepEqual(plain(say.questions.map((question) => question.word)), ['Je m’appelle Maya', 'Comment vas-tu ?', 'Je vais bien'])
})

test('CEFR levels: an honest map from ranks to levels, with where the learner is', () => {
  for (const course of ['english', 'spanish', 'french', 'asl']) {
    const bands = courseRanks.rankedBands[course]
    assert.equal(cefr.cefrByRank[course].length, lessonMap.englishRanksV1.length, `${course}: every rank has a level`)
    const levels = cefr.levelProgress(course, bands, {}, {})
    assert.deepEqual(plain(levels.map(({ level }) => level.name)), ['Pre-A1', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2'])
    assert.equal(levels.reduce((sum, item) => sum + item.total, 0), bands.reduce((sum, band) => sum + band.total, 0), 'every lesson counts toward one level')
    assert.equal(levels[0].status, 'current', 'a new learner starts at Pre-A1')
    assert.ok(levels.slice(2).every((item) => item.status === 'not-built'), 'A2 and up are not claimed')
  }
  const english = courseRanks.rankedBands.english
  const firstRankDone = Object.fromEntries(english[0].lessonIds.map((id) => [id, { cursor: 1, completed: true, attempts: [] }]))
  const levels = cefr.levelProgress('english', english, firstRankDone, {})
  assert.deepEqual(plain(levels.slice(0, 2).map(({ status, done, total }) => [status, done, total])), [['done', 9, 9], ['current', 0, english.slice(1).reduce((sum, band) => sum + band.total, 0)]])
  assert.equal(cefr.rankRange(levels[1].ranks), 'Ranks 2–7')
  assert.equal(cefr.rankRange(levels[0].ranks), 'Rank 1')
  assert.equal(cefr.levelOfRank('asl', 7).name, 'Pre-A1')
  assert.equal(cefr.levelsHref('french'), '#/levels/french')
})
