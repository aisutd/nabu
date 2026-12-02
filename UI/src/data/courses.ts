import { fingerspellingLessons, handshapes, lessons } from './lessons'
import type { HandshapeLetter, Lesson, Question } from './lessons'

// A course is a list of lessons with its own saved progress. English keeps its original
// storage key, so nobody's existing progress moves.
export const spokenCourses = ['english', 'spanish', 'french'] as const
export type SpokenCourse = typeof spokenCourses[number]
export type CourseId = SpokenCourse | 'asl'
export const courseIds: readonly CourseId[] = [...spokenCourses, 'asl']
export const courseNames: Record<CourseId, string> = { english: 'English', spanish: 'Spanish', french: 'French', asl: 'ASL' }
export const courseSpeechLanguage: Partial<Record<CourseId, string>> = { english: 'en', spanish: 'es', french: 'fr' }
export const courseProgressKeys: Record<CourseId, string> = {
  english: 'nabu.english-lessons.v1',
  asl: 'nabu.asl-lessons.v1',
  spanish: 'nabu.spanish-lessons.v1',
  french: 'nabu.french-lessons.v1',
}

// The camera-checked fingerspelling lessons, which used to sit in the English units too. Clay
// is keyed by lesson ID, so one someone already finished in English doesn't pay again.
export const fingerspellingLessonIds = fingerspellingLessons.map(({ id }) => id)

export const happyBirthdayLesson: Lesson = {
  id: 'asl-happy-birthday',
  title: 'Sign “Happy birthday”',
  description: 'Sign both words to the camera, in either order.',
  category: 'Sentence signing',
  symbol: 'HB',
  duration: '3 min',
  status: 'ready',
  // The lesson and question IDs are what saved progress is keyed by, so they never change.
  // The exercise ID is the backend check it uses: the catalog's Celebrations birthday greeting.
  questions: [
    { id: 'happy-birthday', kind: 'sentence-signing', exerciseId: 'celebrations-birthday-greeting', phrase: 'Happy birthday', prompt: 'Sign “Happy birthday”.' },
  ],
}

// ---- Watching signs: reference videos ----

// Clips live in UI/public/asl/signs/<sign>.mp4. A sign is listed here only once its clip
// exists and a Deaf or fluent reviewer has approved it, because a learner can't answer
// "what does this sign mean?" without a correct example to watch.
export const reviewedSignVideos: string[] = []

export function signVideoSrc(sign: string): string {
  return `/asl/signs/${sign}.mp4`
}

function signVideosOf(lesson: Pick<Lesson, 'questions'>): string[] {
  return lesson.questions.flatMap((question) => question.kind === 'choice' && question.signVideo ? [question.signVideo] : [])
}

// Draft wording, waiting for review with the clips. Options are shuffled by hand so the
// answer isn't always in the same place; IDs never change, because progress is keyed by them.
const watchRequestsQuestions: Lesson['questions'] = [
  {
    id: 'watch-more', kind: 'choice', signVideo: 'more', prompt: 'Watch the sign. What does it mean?',
    options: [{ id: 'hello', text: 'Hello' }, { id: 'more', text: 'More' }, { id: 'happy', text: 'Happy' }], answer: 'more',
    explanation: 'This sign is MORE. You can use it to ask for more of something.',
  },
  {
    id: 'watch-thank-you', kind: 'choice', signVideo: 'thank_you', prompt: 'Watch the sign. What does it mean?',
    options: [{ id: 'thank-you', text: 'Thank you' }, { id: 'birthday', text: 'Birthday' }, { id: 'more', text: 'More' }], answer: 'thank-you',
    explanation: 'This sign is THANK YOU. Use it after someone helps you.',
  },
  {
    id: 'watch-empty-cup', kind: 'choice', signVideo: 'more',
    prompt: 'Someone holds out an empty cup and signs this. What are they asking for?',
    options: [{ id: 'greeting', text: 'To say hello' }, { id: 'celebration', text: 'To wish you a happy birthday' }, { id: 'refill', text: 'More to drink' }], answer: 'refill',
    explanation: 'They signed MORE, so they’re asking for more to drink.',
  },
]

