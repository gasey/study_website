import { useEffect, useState } from 'react'
import type { CuratedWordCard } from '../lib/materials'
import { fetchDictionaryEntry, type DictionaryEntry } from '../lib/vocabulary'

export default function VocabularyCardRead({
  card,
  dictionary: initialDictionary,
}: {
  card: CuratedWordCard
  dictionary?: DictionaryEntry | null
}) {
  const [dict, setDict] = useState<DictionaryEntry | null>(initialDictionary ?? null)

  useEffect(() => {
    let live = true
    if (initialDictionary) {
      setDict(initialDictionary)
      return
    }
    if (!card.word?.trim()) return
    fetchDictionaryEntry(card.word)
      .then((entry) => {
        if (live && entry) setDict(entry)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [card.word, initialDictionary])

  function playAudio() {
    if (!dict?.audio_url) return
    try {
      const audio = new Audio(dict.audio_url)
      void audio.play()
    } catch {
      /* ignore autoplay restrictions */
    }
  }

  return (
    <section
      aria-label="Editorial vocabulary card"
      className="rounded-xl border border-hairline bg-paper p-3.5 sm:p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="rounded-full bg-indigo-500/10 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
            English Word
          </span>
          {dict?.part_of_speech && (
            <span className="rounded-full border border-hairline bg-card px-2 py-0.5 font-mono text-[10px] text-secondary">
              {dict.part_of_speech}
            </span>
          )}
          {dict?.phonetic && (
            <span className="font-mono text-xs text-muted">{dict.phonetic}</span>
          )}
        </div>
        {dict?.audio_url && (
          <button
            type="button"
            onClick={playAudio}
            className="inline-flex h-7 items-center gap-1 rounded-full border border-hairline bg-card px-2.5 font-mono text-[11px] font-semibold text-ink transition hover:border-indigo-500"
          >
            🔊 Listen
          </button>
        )}
      </div>

      <h3 className="mt-2 whitespace-pre-wrap font-display text-lg font-bold text-ink sm:text-xl">
        {card.word || 'Word not entered'}
      </h3>
      <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-ink/90">
        {card.meaning || 'Meaning not entered'}
      </p>
      <p className="mt-2.5 rounded-lg border border-hairline bg-card px-3 py-2 whitespace-pre-wrap text-xs leading-relaxed text-secondary">
        <strong className="text-ink">Usage: </strong>
        {card.usage || 'Add a usage example.'}
      </p>

      {dict && (dict.synonyms.length > 0 || dict.antonyms.length > 0) && (
        <div className="mt-2.5 flex flex-wrap gap-2.5 text-[11px]">
          {dict.synonyms.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="font-mono font-bold text-emerald-700 dark:text-emerald-300">
                Syn:
              </span>
              {dict.synonyms.slice(0, 5).map((s) => (
                <span
                  key={s}
                  className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-ink"
                >
                  {s}
                </span>
              ))}
            </div>
          )}
          {dict.antonyms.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="font-mono font-bold text-rose-700 dark:text-rose-300">
                Ant:
              </span>
              {dict.antonyms.slice(0, 4).map((a) => (
                <span
                  key={a}
                  className="rounded-full border border-rose-500/25 bg-rose-500/10 px-2 py-0.5 text-ink"
                >
                  {a}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      <p className="mt-2.5 whitespace-pre-wrap text-[11px] text-muted">
        <strong>Source:</strong> {card.source_note || 'Not entered'}
      </p>

      <details className="mt-2.5 border-t border-hairline pt-2.5">
        <summary className="cursor-pointer py-0.5 text-xs font-semibold text-secondary hover:text-ink">
          Dictionary senses &amp; practice prompts
        </summary>
        {dict && dict.definitions.length > 0 && (
          <div className="mt-2 space-y-1 rounded-lg border border-hairline bg-card p-2.5 text-xs">
            <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-muted">
              Dictionary Reference ({dict.source_apis.join(' · ')})
            </div>
            {dict.definitions.slice(0, 3).map((d, i) => (
              <div key={i} className="leading-snug text-secondary">
                <strong className="text-ink">{d.part_of_speech}:</strong> {d.definition}
                {d.example && <em className="block text-muted">“{d.example}”</em>}
              </div>
            ))}
          </div>
        )}
        <p className="mt-2 text-xs font-semibold text-ink">
          Recall: Which meaning matches “{card.word}”?
        </p>
        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-secondary">
          {card.recognition_options.map((x, i) => (
            <li key={i} className="whitespace-pre-wrap">
              {x}
            </li>
          ))}
        </ul>
        <p className="mt-2 whitespace-pre-wrap text-xs font-semibold text-ink">
          Cloze: {card.cloze_sentence.replace('{{word}}', '_____')}
        </p>
        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-secondary">
          {card.cloze_options.map((x, i) => (
            <li key={i} className="whitespace-pre-wrap">
              {x}
            </li>
          ))}
        </ul>
      </details>
    </section>
  )
}
