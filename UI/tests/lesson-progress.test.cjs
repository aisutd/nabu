const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, dependencies = {}) {
  const source = fs.readFileSync(path.join(__dirname, '../src/data', file), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const exports = {}
  vm.runInNewContext(code, { exports, require: (name) => dependencies[name] }, { filename: file })
  // Move plain data into this realm so strict assertions compare normal objects.
  return exports
}
const data = load('lessons.ts')
const progress = load('lesson_progress.ts', { './lessons': data })
const map = load('lesson_map.ts', { './lessons': data })
const lesson = data.lessons[0]
const plain = (value) => JSON.parse(JSON.stringify(value))
const attempt = (questionId, values = {}) => ({ questionId, answerIds: ['bad'], answer: 'bad', correct: true, skipped: false, createdAt: '2026-11-11T12:00:00Z', ...values })

test('malformed and out-of-range stored progress is discarded', () => {
  for (const raw of ['broken', 'null', '[]', JSON.stringify({ [lesson.id]: { cursor: 99, completed: false, attempts: [] } })]) {
    assert.deepEqual(plain(progress.parseProgress(raw)), {})
  }
})
test('a legacy preview record does not restore completion for a now-playable lesson', () => {
  assert.deepEqual(plain(progress.parseProgress(JSON.stringify({ 'write-it-down': { cursor: 0, completed: true, attempts: [] } }))), {})
})
test('resume retains attempts and cursor while filtering invalid question IDs', () => {
  const saved = { [lesson.id]: { cursor: 1, completed: false, attempts: [attempt('apple'), attempt('not-a-question')] } }
  const restored = progress.parseProgress(JSON.stringify(saved))[lesson.id]
  assert.equal(restored.cursor, 1)
  assert.equal(restored.attempts.length, 1)
})
test('saved completions survive appended vocabulary questions', () => {
  const saved = { [lesson.id]: { cursor: 3, completed: true, attempts: [attempt('apple'), attempt('back'), attempt('june')] } }
  const restored = progress.parseProgress(JSON.stringify(saved))[lesson.id]
  assert.equal(restored.completed, true)
  assert.equal(restored.cursor, lesson.questions.length)
  assert.equal(restored.attempts.length, 3)
})
test('a replaced question keeps its past attempt without grading the new prompt', () => {
  const saved = { [lesson.id]: { cursor: 0, completed: false, attempts: [attempt('apple')] } }
  const restored = progress.parseProgress(JSON.stringify(saved))[lesson.id]
  assert.equal(progress.advanceProgress(restored, lesson).cursor, 0)
  assert.equal(progress.lessonSummary(restored, lesson).reviewed, 1)
  assert.equal(progress.lessonSummary({ ...restored, attempts: [...restored.attempts, attempt('spoiled')] }, lesson).reviewed, 1)
})
test('completion is set only when the final question is advanced', () => {
  let state = { ...progress.emptyProgress(), attempts: lesson.questions.map((question) => attempt(question.id)) }
  for (let index = 0; index < lesson.questions.length - 1; index++) {
    state = progress.advanceProgress(state, lesson)
    assert.equal(state.completed, false)
  }
  state = progress.advanceProgress(state, lesson)
  assert.equal(state.completed, true)
  assert.equal(progress.advanceProgress(state, lesson).cursor, lesson.questions.length)
})
test('summary counts retries as attempts, skipped questions separately', () => {
  const state = { cursor: 3, completed: true, attempts: [attempt('apple', { correct: false }), attempt('apple'), attempt('back'), attempt('june', { correct: null, skipped: true })] }
  assert.deepEqual(plain(progress.lessonSummary(state, lesson)), { attempts: 3, reviewed: 2, skipped: 1 })
})
test('catalog questions have valid answer and exercise IDs', () => {
  for (const lesson of data.lessons) {
    assert.equal(lesson.status === 'ready', lesson.questions.length > 0)
    for (const question of lesson.questions) {
      if (question.kind === 'speaking') assert.equal(question.exerciseId, `say-${question.word.toLowerCase().replaceAll(' ', '-')}`)
      if (question.kind === 'choice') assert.ok(question.options.some((option) => option.id === question.answer))
      if (question.kind === 'sentence') assert.deepEqual([...question.order].sort(), plain(question.tokens.map((token) => token.id).sort()))
    }
  }
})

test('each of the six units has multiple choice, speaking and handwriting, and a range of lesson lengths', () => {
  assert.equal(data.lessonUnits.length, 6)
  assert.equal(new Set(data.lessons.map(({ id }) => id)).size, data.lessons.length)
  for (const unit of data.lessonUnits) {
    assert.ok(unit.lessons.length >= 6, unit.title)
    const kinds = new Set(unit.lessons.flatMap((lesson) => lesson.questions.map(({ kind }) => kind)))
    for (const kind of ['choice', 'speaking', 'handwriting']) assert.ok(kinds.has(kind), unit.title)
    assert.ok(!kinds.has('signing'), `${unit.title}: fingerspelling is in the ASL course`)
    const durations = new Set(unit.lessons.map(({ duration }) => duration))
    for (const duration of ['2 min', '4 min', '10 min']) assert.ok(durations.has(duration), unit.title)
    for (const lesson of unit.lessons) {
      assert.equal(new Set(lesson.questions.map(({ id }) => id)).size, lesson.questions.length, lesson.title)
      for (const question of lesson.questions) {
        if (question.kind === 'signing') assert.ok(question.cue, question.letter)
      }
    }
  }
})

test('speaking requires a recognized match to the displayed word', () => {
  const speakingLesson = data.lessons.find((item) => item.id === 'say-it-aloud')
  const question = speakingLesson.questions[0]
  const matching = attempt(question.id, { correct: null, speaking: { match: true, heard: ' BACK ', expected: 'back', hasResult: true } })
  assert.equal(progress.canContinueQuestion(question, matching), true)
  for (const speaking of [undefined, { ...matching.speaking, match: false }, { ...matching.speaking, heard: 'bad' }, { ...matching.speaking, heard: '' }, { ...matching.speaking, expected: 'bad' }, { match: null, hasResult: true }]) {
    const failed = { ...matching, speaking }
    assert.equal(progress.canContinueQuestion(question, failed), false)
    const state = { cursor: 0, completed: false, attempts: [failed] }
    // Hearing different words is a miss: the lesson moves on and the word comes back later.
    // Anything else (nothing heard, no result) keeps the learner here to record again.
    const heardSomethingElse = speaking?.match === false
    assert.equal(progress.isMiss(question, failed), heardSomethingElse)
    assert.equal(progress.advanceProgress(state, speakingLesson).cursor, heardSomethingElse ? 1 : 0)
  }
  assert.equal(progress.canContinueQuestion(question, { ...matching, skipped: true }), false)
  assert.equal(progress.advanceProgress({ cursor: 0, completed: false, attempts: [matching] }, speakingLesson).cursor, 1)
})

test('explicit speaking skip advances without enabling normal Continue', () => {
  const lesson = data.lessons.find((item) => item.id === 'say-it-aloud')
  const state = { cursor: 0, completed: false, attempts: [attempt(lesson.questions[0].id, { correct: null, skipped: true })] }
  assert.equal(progress.advanceProgress(state, lesson).cursor, 0)
  const skipped = progress.advanceProgress(state, lesson, true)
  assert.equal(skipped.cursor, 1)
  assert.equal(progress.lessonSummary(skipped, lesson).skipped, 1)
})


test('signing continues only when the recognizer matches the requested letter', () => {
  const lesson = data.fingerspellingLessons.find((item) => item.id === 'sign-it')
  const question = lesson.questions[0]
  const matching = attempt(question.id, { answer: question.letter, answerIds: [] })
  const mismatch = { ...matching, answer: 'C', correct: false }
  assert.equal(progress.canContinueQuestion(question, matching), true)
  assert.equal(progress.canContinueQuestion(question, mismatch), false)
  assert.equal(progress.canContinueQuestion(question, { ...mismatch, correct: true }), false)
  assert.equal(progress.advanceProgress({ cursor: 0, completed: false, attempts: [matching] }, lesson).cursor, 1)
})

test('handwriting requires a saved review that meets the shape goal', () => {
  const lesson = data.lessons.find((item) => item.id === 'write-it-down')
  const question = lesson.questions[0]
  const reviewed = attempt(question.id, { answer: question.letter, answerIds: [], correct: null, handwriting: { similarity: 90 } })
  assert.equal(progress.canContinueQuestion(question, reviewed), true)
  assert.equal(progress.canContinueQuestion(question, { ...reviewed, handwriting: undefined }), false)
  const belowGoal = { ...reviewed, handwriting: { similarity: 89 } }
  assert.equal(progress.canContinueQuestion(question, belowGoal), false)
  const afterMiss = progress.advanceProgress({ cursor: 0, completed: false, attempts: [belowGoal] }, lesson)
  assert.deepEqual(plain([afterMiss.cursor, afterMiss.retry]), [1, [question.id]], 'a sample below the goal comes back at the end')
  assert.equal(progress.canContinueQuestion(question, { ...reviewed, handwriting: { similarity: 105 } }), false)
  const saved = { [lesson.id]: { cursor: 0, completed: false, attempts: [reviewed] } }
  const restored = progress.parseProgress(JSON.stringify(saved))[lesson.id]
  assert.equal(progress.advanceProgress(restored, lesson).cursor, 1)
})

test('signing and handwriting can be explicitly skipped', () => {
  for (const id of ['sign-it', 'write-it-down']) {
    const lesson = [...data.lessons, ...data.fingerspellingLessons].find((item) => item.id === id)
    const skipped = attempt(lesson.questions[0].id, { answer: '', answerIds: [], correct: null, skipped: true })
    const state = { cursor: 0, completed: false, attempts: [skipped] }
    assert.equal(progress.advanceProgress(state, lesson).cursor, 0)
    assert.equal(progress.advanceProgress(state, lesson, true).cursor, 1)
  }
})

test('a review whose fingerspelling moved to ASL stays finished for anyone who reached those questions', () => {
  const lesson = data.lessons.find((item) => item.id === 'foundations-check')
  const length = lesson.questions.length
  assert.equal(lesson.removedQuestionCount, 3)
  const read = (run) => progress.parseProgress(JSON.stringify({ [lesson.id]: { attempts: [], ...run } }))[lesson.id]
  for (const run of [{ cursor: length + 3, completed: true }, { cursor: length + 1, completed: false }, { cursor: length, completed: false }]) {
    assert.deepEqual(plain(read(run)), { cursor: length, completed: true, attempts: [] }, JSON.stringify(run))
  }
  assert.deepEqual(plain(read({ cursor: 2, completed: false })), { cursor: 2, completed: false, attempts: [] }, 'earlier runs are untouched')
  assert.equal(read({ cursor: length + 4, completed: true }), undefined, 'past even the old end is still nonsense')
})

test('spoken phrases match the way the speech checker hears them: punctuation and apostrophe style aside, accents count', () => {
  assert.equal(progress.comparableSpeech('¿Cómo estás?'), 'cómo estás')
  assert.equal(progress.comparableSpeech('Comment vas-tu ?'), 'comment vas-tu')
  assert.equal(progress.comparableSpeech('Je m’appelle Maya'), "je m'appelle maya")
  assert.notEqual(progress.comparableSpeech('si'), progress.comparableSpeech('sí'))
  const question = { id: 'say-1', kind: 'speaking', prompt: 'Say “How are you?” in Spanish.', word: '¿Cómo estás?', language: 'es', showReference: false }
  const heard = attempt(question.id, { correct: null, speaking: { match: true, heard: 'cómo estás', expected: '¿Cómo estás?', hasResult: true } })
  assert.equal(progress.canContinueQuestion(question, heard), true)
  assert.equal(progress.canContinueQuestion(question, { ...heard, speaking: { ...heard.speaking, heard: 'como estas' } }), false, 'missing accents is a different phrase')
})

test('a missed question comes back at the end of the lesson, and its third miss shows the answer and moves on', () => {
  const lesson = data.lessons.find((item) => item.id === 'meet-the-words')
  const [first, second] = lesson.questions
  const length = lesson.questions.length
  const wrong = (question, position) => attempt(question.id, { answerIds: ['x'], answer: 'x', correct: false, position })
  const right = (question, position) => attempt(question.id, { answerIds: [question.answer], answer: 'ok', correct: true, position })

  let run = progress.advanceProgress({ cursor: 0, completed: false, attempts: [wrong(first, 0)] }, lesson)
  assert.deepEqual(plain([run.cursor, run.retry]), [1, [first.id]], 'no retry on the spot: the lesson moves on')
  assert.equal(progress.runLength(run, lesson), length + 1)
  for (let turn = 1; turn < length; turn++) {
    const question = progress.currentQuestion(run, lesson)
    run = progress.advanceProgress({ ...run, attempts: [...run.attempts, right(question, turn)] }, lesson)
  }
  assert.equal(run.cursor, length)
  assert.equal(progress.currentQuestion(run, lesson).id, first.id, 'the missed question is asked again after the rest')
  assert.equal(progress.isReturningTurn(run, lesson), true)
  assert.deepEqual(plain(progress.attemptsThisTurn(run, lesson, first)), [], 'its returning turn starts fresh')

  run = progress.advanceProgress({ ...run, attempts: [...run.attempts, wrong(first, length)] }, lesson)
  assert.deepEqual(plain([run.cursor, run.retry, run.completed]), [length + 1, [first.id, first.id], false], 'a second miss sends it round again')
  assert.equal(progress.missedTurns(run, lesson, first, run.cursor - 1), 2)

  run = progress.advanceProgress({ ...run, attempts: [...run.attempts, wrong(first, length + 1)] }, lesson)
  assert.deepEqual(plain([run.cursor, run.retry.length, run.completed]), [length + 2, 2, true], 'the third miss shows the answer and finishes')
  assert.equal(progress.missedTurns(run, lesson, first, run.cursor), progress.missesBeforeReveal)

  const afterFirstMiss = progress.advanceProgress({ cursor: 0, completed: false, attempts: [wrong(first, 0)] }, lesson)
  assert.equal(progress.currentQuestion(afterFirstMiss, lesson).id, second.id, 'the next turn is the question after the missed one')
})

test('no letter recognized, no speech heard, or a skip is not a miss', () => {
  const signing = data.fingerspellingLessons.find((item) => item.id === 'sign-it').questions[0]
  assert.equal(progress.isMiss(signing, attempt(signing.id, { answer: '', answerIds: [], correct: false })), false)
  assert.equal(progress.isMiss(signing, attempt(signing.id, { answer: 'C', answerIds: [], correct: false })), true)
  const choice = data.lessons[0].questions[0]
  assert.equal(progress.isMiss(choice, attempt(choice.id, { correct: false, skipped: true })), false)
})

test('a run with questions coming back is saved and read back; a broken one is dropped', () => {
  const lesson = data.lessons.find((item) => item.id === 'meet-the-words')
  const length = lesson.questions.length
  const first = lesson.questions[0].id
  const saved = { cursor: length + 1, completed: false, retry: [first, first], attempts: [attempt(first, { correct: false, position: length })] }
  assert.deepEqual(plain(progress.parseProgress(JSON.stringify({ [lesson.id]: saved }))[lesson.id]), saved)
  for (const broken of [{ ...saved, retry: ['not-a-question'] }, { ...saved, cursor: length + 3 }, { ...saved, completed: true }]) {
    assert.equal(progress.parseProgress(JSON.stringify({ [lesson.id]: broken }))[lesson.id], undefined, JSON.stringify(broken))
  }
  const tile = map.tileStatus(lesson, saved)
  assert.equal(tile.label, `Resume · ${length + 1} of ${length + 2}`, 'the tile counts the questions coming back')
})