export const watchRequestsLesson: Lesson = {
  id: 'asl-watch-requests',
  title: 'Watch and choose: requests',
  description: 'Watch a signer and pick what each sign means. No camera needed.',
  category: 'Watching signs',
  symbol: 'WR',
  duration: '2 min',
  // Stays "coming soon" until every clip it uses has been reviewed.
  status: signVideosOf({ questions: watchRequestsQuestions }).every((sign) => reviewedSignVideos.includes(sign)) ? 'ready' : 'coming-soon',
  preview: 'You’ll watch short videos of a signer and choose what each sign means. The videos are being prepared and reviewed.',
  questions: watchRequestsQuestions,
}

// ---- The ASL climb: reading handshapes (multiple choice), then making them (the camera) ----

// Multiple choice uses the written handshape descriptions the fingerspelling lessons already
// show, so it needs no camera and no videos. Options are placed by hand (`answerAt`) so the
// answer isn't always in the same spot.
function withAnswerAt<T>(answer: T, others: [T, T], answerAt: 0 | 1 | 2): T[] {
  const options = [...others]
  options.splice(answerAt, 0, answer)
  return options
}

function letterOfShape(id: string, letter: HandshapeLetter, others: [HandshapeLetter, HandshapeLetter], answerAt: 0 | 1 | 2): Question {
  return {
    id, kind: 'choice', prompt: 'Which letter is this handshape?', context: handshapes[letter], handshapes: [letter],
    options: withAnswerAt(letter, others, answerAt).map((option) => ({ id: option, text: option })), answer: letter,
    explanation: `That handshape is the letter ${letter}.`,
  }
}

function shapeOfLetter(id: string, letter: HandshapeLetter, others: [HandshapeLetter, HandshapeLetter], answerAt: 0 | 1 | 2): Question {
  return {
    id, kind: 'choice', prompt: `How do you make the letter ${letter}?`,
    options: withAnswerAt(letter, others, answerAt).map((option) => ({ id: option, text: handshapes[option], handshape: option })), answer: letter,
    explanation: `${letter}: ${handshapes[letter]}`,
  }
}

function wordOfShapes(id: string, letters: HandshapeLetter[], others: [string, string], answerAt: 0 | 1 | 2): Question {
  const word = letters.join('')
  return {
    id, kind: 'choice', prompt: 'Someone fingerspells these handshapes in order. Which word is it?',
    context: letters.map((letter, index) => `${index + 1}. ${handshapes[letter]}`).join(' '), handshapes: letters,
    options: withAnswerAt(word, others, answerAt).map((option) => ({ id: option, text: option })), answer: word,
    explanation: `The handshapes spell ${letters.join('-')}: ${word}.`,
  }
}

function readingLesson(id: string, title: string, description: string, questions: Question[]): Lesson {
  return { id, title, description, category: 'Handshapes · Multiple choice', symbol: 'Aa', duration: '2 min', status: 'ready', questions }
}

function fingerspelling(id: string): Lesson {
  const lesson = fingerspellingLessons.find((item) => item.id === id)
  if (!lesson) throw new Error(`Missing fingerspelling lesson ${id}`)
  return lesson
}

