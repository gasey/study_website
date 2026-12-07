import { Link } from 'react-router-dom'
import type { CuratedWordCard } from '../lib/materials'
import type { CuratedResult, DictionaryEntry } from '../lib/vocabulary'
import VocabularyCardRead from './VocabularyCardRead'

export const wordModeLabel: Record<string, string> = {
  recognition: 'Meaning Recall',
  cloze: 'Usage Cloze',
  'mizo-to-english': 'Mizo → English',
  'english-to-mizo': 'English → Mizo',
}

type Feedback = {
  correct: boolean | null
  answer_text?: string | null
  answer_index?: number | null
  card?: CuratedWordCard | null
  dictionary?: DictionaryEntry | null
  next_due?: string | null
  graduated?: boolean
  outcome?: string
}

export default function CuratedWordQuestion({
  prompt,
  options,
  meta,
  result,
  pick,
  disabled,
  onPick,
  onReveal,
}: {
  prompt: string
  options: (string | null)[]
  meta: {
    deck_id: string
    deck_title: string
    mode?: string
    source_changed?: boolean
    revealed_result?: CuratedResult | null
    practice_enabled?: boolean
  }
  result?: Feedback | null
  pick?: number | null
  disabled?: boolean
  onPick: (index: number) => void
  onReveal: () => void
}) {
  const feedback = result || meta.revealed_result
  const locked = disabled || !!feedback || meta.source_changed || meta.practice_enabled === false

  return (
    <article
      aria-label="Reviewed word practice"
      className="mt-3.5 min-w-0 rounded-2xl border border-hairline bg-card p-4 shadow-sm sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="rounded-full bg-indigo-500/10 px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
          {wordModeLabel[meta.mode || 'recognition'] || 'Word Practice'}
        </span>
        <span className="truncate font-mono text-[11px] text-muted">{meta.deck_title}</span>
      </div>

      {meta.practice_enabled === false && (
        <p role="status" className="mt-2.5 text-xs text-secondary">
          Word-card practice is temporarily paused. Saved grades and bank reviews remain available.
        </p>
      )}
      {meta.source_changed && (
        <p role="alert" className="mt-2.5 text-xs text-secondary">
          The reviewed card has changed. Skip this saved prompt to load the current version.
        </p>
      )}

      <h3 className="mt-3 whitespace-pre-wrap break-words font-display text-lg font-bold leading-snug text-ink sm:text-xl">
        {prompt}
      </h3>

      <div role="group" aria-label="Word choices" className="mt-3.5 grid gap-2 sm:grid-cols-2">
        {options.map((value, i) => {
          const isRight = feedback?.answer_index === i
          const isWrong = Boolean(feedback && pick === i && !feedback.correct)
          return (
            <button
              key={i}
              type="button"
              disabled={locked}
              aria-pressed={pick === i}
              onClick={() => onPick(i)}
              className={
                'flex min-h-11 min-w-0 items-center gap-2.5 whitespace-pre-wrap break-words rounded-xl border px-3 py-2.5 text-left text-sm leading-snug transition disabled:cursor-default ' +
                (isRight
                  ? 'border-emerald-600 bg-correct-soft font-semibold text-ink'
                  : isWrong
                    ? 'border-rose-600 bg-wrong-soft text-ink'
                    : 'border-hairline bg-paper hover:border-indigo-500/70')
              }
            >
              <span
                className={
                  'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md font-mono text-[11px] font-bold ' +
                  (isRight
                    ? 'bg-emerald-600 text-white'
                    : isWrong
                      ? 'bg-rose-600 text-white'
                      : 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300')
                }
              >
                {String.fromCharCode(65 + i)}
              </span>
              <span className="flex-1">{value}</span>
            </button>
          )
        })}
      </div>

      {!feedback && (
        <button
          type="button"
          disabled={disabled || meta.source_changed || meta.practice_enabled === false}
          onClick={onReveal}
          className="mt-3 inline-flex h-9 items-center rounded-full border border-hairline bg-paper px-3.5 text-xs font-semibold text-secondary transition hover:border-ink hover:text-ink"
        >
          I don’t know · show word card
        </button>
      )}

      {feedback && (
        <div
          role="status"
          className={
            'mt-3.5 rounded-xl border p-3.5 text-sm ' +
            (feedback.correct === true
              ? 'border-emerald-500/35 bg-correct-soft'
              : 'border-hairline bg-paper')
          }
        >
          <strong>
            {feedback.correct === true
              ? '✓ Correct — ladder updated.'
              : feedback.correct === false
                ? '✕ Not quite — scheduled for Box 1 review.'
                : feedback.outcome === 'defer'
                  ? 'Skipped for now.'
                  : 'Word card revealed.'}
          </strong>
          {feedback.answer_text && (
            <p className="mt-1.5 whitespace-pre-wrap break-words">
              Answer: <strong>{feedback.answer_text}</strong>
            </p>
          )}
          {feedback.graduated ? (
            <p className="mt-1.5 text-xs text-secondary">
              Graduated from your shared lexeme review queue.
            </p>
          ) : feedback.next_due ? (
            <p className="mt-1.5 text-xs text-secondary">
              Next review:{' '}
              {new Date(feedback.next_due).toLocaleString('en-IN', {
                timeZone: 'Asia/Kolkata',
                dateStyle: 'medium',
                timeStyle: 'short',
              })}{' '}
              IST
            </p>
          ) : null}
        </div>
      )}

      {feedback?.card && (
        <div className="mt-4">
          <VocabularyCardRead card={feedback.card} dictionary={feedback.dictionary} />
        </div>
      )}

      <Link
        to={'/materials/' + encodeURIComponent(meta.deck_id)}
        className="mt-4 inline-flex min-h-10 items-center text-xs font-bold text-link underline"
      >
        Browse full reviewed word deck →
      </Link>
    </article>
  )
}
