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
  vm.runInNewContext(code, { exports, require: () => ({}) }, { filename: file })
  return exports
}
const live = load('live_sentence.ts')
const signing = load('sentence_signing.ts')

const reply = {
  text: 'My mother drink apple juice',
  labels: ['my', 'mother', 'drink', 'apple', 'juice'],
  alternatives: ['My father drink apple juice'],
  grid: [[{ label: 'my', score: 0.95 }], [{ label: 'sour', score: 0.53 }, { label: 'mother', score: 0.47 }]],
  language_model: true,
  recent_attempts: [],
}

test('a sentence reply is read with its alternatives and guesses', () => {
  const sentence = live.parseLiveSentence(reply)
  assert.equal(sentence.text, 'My mother drink apple juice')
  assert.deepEqual(sentence.alternatives, ['My father drink apple juice'])
  assert.equal(sentence.grid[1][1].label, 'mother')
  assert.equal(sentence.languageModel, true)
})

test('a service without the language model says so', () => {
  assert.equal(live.parseLiveSentence({ ...reply, language_model: false }).languageModel, false)
})

test('broken guesses are dropped and a non-sentence reply is ignored', () => {
  const sentence = live.parseLiveSentence({ ...reply, grid: [[{ label: 'my', score: 'high' }, { label: 'me', score: 0.4 }], 'nonsense'] })
  assert.equal(JSON.stringify(sentence.grid.map((column) => column.map((guess) => guess.label))), '[["me"],[]]')
  assert.equal(live.parseLiveSentence({ detail: 'Not Found' }), null)
  assert.equal(live.parseLiveSentence(null), null)
})

test('labels read as words and scores as percentages', () => {
  assert.equal(live.wordText('thank_you'), 'THANK YOU')
  assert.equal(live.percent(0.476), '48%')
})

test('a close fingerspelling suggests the prompted word', () => {
  const spelling = signing.readSpelling({ primary: 'NABR', did_you_mean: 'NABU' })
  assert.equal(spelling.primary, 'NABR')
  assert.equal(spelling.didYouMean, 'NABU')
  assert.equal(signing.spellingHint(spelling), 'We read NABR. Did you mean NABU?')
  assert.equal(signing.spellingHint(signing.readSpelling({ primary: 'NABU', did_you_mean: null })), 'We read NABU.')
})

test('older servers without a spelling field show no hint', () => {
  assert.equal(signing.readSpelling(undefined), null)
  assert.equal(signing.readSpelling({ primary: 7 }), null)
  assert.equal(signing.spellingHint(null), '')
  assert.equal(signing.spellingHint(signing.readSpelling({ primary: '', did_you_mean: null })), '')
})