// One unit per rank, like Spanish and French. In each, the camera lesson comes last: it's the
// harder one, and finishing a rank's last lesson counts the lessons below it as passed.
export const aslUnits = [
  { title: 'First letters', goal: 'Read and make the letters in BAD.', lessons: [
    readingLesson('asl-read-bad', 'Read B, A and D', 'Match written handshapes with their letters.', [
      letterOfShape('shape-b', 'B', ['D', 'U'], 1),
      letterOfShape('shape-a', 'A', ['T', 'E'], 0),
      shapeOfLetter('make-d', 'D', ['B', 'Y'], 2),
    ]),
    fingerspelling('sign-it'),
  ] },
  { title: 'Spell a name', goal: 'Read and spell the name Maya.', lessons: [
    readingLesson('asl-read-maya', 'Read M and Y', 'Tell similar fists apart and read a name.', [
      letterOfShape('shape-m', 'M', ['N', 'T'], 2),
      letterOfShape('shape-y', 'Y', ['U', 'B'], 0),
      wordOfShapes('word-maya', ['M', 'A', 'Y', 'A'], ['MAP', 'DAY'], 1),
    ]),
    fingerspelling('fingerspell-maya'),
  ] },
  { title: 'Ask for something', goal: 'Spell an object you might ask for.', lessons: [
    readingLesson('asl-read-cup', 'Read C, U and P', 'Read the letters in CUP.', [
      letterOfShape('shape-c', 'C', ['D', 'E'], 1),
      letterOfShape('shape-u', 'U', ['B', 'Y'], 2),
      shapeOfLetter('make-p', 'P', ['U', 'D'], 0),
    ]),
    watchRequestsLesson,
    fingerspelling('fingerspell-cup'),
  ] },
  { title: 'Your day', goal: 'Read and spell DAY.', lessons: [
    readingLesson('asl-read-day', 'Read a word: DAY', 'Read a fingerspelled word from its handshapes.', [
      shapeOfLetter('make-y', 'Y', ['U', 'C'], 1),
      wordOfShapes('word-day', ['D', 'A', 'Y'], ['BAD', 'MAP'], 2),
    ]),
    fingerspelling('fingerspell-day'),
  ] },
  { title: 'Find your way', goal: 'Read and spell MAP.', lessons: [
    readingLesson('asl-read-map', 'Read a word: MAP', 'Read a word, then tell M apart from N.', [
      wordOfShapes('word-map', ['M', 'A', 'P'], ['CUP', 'MAYA'], 0),
      shapeOfLetter('make-m', 'M', ['N', 'T'], 1),
      letterOfShape('shape-n', 'N', ['M', 'A'], 2),
    ]),
    fingerspelling('fingerspell-map'),
  ] },
  { title: 'At the café', goal: 'Read and spell TEA.', lessons: [
    readingLesson('asl-read-tea', 'Read T and E', 'Read the last two new letters, then a word.', [
      letterOfShape('shape-t', 'T', ['A', 'M'], 1),
      letterOfShape('shape-e', 'E', ['C', 'A'], 0),
      wordOfShapes('word-tea', ['T', 'E', 'A'], ['DAY', 'CUP'], 2),
    ]),
    fingerspelling('fingerspell-tea'),
  ] },
  { title: 'Celebrate', goal: 'Review every letter, then sign a whole phrase.', lessons: [
    readingLesson('asl-read-review', 'Review every letter', 'Mixed handshape questions from the whole climb.', [
      letterOfShape('review-e', 'E', ['A', 'T'], 2),
      shapeOfLetter('review-p', 'P', ['D', 'U'], 1),
      wordOfShapes('review-bad', ['B', 'A', 'D'], ['DAY', 'TEA'], 0),
      letterOfShape('review-n', 'N', ['M', 'T'], 1),
    ]),
    happyBirthdayLesson,
  ] },
]

const aslLessons: Lesson[] = aslUnits.flatMap((unit) => unit.lessons)

// The words the ASL climb spells and signs, for the "Your words" row.
export const aslWords = ['BAD', 'MAYA', 'CUP', 'DAY', 'MAP', 'TEA', 'Happy birthday']

function greetingsLesson(course: 'spanish' | 'french', language: 'es' | 'fr', phrases: readonly [string, string, string]): Lesson {
  const greetings = [
    { id: 'hello', meaning: 'hello' },
    { id: 'thank-you', meaning: 'thank you' },
    { id: 'goodbye', meaning: 'goodbye' },
  ]
  return {
    id: `${course}-greetings`,
    title: 'Everyday greetings',
    description: `Listen and say hello, thank you, and goodbye in ${courseNames[course]}.`,
    category: 'Pronunciation',
    symbol: language.toUpperCase(),
    duration: '3 min',
    status: 'ready',
    questions: greetings.map(({ id, meaning }, index) => ({
      id,
      kind: 'speaking',
      prompt: `Say ${meaning} in ${courseNames[course]}.`,
      exerciseId: `${language}-${id}`,
      word: phrases[index],
      showReference: false,
    })),
  }
}

