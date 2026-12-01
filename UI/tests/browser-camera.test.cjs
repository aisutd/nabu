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
  vm.runInNewContext(code, { exports, require: () => ({}), Promise }, { filename: file })
  return exports
}
const camera = load('browser_camera.ts')

const settle = () => new Promise((resolve) => setImmediate(resolve))
const ok = (state) => ({ ok: true, state })
const fail = (status) => ({ ok: false, status })

function fakeTrack() {
  const track = { stopped: false, listeners: [], stop() { track.stopped = true }, addEventListener(_type, fn) { track.listeners.push(fn) }, unplug() { track.listeners.forEach((fn) => fn()) } }
  return track
}

// A fake camera and service: each call takes the next scripted reply, and every call is recorded.
function harness(script = {}) {
  const calls = []
  const streams = []
  const opens = [...(script.opens ?? [])]
  const frames = [...(script.frames ?? [])]
  let pending = null
  const views = []
  const next = (queue, fallback) => { const value = queue.shift(); return typeof value === 'function' ? value() : value ?? fallback }
  const cam = camera.createBrowserCamera({
    api: {
      open: () => { calls.push('open'); return Promise.resolve(next(opens, { ok: true })) },
      frame: (jpeg) => { calls.push(['frame', jpeg]); return Promise.resolve(next(frames, ok({ letter: 'A', error: null }))) },
      close: () => { calls.push('close') },
    },
    canUseCamera: () => script.secure ?? true,
    requestStream: () => {
      calls.push('request')
      if (script.request) return script.request()
      const stream = { tracks: [fakeTrack()], getTracks() { return stream.tracks } }
      streams.push(stream)
      return Promise.resolve(stream)
    },
    attach: () => { calls.push('attach'); return Promise.resolve() },
    detach: () => { calls.push('detach') },
    grab: () => Promise.resolve(script.grab ? script.grab() : 'jpeg'),
    wait: (_ms, fn) => { pending = fn; return () => { if (pending === fn) pending = null } },
    now: () => 0,
    onChange: (view) => views.push(view),
  })
  // Runs the next scheduled picture and waits for its reply.
  const tick = async () => { const fn = pending; pending = null; if (fn) fn(); await settle() }
  const count = (kind) => calls.filter((call) => call === kind || call[0] === kind).length
  return { cam, calls, streams, views, tick, count, view: () => cam.getView(), hasNext: () => pending !== null }
}

test('the source: 404 means an older host-camera server; no answer or a server error is offline', () => {
  assert.equal(camera.cameraSourceFrom(404, null), 'host')
  assert.equal(camera.cameraSourceFrom(200, { source: 'browser' }), 'browser')
  assert.equal(camera.cameraSourceFrom(200, { source: 'host' }), 'host')
  assert.equal(camera.cameraSourceFrom('network', null), 'offline')
  assert.equal(camera.cameraSourceFrom(500, null), 'offline')
})

test('pictures fit in 640x480 without stretching or enlarging', () => {
  assert.deepEqual({ ...camera.frameSize(1280, 720) }, { width: 640, height: 360 })
  assert.deepEqual({ ...camera.frameSize(1920, 1440) }, { width: 640, height: 480 })
  assert.deepEqual({ ...camera.frameSize(320, 240) }, { width: 320, height: 240 })
})

test('browser camera errors become plain problems', () => {
  assert.equal(camera.cameraErrorProblem({ name: 'NotAllowedError' }), 'denied')
  assert.equal(camera.cameraErrorProblem({ name: 'NotFoundError' }), 'no-camera')
  assert.equal(camera.cameraErrorProblem({ name: 'NotReadableError' }), 'in-use')
  assert.equal(camera.cameraErrorProblem(new Error('odd')), 'capture')
})

test('nothing is asked of the browser until start; start gets the camera, opens the session, then sends pictures', async () => {
  const h = harness()
  await settle()
  assert.deepEqual(h.calls, [], 'no permission request before an explicit start')
  await h.cam.start(); await settle()
  assert.deepEqual(h.calls.slice(0, 3), ['request', 'open', 'attach'])
  assert.equal(h.view().status, 'live')
  await h.tick()
  assert.equal(h.view().state.letter, 'A')
})

test('permission denied stops there: no session, no other camera, and a plain problem', async () => {
  const h = harness({ request: () => Promise.reject({ name: 'NotAllowedError' }) })
  await h.cam.start(); await settle()
  assert.deepEqual([h.view().status, h.view().problem], ['failed', 'denied'])
  assert.equal(h.count('open'), 0)
  assert.equal(h.count('frame'), 0)
})

