import { useState } from 'react'

const greetings = [
  { text: 'Hola', language: 'Spanish', lang: 'es' },
  { text: 'Bonjour', language: 'French', lang: 'fr' },
  { text: 'こんにちは', language: 'Japanese', lang: 'ja' },
  { text: '你好', language: 'Mandarin', lang: 'zh' },
  { text: '안녕하세요', language: 'Korean', lang: 'ko' },
  { text: 'مرحبا', language: 'Arabic', lang: 'ar' },
  { text: 'नमस्ते', language: 'Hindi', lang: 'hi' },
  { text: 'שלום', language: 'Hebrew', lang: 'he' },
  { text: 'Hallo', language: 'German', lang: 'de' },
  { text: 'Ciao', language: 'Italian', lang: 'it' },
]

// Sits at the end of the Home page, not pinned to the screen: pinned, it covered 18% of a
// phone screen and hid the Continue learning button.
export default function GreetingStrip({ className }: { className: string }) {
  const [paused, setPaused] = useState(false)
  return (
    <footer aria-label="Greetings around the world" data-paused={paused} className={`greeting-strip mt-auto min-w-0 overflow-hidden border-t bg-secondary py-6 ${className}`}>
      <div className="mb-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 px-4">
        <h2 className="text-center font-sans text-xs font-extrabold tracking-[0.2em] text-muted-foreground uppercase">Say hello in every script</h2>
        <button type="button" onClick={() => setPaused(!paused)} className="greeting-toggle min-h-11 rounded-lg border bg-card px-3 text-xs font-bold hover:bg-background">
          {paused ? 'Play greetings' : 'Pause greetings'}
        </button>
      </div>
      <div className="greeting-window overflow-hidden">
        <div className="greeting-track flex w-max">
          {[0, 1].map((copy) => (
            <ul key={copy} aria-hidden={copy === 1 ? true : undefined} className="greeting-group flex shrink-0 items-center gap-3 pr-3">
              {greetings.map(({ text, language, lang }) => (
                <li key={lang} className="greeting-card flex min-h-16 shrink-0 items-center gap-3 whitespace-nowrap rounded-xl border-2 bg-card px-5 py-3 shadow-card">
                  <span lang={lang} dir="auto" className="font-heading text-2xl font-medium">{text}</span>
                  <span className="text-xs font-bold text-muted-foreground">{language}</span>
                </li>
              ))}
            </ul>
          ))}
        </div>
      </div>
    </footer>
  )
}
