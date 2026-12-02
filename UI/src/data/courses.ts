import { lessons } from './lessons'
import type { Lesson } from './lessons'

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

// The ASL course reuses the English curriculum's fingerspelling lessons (same content,
// separate progress). Clay is keyed by lesson ID, so a shared lesson pays once.
export const fingerspellingLessonIds = ['sign-it', 'fingerspell-maya', 'fingerspell-cup', 'fingerspell-day', 'fingerspell-map', 'fingerspell-tea']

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

const aslLessons: Lesson[] = [
  ...fingerspellingLessonIds.flatMap((id) => lessons.find((lesson) => lesson.id === id) ?? []),
  happyBirthdayLesson,
  watchRequestsLesson,
]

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
    }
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

type RunState = { completed: boolean } | undefined

// ASL's next lesson: one already started comes first, then the first not started. An
// activity known to be unavailable right now is passed over when another unfinished one
// exists; if none does, the first unfinished one is still offered so nothing disappears.
export function nextAslLesson(progress: Record<string, RunState>, isUnavailable: (lesson: Lesson) => boolean): Lesson | undefined {
  const ready = aslLessons.filter((lesson) => lesson.status === 'ready')
  const started = ready.filter((lesson) => progress[lesson.id] && !progress[lesson.id]?.completed)
  const notStarted = ready.filter((lesson) => !progress[lesson.id])
  const unfinished = [...started, ...notStarted]
  return unfinished.find((lesson) => !isUnavailable(lesson)) ?? unfinished[0]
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

// Continue for ASL: an activity known to be unavailable is passed over when another exists.
export function nextAvailableAslLesson(progress: Record<string, RunState>, known: AslAvailability): Lesson | undefined {
  return nextAslLesson(progress, (lesson) => lessonStatus(lesson, known).usable === 'no')
}

// A lesson still waiting for content can't be started, whatever the service says.
export function lessonStatus(lesson: Lesson, known: AslAvailability): ActivityStatus {
  if (lesson.status === 'coming-soon') return { usable: 'no', label: 'Coming soon: videos are being reviewed' }
  return activityStatus(aslActivityOf(lesson), known)
}