const spokenTopics = [
  { id: 'greetings', title: 'Greetings', entries: [
    ['Hello', 'Hola', 'Bonjour'],
    ['Thank you', 'Gracias', 'Merci'],
    ['Goodbye', 'Adiós', 'Au revoir'],
  ] },
  { id: 'introductions', title: 'Introduce yourself', entries: [
    ['My name is Maya', 'Me llamo Maya', 'Je m’appelle Maya'],
    ['How are you?', '¿Cómo estás?', 'Comment vas-tu ?'],
    ['I am fine', 'Estoy bien', 'Je vais bien'],
  ] },
  { id: 'requests', title: 'Make a request', entries: [
    ['I would like some water', 'Quisiera agua', 'Je voudrais de l’eau'],
    ['Can you help me?', '¿Puedes ayudarme?', 'Peux-tu m’aider ?'],
    ['A pen, please', 'Un bolígrafo, por favor', 'Un stylo, s’il vous plaît'],
  ] },
  { id: 'routine', title: 'Talk about your day', entries: [
    ['I get up early', 'Me levanto temprano', 'Je me lève tôt'],
    ['I have breakfast', 'Tomo el desayuno', 'Je prends le petit déjeuner'],
    ['I leave at eight', 'Salgo a las ocho', 'Je pars à huit heures'],
  ] },
  { id: 'directions', title: 'Find your way', entries: [
    ['Where is the station?', '¿Dónde está la estación?', 'Où est la gare ?'],
    ['Go straight ahead', 'Sigue todo recto', 'Va tout droit'],
    ['Turn left', 'Gira a la izquierda', 'Tourne à gauche'],
  ] },
  { id: 'cafe', title: 'Order at a café', entries: [
    ['I would like a coffee', 'Quisiera un café', 'Je voudrais un café'],
    ['How much does it cost?', '¿Cuánto cuesta?', 'Combien ça coûte ?'],
    ['The bill, please', 'La cuenta, por favor', 'L’addition, s’il vous plaît'],
  ] },
  { id: 'conversation', title: 'Keep a conversation going', entries: [
    ['Can you repeat that?', '¿Puedes repetirlo?', 'Peux-tu répéter ?'],
    ['I do not understand', 'No entiendo', 'Je ne comprends pas'],
    ['See you tomorrow', 'Hasta mañana', 'À demain'],
  ] },
] as const

// The speech checker takes any phrase with a language, so these need no server exercise.
function sayPhrasesLesson(course: 'spanish' | 'french', language: 'es' | 'fr', prefix: string, topicTitle: string, entries: { meaning: string; phrase: string }[]): Lesson {
  return {
    id: `${prefix}-say`, title: `${topicTitle} · Say it`, category: 'Pronunciation', symbol: '“”', duration: '3 min', status: 'ready',
    description: `Say each phrase from this unit aloud in ${courseNames[course]}.`,
    questions: entries.map(({ meaning, phrase }, index) => ({
      id: `say-${index}`, kind: 'speaking', prompt: `Say “${meaning}” in ${courseNames[course]}.`, word: phrase, language, showReference: false,
    })),
  }
}

// How many letters each handwriting lesson asks for.
const lettersPerWritingLesson = 3

