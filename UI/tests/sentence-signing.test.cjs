const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// Same loader as the other tests: compile the TypeScript data file and run it here.
function load(file) {
  const source = fs.readFileSync(path.join(__dirname, '../src/data', file), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const exports = {}
  vm.runInNewContext(code, { exports, require: () => ({}) , Promise }, { filename: file })
  return exports
}
const signing = load('sentence_signing.ts')

const word = (index, text, matched) => ({ index, sign: text, text, matched })
const draft = (id, words, extra = {}) => ({ session_id: id, exercise_id: 'happy-birthday', phase: 'signing', words, result: null, capture_error: null, ...extra })
const ok = (value) => ({ ok: true, draft: value })
const fail = (status) => ({ ok: false, status })
const settle = () => new Promise((resolve) => setImmediate(resolve))

// A fake backend: each call takes the next scripted reply, and every call is recorded.
function harness(script) {
  const calls = []
  const queues = { start: [...(script.start ?? [])], poll: [...(script.poll ?? [])], submit: [...(script.submit ?? [])] }
  const reply = (kind, id) => { calls.push([kind, id]); const next = queues[kind].shift(); return Promise.resolve(typeof next === 'function' ? next(id) : next ?? fail('network')) }
  const api = {
    start: (_exercise, id) => reply('start', id),
    poll: (id) => reply('poll', id),
    submit: (id) => reply('submit', id),
    cancel: (id) => { calls.push(['cancel', id]); return Promise.resolve() },
  }
  let pending = null
  const views = []
  const completed = []
  let ids = 0
  const session = signing.createSigningSession({
    exerciseId: 'happy-birthday', api, newId: () => `id-${++ids}`,
    wait: (_ms, fn) => { pending = fn; return () => { if (pending === fn) pending = null } },
    onChange: (view) => views.push(view), onComplete: (words) => completed.push(words),
  })
  // Runs the next scheduled poll and waits for its reply.
  const tick = async () => { const fn = pending; pending = null; if (fn) fn(); await settle() }
  return { session, calls, views, completed, tick, view: () => session.getView(), hasPoll: () => pending !== null }
}

const pending2 = (id) => draft(id, [word(0, 'happy', false), word(1, 'birthday', false)])
const oneOfTwo = (id) => draft(id, [word(0, 'happy', false), word(1, 'birthday', true)])
const both = (id) => draft(id, [word(0, 'happy', true), word(1, 'birthday', true)])

test('announcements count signs in any order and say "Both" when done', () => {
  assert.equal(signing.recognizedMessage([word(0, 'happy', false), word(1, 'birthday', true)]), '1 of 2 signs recognized.')
  assert.equal(signing.recognizedMessage([word(0, 'happy', true), word(1, 'birthday', true)]), 'Both signs recognized.')
  assert.equal(signing.recognizedMessage([word(0, 'a', true), word(1, 'b', true), word(2, 'c', true)]), 'All 3 signs recognized.')
  assert.equal(signing.recognizedMessage([]), '')
})

test('a full try: start, words match in any order and stay matched, Verify completes', async () => {
  const h = harness({ start: [(id) => ok(pending2(id))], poll: [(id) => ok(oneOfTwo(id)), (id) => ok(oneOfTwo(id)), (id) => ok(both(id))], submit: [(id) => ok(both(id) && { ...both(id), phase: 'submitted', result: 'complete' })] })
  await h.session.start(); await settle()
  assert.equal(h.view().status, 'signing')
  assert.equal(h.view().canVerify, true)
  await h.tick()
  assert.equal(h.view().announcement, '1 of 2 signs recognized.')
  assert.equal(h.view().words[1].matched, true, 'birthday matched first, out of order')
  await h.tick()
  assert.equal(h.view().words[1].matched, true, 'it stays matched while the learner retries the other')
  await h.tick()
  assert.equal(h.view().announcement, 'Both signs recognized.')
  await h.session.verify(); await settle()
  assert.equal(h.view().status, 'complete')
  assert.equal(h.completed.length, 1)
})

test('a partial match can be submitted, gives "incomplete", and Try again starts a fresh draft', async () => {
  const h = harness({ start: [(id) => ok(pending2(id)), (id) => ok(pending2(id))], poll: [(id) => ok(oneOfTwo(id))], submit: [(id) => ok({ ...oneOfTwo(id), phase: 'submitted', result: 'incomplete' })] })
  await h.session.start(); await settle(); await h.tick()
  assert.equal(h.view().canVerify, true, 'Verify is allowed with a partial match')
  await h.session.verify(); await settle()
  assert.equal(h.view().status, 'incomplete')
  assert.equal(h.completed.length, 0, 'incomplete never completes the lesson')
  h.session.tryAgain(); await settle()
  assert.deepEqual(h.calls.filter(([kind]) => kind === 'cancel'), [['cancel', 'id-1']])
  assert.deepEqual(h.calls.filter(([kind]) => kind === 'start').map(([, id]) => id), ['id-1', 'id-2'])
  assert.equal(h.view().status, 'signing')
})

test('start errors: busy, unavailable, and a service that never answers (retried once with the same ID)', async () => {
  const busy = harness({ start: [fail(409)] })
  await busy.session.start(); await settle()
  assert.deepEqual([busy.view().status, busy.view().problem], ['failed', 'busy'])
  const unavailable = harness({ start: [fail(503)] })
  await unavailable.session.start(); await settle()
  assert.equal(unavailable.view().problem, 'unavailable')
  const down = harness({ start: [fail('network'), fail('network')] })
  await down.session.start(); await settle()
  assert.equal(down.view().problem, 'service-down')
  assert.deepEqual(down.calls.map(([, id]) => id), ['id-1', 'id-1'], 'the retry reuses the same session ID')
  const flaky = harness({ start: [fail('network'), (id) => ok(pending2(id))] })
  await flaky.session.start(); await settle()
  assert.equal(flaky.view().status, 'signing')
})

test('a 404 on start means this server lacks the exercise: not an outage, not an expired draft, and no retry', async () => {
  const missing = harness({ start: [fail(404)] })
  await missing.session.start(); await settle()
  assert.deepEqual([missing.view().status, missing.view().problem], ['failed', 'missing'])
  assert.equal(missing.calls.filter(([kind]) => kind === 'start').length, 1)
  const serverError = harness({ start: [fail(500)] })
  await serverError.session.start(); await settle()
  assert.equal(serverError.view().problem, 'unavailable', 'any HTTP reply proves the server is up')
})

test('a 404 on Verify means the draft expired', async () => {
  const h = harness({ start: [(id) => ok(both(id))], submit: [fail(404)] })
  await h.session.start(); await settle()
  await h.session.verify(); await settle()
  assert.deepEqual([h.view().status, h.view().problem], ['failed', 'expired'])
  assert.equal(h.hasPoll(), false)
  assert.equal(h.completed.length, 0)
})

test('an expired draft (404) stops polling and says so', async () => {
  const h = harness({ start: [(id) => ok(pending2(id))], poll: [fail(404)] })
  await h.session.start(); await settle(); await h.tick()
  assert.deepEqual([h.view().status, h.view().problem], ['failed', 'expired'])
  assert.equal(h.hasPoll(), false)
})

test('camera loss keeps matches and pauses Verify; recovery brings Verify back', async () => {
  const h = harness({ start: [(id) => ok(pending2(id))], poll: [(id) => ok(oneOfTwo(id)), (id) => ok({ ...oneOfTwo(id), capture_error: 'Camera disconnected' }), (id) => ok(oneOfTwo(id))] })
  await h.session.start(); await settle(); await h.tick(); await h.tick()
  assert.equal(h.view().problem, 'camera')
  assert.equal(h.view().canVerify, false)
  assert.equal(h.view().words[1].matched, true, 'the existing match stays visible')
  await h.session.verify()
  assert.equal(h.calls.some(([kind]) => kind === 'submit'), false, 'Verify does nothing while the camera is down')
  await h.tick()
  assert.equal(h.view().problem, null)
  assert.equal(h.view().canVerify, true)
})

test('a capture-related 503 during Verify keeps the draft and allows Verify again after recovery', async () => {
  const h = harness({ start: [(id) => ok(pending2(id))], poll: [(id) => ok({ ...both(id), capture_error: 'Camera lost' }), (id) => ok(both(id))], submit: [fail(503), (id) => ok({ ...both(id), phase: 'submitted', result: 'complete' })] })
  await h.session.start(); await settle()
  await h.session.verify(); await settle()
  assert.deepEqual([h.view().status, h.view().problem, h.view().canVerify], ['signing', 'camera', false])
  await h.tick()
  assert.equal(h.view().canVerify, false, 'still waiting for the camera')
  await h.tick()
  assert.equal(h.view().canVerify, true, 'recovered')
  await h.session.verify(); await settle()
  assert.equal(h.view().status, 'complete')
  assert.deepEqual(h.calls.filter(([kind]) => kind === 'submit').map(([, id]) => id), ['id-1', 'id-1'], 'same draft both times')
})

test('a lost submit reply keeps the draft; the next poll can reveal the saved grade', async () => {
  const h = harness({ start: [(id) => ok(both(id))], submit: [fail('network'), fail('network')], poll: [(id) => ok({ ...both(id), phase: 'submitted', result: 'complete' })] })
  await h.session.start(); await settle()
  await h.session.verify(); await settle()
  assert.deepEqual([h.view().status, h.view().problem, h.view().canVerify], ['signing', 'submit-lost', true])
  await h.tick()
  assert.equal(h.view().status, 'complete')
  assert.equal(h.completed.length, 1)
})

test('a lost submit reply can simply be verified again with the same draft', async () => {
  const h = harness({ start: [(id) => ok(both(id))], submit: [fail('network'), fail('network'), (id) => ok({ ...both(id), phase: 'submitted', result: 'complete' })] })
  await h.session.start(); await settle()
  await h.session.verify(); await settle()
  await h.session.verify(); await settle()
  assert.equal(h.view().status, 'complete')
  assert.deepEqual([...new Set(h.calls.filter(([kind]) => kind === 'submit').map(([, id]) => id))], ['id-1'])
})

test('leaving stops polling, cancels the draft, and ignores replies still on their way', async () => {
  let releasePoll
  const h = harness({ start: [(id) => ok(pending2(id))], poll: [() => new Promise((resolve) => { releasePoll = resolve })] })
  await h.session.start(); await settle()
  const pendingTick = h.tick()
  h.session.stop()
  releasePoll(ok(both('id-1')))
  await pendingTick; await settle()
  assert.equal(h.view().announcement, '0 of 2 signs recognized.', 'the late "both matched" reply was ignored')
  assert.deepEqual(h.calls.filter(([kind]) => kind === 'cancel'), [['cancel', 'id-1']])
  assert.equal(h.hasPoll(), false)
})

test('polls that stop answering warn after a short while, keeping matches', async () => {
  const h = harness({ start: [(id) => ok(oneOfTwo(id))], poll: Array(signing.pollFailuresBeforeWarning).fill(fail('network')) })
  await h.session.start(); await settle()
  for (let i = 0; i < signing.pollFailuresBeforeWarning - 1; i++) await h.tick()
  assert.equal(h.view().problem, null, 'one slow reply does not flash an error')
  await h.tick()
  assert.equal(h.view().problem, 'connection')
  assert.equal(h.view().words[1].matched, true)
  assert.equal(h.view().canVerify, false)
})