test('an insecure page never asks for the camera', async () => {
  const h = harness({ secure: false })
  await h.cam.start(); await settle()
  assert.deepEqual([h.view().status, h.view().problem], ['failed', 'insecure'])
  assert.equal(h.count('request'), 0)
})

test('a camera granted after leaving is let go straight away', async () => {
  let grant
  const track = fakeTrack()
  const h = harness({ request: () => new Promise((resolve) => { grant = resolve }) })
  const starting = h.cam.start()
  h.cam.stop()
  grant({ getTracks: () => [track] })
  await starting; await settle()
  assert.equal(track.stopped, true)
  assert.equal(h.count('open'), 0)
  assert.equal(h.count('close'), 0, 'no session was ever opened')
  assert.equal(h.view().status, 'idle')
})

test('only one picture is on its way at a time', async () => {
  let reply
  const h = harness({ frames: [() => new Promise((resolve) => { reply = resolve })] })
  await h.cam.start(); await settle()
  await h.tick()
  assert.equal(h.count('frame'), 1)
  assert.equal(h.hasNext(), false, 'the next picture waits for this reply')
  reply(ok({ letter: 'B', error: null })); await settle()
  assert.equal(h.hasNext(), true)
})

test('a failed picture clears the old letter at once and warns after a short while', async () => {
  const failures = Array(camera.frameFailuresBeforeWarning).fill(fail('network'))
  const h = harness({ frames: [ok({ letter: 'A', error: null }), ...failures, ok({ letter: 'C', error: null })] })
  await h.cam.start(); await settle(); await h.tick()
  assert.equal(h.view().state.letter, 'A')
  await h.tick()
  assert.equal(h.view().state, null, 'the letter from before the failure is gone')
  assert.equal(h.view().problem, null, 'one slow reply does not flash an error')
  for (let i = 1; i < camera.frameFailuresBeforeWarning; i++) await h.tick()
  assert.equal(h.view().problem, 'connection')
  await h.tick()
  assert.deepEqual([h.view().problem, h.view().state.letter], [null, 'C'])
})

test('a picture the video could not give also clears the letter', async () => {
  let ready = true
  const h = harness({ grab: () => (ready ? 'jpeg' : null) })
  await h.cam.start(); await settle(); await h.tick()
  ready = false
  await h.tick()
  assert.equal(h.view().state, null)
})

test('an unplugged camera clears the letter, keeps the session for a retry, and a retry reopens it', async () => {
  const h = harness()
  await h.cam.start(); await settle(); await h.tick()
  h.streams[0].tracks[0].unplug()
  assert.deepEqual([h.view().status, h.view().problem, h.view().state], ['failed', 'unplugged', null])
  assert.equal(h.streams[0].tracks[0].stopped, true)
  assert.equal(h.count('close'), 0, 'the open exercise survives')
  assert.equal(h.hasNext(), false)
  await h.cam.start(); await settle()
  assert.equal(h.view().status, 'live')
  assert.equal(h.count('open'), 2, 'opening again is safe')
})

test('the service forgetting the session (404) reopens it', async () => {
  const h = harness({ frames: [fail(404)] })
  await h.cam.start(); await settle(); await h.tick()
  assert.equal(h.count('open'), 2)
  assert.equal(h.view().state, null)
})

test('a session that will not open lets the camera go', async () => {
  const h = harness({ opens: [fail(503)] })
  await h.cam.start(); await settle()
  assert.deepEqual([h.view().status, h.view().problem], ['failed', 'refused'])
  assert.equal(h.streams[0].tracks[0].stopped, true)
  const down = harness({ opens: [fail('network'), fail('network')] })
  await down.cam.start(); await settle()
  assert.equal(down.view().problem, 'service-down')
})

test('leaving lets the camera go, closes the session once, and ignores replies still on their way', async () => {
  let reply
  const h = harness({ frames: [() => new Promise((resolve) => { reply = resolve })] })
  await h.cam.start(); await settle()
  await h.tick()
  assert.equal(typeof reply, 'function', 'a frame request is in flight')
  h.cam.stop()
  h.cam.stop()
  reply(ok({ letter: 'Z', error: null }))
  await settle()
  assert.equal(h.count('close'), 1)
  assert.equal(h.streams[0].tracks[0].stopped, true)
  assert.deepEqual([h.view().status, h.view().state], ['idle', null])
  assert.equal(h.hasNext(), false)
})