// Letters to write from a unit's phrases: accented letters first (é, ñ, ç are what's new to an
// English writer), then other lowercase letters, each once, in the order they appear.
function lettersToWrite(phrases: string[]): { letter: string; word: string }[] {
  const found: { letter: string; word: string }[] = []
  for (const word of phrases.flatMap((phrase) => phrase.split(/\s+/))) {
    for (const letter of word.normalize('NFC')) {
      if (/\p{Ll}/u.test(letter) && !found.some((item) => item.letter === letter)) found.push({ letter, word: word.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '') })
    }
  }
  const accented = found.filter(({ letter }) => !/[a-z]/.test(letter))
  const plain = found.filter(({ letter }) => /[a-z]/.test(letter))
  return [...accented, ...plain].slice(0, lettersPerWritingLesson)
}

function writeLettersLesson(course: 'spanish' | 'french', prefix: string, topicTitle: string, phrases: string[]): Lesson {
  return {
    id: `${prefix}-write`, title: `${topicTitle} · Write it`, category: 'Handwriting', symbol: '✎', duration: '3 min', status: 'ready',
    description: `Write letters from this unit’s ${courseNames[course]} phrases and compare each with its reference.`,
    questions: lettersToWrite(phrases).map(({ letter, word }) => ({
      id: `write-${letter}`, kind: 'handwriting', letter, prompt: `Write lowercase “${letter}” as it appears in “${word}”.`,
    })),
  }
}

function spokenUnits(course: 'spanish' | 'french', language: 'es' | 'fr') {
  const column = course === 'spanish' ? 1 : 2
  return spokenTopics.map((topic) => {
    const entries = topic.entries.map((entry) => ({ meaning: entry[0], phrase: entry[column] }))
    const prefix = `${course}-${topic.id}`
    function choice(id: string, prompt: string, target: number, usePhrase: boolean): Lesson['questions'][number] {
      return {
        id, kind: 'choice', prompt, answer: String(target),
        options: (usePhrase ? [2, 0, 1] : [1, 2, 0]).map((index) => ({
          id: String(index), text: usePhrase ? entries[index].phrase : entries[index].meaning,
        })),
        explanation: `“${entries[target].phrase}” means “${entries[target].meaning}”.`,
      }
    }
    const build = entries.filter(({ phrase }) => phrase.trim().split(/\s+/).length > 1).map(({ phrase, meaning }, i) => {
      const words = phrase.replace(/\s+([?!])/g, '$1').split(/\s+/)
      const order = words.map((_, index) => String(index))
      return {
        id: `build-${i}`, kind: 'sentence' as const, prompt: `Put the words in order to say “${meaning}”.`,
        tokens: order.slice().reverse().map((id) => ({ id, text: words[Number(id)] })),
        order, explanation: phrase,
      }
    })
    const unitLessons: Lesson[] = [
      { id: `${prefix}-vocabulary`, title: `${topic.title} · Vocabulary`, category: 'Word meanings', symbol: 'Aa', duration: '2 min', status: 'ready',
        description: 'Match each phrase with its English meaning.',
        questions: entries.map(({ phrase }, index) => choice(`meaning-${index}`, `What does “${phrase}” mean?`, index, false)) },
      { id: `${prefix}-sentences`, title: `${topic.title} · Phrases`, category: 'Sentence practice', symbol: '↔', duration: '2 min', status: 'ready',
        description: 'Choose the phrase you need and put words in order.',
        questions: [...build, choice('phrase', `How do you say “${entries[0].meaning}”?`, 0, true)] },
    ]
    if (topic.id === 'greetings') {
      const [hello, thanks, goodbye] = topic.entries
      const phrases = [hello[column], thanks[column], goodbye[column]] as const
      unitLessons.push(greetingsLesson(course, language, phrases))
    } else {
      unitLessons.push(sayPhrasesLesson(course, language, prefix, topic.title, entries))
    }
    unitLessons.push(writeLettersLesson(course, prefix, topic.title, entries.map(({ phrase }) => phrase)))
    unitLessons.push({
      id: `${prefix}-check`, title: `${topic.title} · Checkpoint`, category: 'Review', symbol: '✓', duration: '2 min', status: 'ready',
      description: 'Review the phrases from this unit and complete the rank.',
      questions: entries.map(({ meaning }, index) => choice(`review-${index}`, `Which phrase means “${meaning}”?`, index, true)),
    })
    return { title: topic.title, goal: `Use everyday ${courseNames[course]} phrases.`, lessons: unitLessons }
  })
}

