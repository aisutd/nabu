// The live sentence from the ASL service (GET /asl-api/exercises/sentence): each signed word's
// top guesses, and the sentence a language model picked from them. Kept free of React so the
// reading rules can be tested without a browser.

export type Guess = { label: string; score: number }
export type LiveSentence = {
  text: string
  // The chosen word for each signed position, in the same order as grid.
  labels: string[]
  // Other sentences that were too close to call, such as MOTHER versus FATHER.
  alternatives: string[]
  grid: Guess[][]
  // False when the service has no language model and simply uses the camera's top guess.
  languageModel: boolean
}

export const emptySentence: LiveSentence = { text: '', labels: [], alternatives: [], grid: [], languageModel: true }

// Polled less often than the camera state, because each reply runs the language model.
export const sentencePollMs = 700

function isGuess(value: unknown): value is Guess {
  const guess = value as Guess
  return Boolean(guess) && typeof guess.label === 'string' && typeof guess.score === 'number' && Number.isFinite(guess.score)
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

// Returns null for a reply that isn't a sentence at all, so the card can keep its last view.
export function parseLiveSentence(value: unknown): LiveSentence | null {
  const reply = value as Record<string, unknown> | null
  if (!reply || typeof reply.text !== 'string' || !Array.isArray(reply.grid)) return null
  const grid = reply.grid.map((column) => (Array.isArray(column) ? column.filter(isGuess) : []))
  return {
    text: reply.text,
    labels: strings(reply.labels),
    alternatives: strings(reply.alternatives),
    grid,
    languageModel: reply.language_model !== false,
  }
}

// Sign labels use underscores (thank_you); people read words.
export function wordText(label: string): string {
  return label.replaceAll('_', ' ').toUpperCase()
}

export function percent(score: number): string {
  return `${Math.round(score * 100)}%`
}