export const extraSpokenUnits = {
  spanish: spokenUnits('spanish', 'es'),
  french: spokenUnits('french', 'fr'),
}

const lessonsByCourse: Record<CourseId, Lesson[]> = {
  english: lessons,
  asl: aslLessons,
  spanish: extraSpokenUnits.spanish.flatMap((unit) => unit.lessons),
  french: extraSpokenUnits.french.flatMap((unit) => unit.lessons),
}

export function courseLessons(course: CourseId): Lesson[] {
  return lessonsByCourse[course]
}

export function isCourseId(value: unknown): value is CourseId {
  return courseIds.some((course) => course === value)
}

// English lesson links keep their existing addresses. All course lists have explicit URLs.
export function courseLessonHref(course: CourseId, lessonId: string): string {
  if (!lessonId) return `#/lesson/${course}`
  return course === 'english' ? `#/lesson/${lessonId}` : `#/lesson/${course}/${lessonId}`
}

export function parseLessonRoute(afterLesson: string): { course: CourseId | null; lessonId: string } {
  const [routeCourse, ...rest] = afterLesson.split('/')
  if (isCourseId(routeCourse)) return { course: routeCourse, lessonId: rest.join('/') }
  return { course: afterLesson ? 'english' : null, lessonId: afterLesson }
}

// Watching needs no camera and no ASL service: only the reviewed clips in the app itself.
export type AslActivity = 'fingerspelling' | 'sentence' | 'watching'

export function aslActivityOf(lesson: Lesson): AslActivity {
  if (lesson.questions.some((question) => question.kind === 'sentence-signing')) return 'sentence'
  return signVideosOf(lesson).length > 0 ? 'watching' : 'fingerspelling'
}

// What this visit has learned about the ASL camera activities. A reply from the ASL
// service proves only that the server is up; "works" needs real evidence: a recognized
// letter for fingerspelling, a started draft for sentence practice.
export type AslAvailability = {
  service: 'unknown' | 'up' | 'down'
  fingerspellingWorks: boolean
  sentence: 'unknown' | 'works' | 'unavailable'
}

export const unknownAslAvailability: AslAvailability = { service: 'unknown', fingerspellingWorks: false, sentence: 'unknown' }

// A proxy sits in front of the ASL service (Vite while developing, the web server in Docker).
// When it can't reach the service it replies 502 or 504 itself, so those mean "no answer from
// the ASL service", not "the service answered with an error".
const proxyCouldNotReach = [502, 504]

export function isProxyNoAnswer(status: number): boolean {
  return proxyCouldNotReach.includes(status)
}

export type ActivityStatus = { usable: 'yes' | 'unknown' | 'no'; label: string }

export function activityStatus(activity: AslActivity, known: AslAvailability): ActivityStatus {
  if (activity === 'watching') return { usable: 'yes', label: 'Available · no camera needed' }
  if (known.service === 'down') return { usable: 'no', label: 'Not available: the ASL service isn’t running' }
  if (activity === 'fingerspelling') {
    return known.fingerspellingWorks ? { usable: 'yes', label: 'Available' } : { usable: 'unknown', label: 'Checks when you start' }
  }
  if (known.sentence === 'unavailable') return { usable: 'no', label: 'Not available right now' }
  if (known.sentence === 'works') return { usable: 'yes', label: 'Available' }
  return { usable: 'unknown', label: 'Checks when you start' }
}

// A lesson still waiting for content can't be started, whatever the service says.
export function lessonStatus(lesson: Lesson, known: AslAvailability): ActivityStatus {
  if (lesson.status === 'coming-soon') return { usable: 'no', label: 'Coming soon: videos are being reviewed' }
  return activityStatus(aslActivityOf(lesson), known)
}
