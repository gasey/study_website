import '../styles/flagship-modules.css'
import CuratedVocabulary from '../components/CuratedVocabulary'
import { ZoomableFigure } from '../components/ZoomableFigure'
import { SunburstHeroCard } from '../components/flagship/FlagshipPrimitives'
import { learnerExplanation } from '../lib/answerStatus'
import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { getAccountSession } from '../lib/api'
import { reviewSession } from '../lib/review'
import { legacyRevisionLink } from '../lib/consolidation'
import { scopeLink } from '../lib/examScope'
import {
  SourceQuestionContext,
  SourceQuestionText,
} from '../components/SourceQuestionText'
import { AnswerOptions, AnswerLayoutControl } from '../components/AnswerLayout'
import {
  fetchDictionaryEntry,
  fetchVocabularyTrial,
  vocabularyRequest,
  type DictionaryEntry,
  type TrialResponse,
  type VocabularyCard,
  type VocabularyDecks,
  type VocabularyOverview,
  type VocabularyResult,
} from '../lib/vocabulary'

const stageLabel = (n: number) =>
  n >= 6
    ? 'Graduated'
    : n >= 5
      ? 'Retaining'
      : n >= 3
        ? 'Strengthening'
        : n >= 1
          ? 'Learning'
          : 'Getting started'

const dateLabel = (s: string) =>
  new Date(s).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  }) + ' IST'

const DECK_BADGES: Record<string, string> = {
  udc: 'UDC',
  ldc: 'LDC',
  'group-b-non-gazetted': 'Group B · NG',
  'group-b-gazetted': 'Group B · Gaz',
  'combined-prelims': 'MCS Prelims',
  assistant: 'Assistant',
  'assistant-udc-combined': 'Asst & UDC',
  cgsle: 'CGSLE',
  'junior-engineer': 'JE',
  'excise-departmental-inspector': 'Excise',
  stenographer: 'Steno',
  'combined-non-gazetted': 'Combined NG',
}

type DeckCategory = 'all' | 'idioms' | 'ows' | 'contextual' | 'formal'

const DECK_CATEGORIES: { id: DeckCategory; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'idioms', label: 'Idioms' },
  { id: 'ows', label: 'One-Word' },
  { id: 'contextual', label: 'Contextual' },
  { id: 'formal', label: 'Synonyms & Contrasts' },
]

function deckBadge(collectionId?: string | null): string {
  if (!collectionId) return 'English'
  return DECK_BADGES[collectionId] || collectionId.replace(/-/g, ' ').slice(0, 14).toUpperCase()
}

function deckCategory(label: string): Exclude<DeckCategory, 'all'> {
  const s = label.toLowerCase()
  if (s.includes('idiom')) return 'idioms'
  if (s.includes('one-word')) return 'ows'
  if (s.includes('contextual') || s.includes('confusable') || s.includes('cloze') || s.includes('word choice'))
    return 'contextual'
  return 'formal'
}

export default function Vocabulary({ embedded = false }: { embedded?: boolean }) {
  const [params] = useSearchParams()
  return params.get('curated_deck') ? (
    <CuratedVocabulary embedded={embedded} />
  ) : (
    <BankVocabulary embedded={embedded} />
  )
}

function GuestTrialPanel() {
  const [trial, setTrial] = useState<TrialResponse | null>(null)
  const [idx, setIdx] = useState(0)
  const [mode, setMode] = useState<'recognition' | 'cloze'>('recognition')
  const [picks, setPicks] = useState<Record<string, number>>({})
  const [cat, setCat] = useState<DeckCategory>('all')
  const [showAllDecks, setShowAllDecks] = useState(false)

  useEffect(() => {
    let live = true
    fetchVocabularyTrial()
      .then((res) => {
        if (live) setTrial(res)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [])

  if (!trial || !trial.items.length) {
    return (
      <section className="mt-5 rounded-2xl border border-hairline bg-card p-5">
        <h2 className="font-display text-lg font-bold">A review plan that follows you</h2>
        <p className="mt-1.5 text-sm text-secondary">
          Sign in free to save your word ladder and spaced-review schedule across devices.
        </p>
        <div className="mt-4 flex flex-wrap gap-2.5">
          <Link
            to="/login?next=/vocabulary"
            className="inline-flex h-10 items-center rounded-full bg-indigo-600 px-5 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            Log in
          </Link>
          <Link
            to="/join?next=/vocabulary"
            className="inline-flex h-10 items-center rounded-full border border-hairline px-5 text-sm font-semibold"
          >
            Create free account
          </Link>
        </div>
      </section>
    )
  }

  const card = trial.items[idx] || trial.items[0]
  const key = `${card.id}:${mode}`
  const chosen = picks[key]
  const answered = chosen !== undefined
  const prompt = mode === 'recognition' ? card.prompt : card.cloze_prompt
  const options = mode === 'recognition' ? card.options : card.cloze_options
  const rightIdx = mode === 'recognition' ? card.answer_index : card.cloze_answer_index
  const answeredTotal = trial.items.filter(
    (c) => picks[`${c.id}:recognition`] !== undefined || picks[`${c.id}:cloze`] !== undefined,
  ).length

  const filteredDecks =
    cat === 'all' ? trial.decks : trial.decks.filter((d) => deckCategory(d.label) === cat)
  const visibleDecks = showAllDecks || cat !== 'all' ? filteredDecks : filteredDecks.slice(0, 8)

  function playAudio(url?: string | null) {
    if (!url) return
    try {
      void new Audio(url).play()
    } catch {
      /* ignore */
    }
  }

  return (
    <section className="mt-4 space-y-4" aria-label="Guest 5-word trial">
      <div className="rounded-2xl border border-indigo-500/25 bg-card p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="rounded-full bg-indigo-600 px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-white">
              Sample {idx + 1}/{trial.items.length}
            </span>
            <span className="truncate font-mono text-xs text-muted">{card.deck_title}</span>
          </div>
          <div className="inline-flex items-center gap-1 rounded-full border border-hairline bg-paper p-0.5">
            {(['recognition', 'cloze'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={
                  'rounded-full px-3 py-1 text-xs font-semibold transition ' +
                  (mode === m
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-secondary hover:text-ink')
                }
              >
                {m === 'recognition' ? 'Meaning' : 'Usage Cloze'}
              </button>
            ))}
          </div>
        </div>

        <h2 className="mt-3 font-display text-lg font-bold leading-snug text-ink sm:text-xl">
          {prompt}
        </h2>

        <div className="mt-3.5 grid gap-2 sm:grid-cols-2">
          {options.map((opt, oi) => {
            const isRight = answered && oi === rightIdx
            const isWrong = answered && chosen === oi && oi !== rightIdx
            return (
              <button
                key={oi}
                type="button"
                disabled={answered}
                onClick={() => setPicks((prev) => ({ ...prev, [key]: oi }))}
                className={
                  'flex min-h-11 items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left text-sm leading-snug transition ' +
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
                  {String.fromCharCode(65 + oi)}
                </span>
                <span className="flex-1">{opt}</span>
              </button>
            )
          })}
        </div>

        {answered && (
          <div className="mt-3 rounded-xl border border-hairline bg-paper p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-baseline gap-2">
                <strong className="font-display text-base text-ink">{card.word}</strong>
                {card.dictionary?.phonetic && (
                  <span className="font-mono text-muted">{card.dictionary.phonetic}</span>
                )}
              </div>
              {card.dictionary?.audio_url && (
                <button
                  type="button"
                  onClick={() => playAudio(card.dictionary?.audio_url)}
                  className="inline-flex h-7 items-center rounded-full border border-hairline bg-card px-2.5 font-mono text-[11px] font-semibold text-ink hover:border-indigo-500"
                >
                  🔊 Listen
                </button>
              )}
            </div>
            <p className="mt-1 text-sm text-ink/90">{card.meaning}</p>
            <p className="mt-1 text-secondary">
              <strong className="text-ink">Usage:</strong> {card.usage}
            </p>
            {card.dictionary && card.dictionary.synonyms.length > 0 && (
              <p className="mt-1 text-secondary">
                <strong className="text-ink">Synonyms:</strong>{' '}
                {card.dictionary.synonyms.slice(0, 5).join(', ')}
              </p>
            )}
          </div>
        )}

        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2.5 border-t border-hairline pt-3">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={idx === 0}
              onClick={() => setIdx((i) => Math.max(0, i - 1))}
              className="h-8 rounded-full border border-hairline bg-paper px-3 text-xs font-semibold disabled:opacity-40"
            >
              ← Prev
            </button>
            <button
              type="button"
              onClick={() => setIdx((i) => (i + 1) % trial.items.length)}
              className="h-8 rounded-full bg-ink px-3.5 text-xs font-semibold text-paper"
            >
              {idx + 1 < trial.items.length ? 'Next word →' : 'Loop sample'}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-muted">
              {answeredTotal}/{trial.items.length} tried
            </span>
            <Link
              to="/login?next=/vocabulary"
              className="inline-flex h-8 items-center rounded-full bg-indigo-600 px-3.5 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              Sign in to save SRS →
            </Link>
          </div>
        </div>
      </div>

      {trial.decks.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-baseline gap-2">
              <h3 className="font-display text-base font-bold text-ink">
                Reviewed English Decks ({trial.decks.length})
              </h3>
              <span className="font-mono text-[11px] text-muted">
                {trial.decks.reduce((s, x) => s + x.words, 0)} words
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {DECK_CATEGORIES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCat(c.id)}
                  className={
                    'rounded-full px-2.5 py-1 text-[11px] font-semibold transition ' +
                    (cat === c.id
                      ? 'bg-indigo-600 text-white'
                      : 'border border-hairline bg-card text-secondary hover:text-ink')
                  }
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {visibleDecks.map((d) => (
              <Link
                key={d.deck_id}
                to={'/login?next=' + encodeURIComponent('/vocabulary?curated_deck=' + d.deck_id)}
                className="group flex flex-col justify-between rounded-xl border border-hairline bg-card p-3.5 transition hover:border-indigo-500/60"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-full bg-indigo-500/10 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                      {deckBadge(d.collection_id)}
                    </span>
                    <span className="font-mono text-[11px] text-muted">{d.words}w</span>
                  </div>
                  <h4 className="mt-1.5 line-clamp-2 font-display text-sm font-bold leading-snug text-ink group-hover:text-indigo-600 dark:group-hover:text-indigo-300">
                    {d.label}
                  </h4>
                </div>
                <span className="mt-2 font-mono text-[11px] font-semibold text-link">
                  Meaning &amp; Cloze →
                </span>
              </Link>
            ))}
          </div>

          {cat === 'all' && filteredDecks.length > 8 && (
            <div className="text-center">
              <button
                type="button"
                onClick={() => setShowAllDecks((v) => !v)}
                className="h-8 rounded-full border border-hairline bg-card px-4 text-xs font-semibold text-secondary hover:border-ink hover:text-ink"
              >
                {showAllDecks ? 'Show fewer decks' : `Show all ${filteredDecks.length} decks`}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

const QUICK_LOOKUP_WORDS = ['ubiquitous', 'obdurate', 'ephemeral', 'a blessing in disguise']

function DictionaryLookupCard() {
  const [query, setQuery] = useState('')
  const [entry, setEntry] = useState<DictionaryEntry | null>(null)
  const [searching, setSearching] = useState(false)
  const [notFound, setNotFound] = useState(false)

  async function runLookup(word: string) {
    const w = word.trim()
    if (!w) return
    setQuery(w)
    setSearching(true)
    setNotFound(false)
    try {
      const res = await fetchDictionaryEntry(w)
      setEntry(res)
      if (!res) setNotFound(true)
    } finally {
      setSearching(false)
    }
  }

  async function onSearch(e: React.FormEvent) {
    e.preventDefault()
    await runLookup(query)
  }

  function playAudio() {
    if (!entry?.audio_url) return
    try {
      void new Audio(entry.audio_url).play()
    } catch {
      /* ignore */
    }
  }

  return (
    <section className="fm-card flex flex-col justify-between gap-2.5" aria-label="English dictionary lookup">
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="fm-card-kicker">Lexical Desk · 5,650+ Terms</span>
          <span className="font-mono text-[10px] text-muted">Instant DB</span>
        </div>
        <h2 className="fm-card-title mt-0.5">Word &amp; Idiom Lookup</h2>

        <form onSubmit={(e) => void onSearch(e)} className="mt-2.5 flex items-center gap-1.5">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Word or idiom…"
            aria-label="Look up an English word or idiom"
            className="h-9 min-w-0 flex-1 rounded-xl border border-hairline bg-paper px-3 text-sm text-ink focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={searching || !query.trim()}
            className="h-9 shrink-0 rounded-xl bg-indigo-600 px-3.5 text-xs font-bold text-white transition hover:bg-indigo-700 disabled:opacity-40"
          >
            {searching ? '…' : 'Look up'}
          </button>
        </form>

        <div className="mt-2 flex flex-wrap items-center gap-1">
          {QUICK_LOOKUP_WORDS.map((w) => (
            <button
              key={w}
              type="button"
              onClick={() => void runLookup(w)}
              className="rounded-full border border-hairline bg-paper px-2 py-0.5 text-[11px] text-secondary transition hover:border-indigo-500/60 hover:text-ink"
            >
              {w}
            </button>
          ))}
        </div>

        {notFound && (
          <p className="mt-2 text-xs text-secondary">
            No entry for “{query.trim()}”. Try the base form.
          </p>
        )}

        {entry && (
          <div className="mt-2.5 rounded-xl border border-hairline bg-paper p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <strong className="font-display text-sm text-ink">{entry.headword}</strong>
                {entry.part_of_speech && (
                  <span className="rounded-full border border-hairline bg-card px-1.5 py-0.5 font-mono text-[10px] text-secondary">
                    {entry.part_of_speech}
                  </span>
                )}
                {entry.phonetic && (
                  <span className="font-mono text-[11px] text-muted">{entry.phonetic}</span>
                )}
              </div>
              {entry.audio_url && (
                <button
                  type="button"
                  onClick={playAudio}
                  className="inline-flex h-6 items-center rounded-full border border-hairline bg-card px-2 font-mono text-[10px] font-semibold text-ink hover:border-indigo-500"
                >
                  🔊 Listen
                </button>
              )}
            </div>
            {entry.definitions[0] && (
              <p className="mt-1 leading-snug text-ink/90">
                {entry.definitions[0].definition}
              </p>
            )}
            {entry.examples[0] && (
              <p className="mt-1 italic text-secondary">“{entry.examples[0]}”</p>
            )}
            {entry.synonyms.length > 0 && (
              <p className="mt-1 text-secondary">
                <strong className="text-ink">Syn:</strong>{' '}
                {entry.synonyms.slice(0, 5).join(', ')}
              </p>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-2 text-[11px] text-muted">
        <span>SRS Ladder · 1d → 3d → 7d → 16d → 35d</span>
        <Link to="/subjects/english?view=practice" className="font-semibold text-link hover:underline">
          English Bank →
        </Link>
      </div>
    </section>
  )
}

function BankVocabulary({ embedded = false }: { embedded?: boolean }) {
  const [params, setParams] = useSearchParams()
  const [restored, setRestored] = useState(false)
  const deck = params.get('deck') || ''
  const [decks, setDecks] = useState<VocabularyDecks | null>(null)
  const [user, setUser] = useState('')
  const [auth, setAuth] = useState<'loading' | 'guest' | 'ready'>('loading')
  const [card, setCard] = useState<VocabularyCard | null>(null)
  const [overview, setOverview] = useState<VocabularyOverview | null>(null)
  const [selected, setSelected] = useState<number | null>(null)
  const [result, setResult] = useState<VocabularyResult | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(false)
  const [completed, setCompleted] = useState(0)
  const [finished, setFinished] = useState(false)
  const [deckCat, setDeckCat] = useState<DeckCategory>('all')
  const [showAllDecks, setShowAllDecks] = useState(false)
  const epoch = useRef(0)
  const generation = useRef(0)
  const answering = useRef(false)

  useEffect(() => {
    let active = true
    async function sync() {
      const run = ++epoch.current
      ++generation.current
      setUser('')
      setAuth('loading')
      setLoading(false)
      setRestored(false)
      setCard(null)
      setResult(null)
      setSelected(null)
      setOverview(null)
      setDecks(null)
      setError('')
      setCompleted(0)
      setFinished(false)
      setBusy(false)
      answering.current = false
      try {
        const session = await getAccountSession()
        if (!active || run !== epoch.current) return
        if (!session.authenticated) {
          setAuth('guest')
          return
        }
        const who = await reviewSession(true)
        if (!active || run !== epoch.current) return
        setUser(who.user_id)
        setAuth('ready')
      } catch (e) {
        if (active && run === epoch.current) {
          setError((e as Error).message)
          setAuth('guest')
        }
      }
    }
    void sync()
    window.addEventListener('ism-auth-change', sync)
    window.addEventListener('ism-auth-expired', sync)
    return () => {
      active = false
      ++epoch.current
      ++generation.current
      window.removeEventListener('ism-auth-change', sync)
      window.removeEventListener('ism-auth-expired', sync)
    }
  }, [])

  async function load(resume = true) {
    if (!user) return
    const run = ++generation.current
    const owner = epoch.current
    setLoading(true)
    setError('')
    setCard(null)
    setResult(null)
    setSelected(null)
    try {
      const next = await vocabularyRequest<{
        card: VocabularyCard | null
        result?: VocabularyResult
        restored?: boolean
      }>('/card', user, {
        resume_id: resume ? params.get('review') : null,
        question_id: params.get('question_id'),
        deck_id: deck || null,
      })
      const summary = await vocabularyRequest<VocabularyOverview>(
        '/overview' + (deck ? '?deck_id=' + encodeURIComponent(deck) : ''),
        user,
      )
      const choices = await vocabularyRequest<VocabularyDecks>('/decks', user)
      if (run !== generation.current || owner !== epoch.current) return
      setDecks(choices)
      setOverview(summary)
      setCard(next.card)
      setResult(next.result || null)
      setRestored(!!next.restored)
      setParams(
        (p) => {
          if (next.card) p.set('review', next.card.id)
          else p.delete('review')
          if (!next.card || next.card.question_id === p.get('question_id')) p.delete('question_id')
          return p
        },
        { replace: true, preventScrollReset: true },
      )
    } catch (e) {
      if (run === generation.current && owner === epoch.current) setError((e as Error).message)
    } finally {
      if (run === generation.current && owner === epoch.current) setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    return () => {
      ++generation.current
    }
  }, [user, deck])

  async function answer(action: 'answer' | 'reveal' | 'defer', choice = selected) {
    if (!card || answering.current || (action === 'answer' && choice === null)) return
    answering.current = true
    const owner = epoch.current
    const run = generation.current
    const cid = card.id
    setBusy(true)
    setError('')
    try {
      const saved = await vocabularyRequest<VocabularyResult>('/cards/' + cid + '/answer', user, {
        action,
        chosen_index: action === 'answer' ? choice : null,
      })
      if (owner !== epoch.current || run !== generation.current) return
      setResult(saved)
      setRestored(false)
      setCompleted((n) => n + 1)
      void vocabularyRequest<VocabularyOverview>(
        '/overview' + (deck ? '?deck_id=' + encodeURIComponent(deck) : ''),
        user,
      )
        .then((x) => {
          if (owner === epoch.current && run === generation.current) setOverview(x)
        })
        .catch(() => {})
      void vocabularyRequest<VocabularyDecks>('/decks', user)
        .then((x) => {
          if (owner === epoch.current && run === generation.current) setDecks(x)
        })
        .catch(() => {})
      window.dispatchEvent(new Event('ism-progress-change'))
    } catch (e) {
      if (owner === epoch.current) setError((e as Error).message)
    } finally {
      if (owner === epoch.current) {
        setBusy(false)
        answering.current = false
      }
    }
  }

  function openCuratedDeck(did: string) {
    ++generation.current
    setParams(
      (old) => {
        const p = new URLSearchParams(old)
        for (const k of ['review', 'question_id', 'return_to', 'deck', 'word_review', 'word_card'])
          p.delete(k)
        p.set('curated_deck', did)
        return p
      },
      { replace: true, preventScrollReset: false },
    )
  }

  const revisionReturn = params.get('return_to')
  const firstCuratedId = decks?.curated_items?.[0]?.id
  const allCurated = decks?.curated_items || []
  const filteredCurated =
    deckCat === 'all' ? allCurated : allCurated.filter((d) => deckCategory(d.label) === deckCat)
  const visibleCurated =
    showAllDecks || deckCat !== 'all' ? filteredCurated : filteredCurated.slice(0, 8)

  return (
    <div className={embedded ? 'mt-4' : 'mx-auto max-w-6xl px-4 pb-20 pt-5 sm:px-6'}>
      {revisionReturn && /^rev_[a-f0-9]+$/.test(revisionReturn) && (
        <Link
          to={legacyRevisionLink(revisionReturn)}
          className="mb-3 inline-flex h-9 items-center rounded-full border border-hairline px-3.5 text-xs font-semibold text-link"
        >
          ← Return to saved session
        </Link>
      )}

      {!embedded && (
        <div className="fm-top-strip">
          <SunburstHeroCard
            badge="Vocabulary V2 · Word-First SRS"
            title="English Vocabulary Builder"
            subtitle="Master high-yield idioms, one-word substitutions & contextual English across MPSC exams — with shared word ladders and audio dictionary cards."
            accent="#4f46e5"
            backgroundImage="/images/discover/guides.webp"
            metrics={[
              {
                value: String(decks?.curated_known_total ?? 0),
                label: 'Words Retained',
              },
              {
                value: String(allCurated.length || 20),
                label: 'Word Decks',
              },
              {
                value: overview ? String(overview.due) : '—',
                label: 'Due Reviews',
              },
              {
                value: overview ? String(overview.eligible) : '3,665',
                label: 'Exam MCQs',
              },
            ]}
            primaryCta={
              firstCuratedId
                ? {
                    label: 'Start Word Deck →',
                    onClick: () => openCuratedDeck(firstCuratedId),
                  }
                : {
                    label: 'Saved Review Queue →',
                    to: '/revise?item_type=vocab',
                  }
            }
            secondaryCta={{
              label: 'Saved Review Set',
              to: '/revise?item_type=vocab',
            }}
          />

          <DictionaryLookupCard />
        </div>
      )}

      {auth === 'loading' && (
        <p role="status" className="mt-5 text-sm text-secondary">
          Loading your vocabulary workspace…
        </p>
      )}

      {auth === 'guest' && <GuestTrialPanel />}

      {/* Curated Word-First Decks Showcase */}
      {auth === 'ready' && !!allCurated.length && (
        <section aria-label="Curated English word decks" className="mt-5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-baseline gap-2">
              <h2 className="font-display text-lg font-bold text-ink">
                Reviewed Exam Word Decks ({allCurated.length})
              </h2>
              <span className="font-mono text-[11px] text-muted">
                {decks?.curated_known_total || 0} retained · shared SRS ladder
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {DECK_CATEGORIES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setDeckCat(c.id)}
                  className={
                    'rounded-full px-2.5 py-1 text-[11px] font-semibold transition ' +
                    (deckCat === c.id
                      ? 'bg-indigo-600 text-white'
                      : 'border border-hairline bg-card text-secondary hover:text-ink')
                  }
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {visibleCurated.map((d) => {
              const p = d.eligible_words ? Math.round((d.attempted / d.eligible_words) * 100) : 0
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => openCuratedDeck(d.id)}
                  className="group flex flex-col justify-between rounded-xl border border-hairline bg-card p-3.5 text-left transition hover:-translate-y-0.5 hover:border-indigo-500/60"
                >
                  <div>
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="rounded-full bg-indigo-500/10 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                        {deckBadge(d.collection_id)}
                      </span>
                      <span className="font-mono text-[10px] text-muted">
                        {d.attempted}/{d.eligible_words}w{d.due ? ` · ${d.due} due` : ''}
                      </span>
                    </div>
                    <h3 className="mt-1.5 line-clamp-2 font-display text-sm font-bold leading-snug text-ink group-hover:text-indigo-600 dark:group-hover:text-indigo-300">
                      {d.label}
                    </h3>
                  </div>
                  <div className="mt-2.5">
                    <div className="h-1 overflow-hidden rounded-full bg-hairline">
                      <div
                        className="h-full rounded-full bg-indigo-600"
                        style={{ width: `${p}%` }}
                      />
                    </div>
                    <div className="mt-1.5 flex items-center justify-between font-mono text-[11px]">
                      <span className="text-muted">{d.known} retained</span>
                      <span className="font-semibold text-link">Practise →</span>
                    </div>
                  </div>
                </button>
              )
            })}
          </div>

          {deckCat === 'all' && filteredCurated.length > 8 && (
            <div className="mt-3 text-center">
              <button
                type="button"
                onClick={() => setShowAllDecks((v) => !v)}
                className="h-8 rounded-full border border-hairline bg-card px-4 text-xs font-semibold text-secondary hover:border-ink hover:text-ink"
              >
                {showAllDecks ? 'Show fewer decks' : `Show all ${filteredCurated.length} decks`}
              </button>
            </div>
          )}
        </section>
      )}

      {/* Past-Paper Subtopic Decks & Active Question Card */}
      {auth === 'ready' && decks && (
        <section
          aria-label="Past-paper vocabulary decks"
          className="mt-5 rounded-2xl border border-hairline bg-card p-4 shadow-sm"
        >
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-baseline gap-2">
              <h2 className="font-display text-lg font-bold text-ink">
                Past-Paper Vocabulary MCQs
              </h2>
              <span className="font-mono text-[11px] text-muted">
                {overview?.eligible ?? '—'} eligible
              </span>
            </div>

            <select
              id="vocabulary-deck"
              aria-label="Choose past-paper subtopic deck"
              value={deck}
              disabled={busy || loading}
              className="h-9 w-full truncate rounded-xl border border-hairline bg-paper px-3 text-xs font-semibold text-ink sm:w-auto sm:max-w-[260px]"
              onChange={(event) => {
                ++generation.current
                setCard(null)
                setResult(null)
                setSelected(null)
                setOverview(null)
                setError('')
                setCompleted(0)
                setFinished(false)
                const value = event.target.value
                setParams(
                  (old) => {
                    const p = new URLSearchParams(old)
                    for (const key of ['review', 'question_id', 'return_to']) p.delete(key)
                    if (value.startsWith('curated:')) {
                      p.set('curated_deck', value.slice(8))
                      p.delete('deck')
                      p.delete('word_review')
                      p.delete('word_card')
                    } else if (value) p.set('deck', value)
                    else p.delete('deck')
                    return p
                  },
                  { replace: true, preventScrollReset: true },
                )
              }}
            >
              <option value="">All subtopics ({overview?.eligible ?? '—'})</option>
              {decks.items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label} · {item.eligible} Qs
                </option>
              ))}
              {!!allCurated.length && (
                <optgroup label="Reviewed word decks">
                  {allCurated.map((item) => (
                    <option key={item.id} value={'curated:' + item.id}>
                      ★ {item.label} ({item.eligible_words})
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>

          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {decks.items.map((item) => (
              <button
                key={item.id}
                type="button"
                disabled={busy || loading}
                onClick={() => {
                  ++generation.current
                  setCard(null)
                  setResult(null)
                  setSelected(null)
                  setOverview(null)
                  setError('')
                  setCompleted(0)
                  setFinished(false)
                  setParams(
                    (old) => {
                      const p = new URLSearchParams(old)
                      for (const key of ['review', 'question_id', 'return_to']) p.delete(key)
                      if (deck === item.id) p.delete('deck')
                      else p.set('deck', item.id)
                      return p
                    },
                    { replace: true, preventScrollReset: true },
                  )
                }}
                className={
                  'rounded-full border px-3 py-1 text-xs font-semibold transition ' +
                  (deck === item.id
                    ? 'border-indigo-600 bg-indigo-600 text-white'
                    : 'border-hairline bg-paper text-ink hover:border-indigo-500/60')
                }
              >
                {item.label} ({item.attempted}/{item.eligible}
                {item.due ? ` · ${item.due} due` : ''})
              </button>
            ))}
          </div>
        </section>
      )}

      {error && (
        <p role="alert" className="mt-5 rounded-xl bg-mypick-soft p-4 text-sm text-mypick">
          {error}
          {user && (
            <button onClick={() => void load()} disabled={busy} className="ml-3 underline">
              Reload review
            </button>
          )}
        </p>
      )}

      {loading && (
        <p role="status" className="mt-5 rounded-2xl border border-hairline bg-card p-6 text-sm text-secondary">
          Preparing your next vocabulary question…
        </p>
      )}

      {card && !loading && !finished && (
        <section className="mt-4 rounded-2xl border border-hairline bg-card p-4 shadow-sm sm:p-5">
          <div className="mb-3 flex flex-wrap justify-between gap-2 font-mono text-[11px] text-muted">
            <span>{(card.started ?? card.seen > 0) ? stageLabel(card.stage) : 'New question'}</span>
            <span>
              {restored ? 'Saved feedback restored' : `${completed} completed · 10-card session`}
            </span>
          </div>
          <SourceQuestionContext
            direction={card.question.direction}
            passage={card.question.passage}
          />
          <h2 className="font-display text-base font-bold leading-snug text-ink sm:text-lg">
            <SourceQuestionText text={card.question.question_markup || card.question.question} />
          </h2>
          {card.question.figure_image_url && (
            <ZoomableFigure
              src={card.question.figure_image_url}
              alt="Figure from the source question"
              className="my-3 block max-w-2xl overflow-hidden rounded-xl border border-hairline bg-paper"
            />
          )}
          <AnswerLayoutControl />
          <AnswerOptions>
            {card.question.options.map((option, i) => (
              <button
                key={i}
                aria-pressed={selected === i}
                disabled={busy || !!result}
                onClick={() => {
                  if (answering.current) return
                  setSelected(i)
                  void answer('answer', i)
                }}
                className={
                  'flex min-h-11 items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left text-sm leading-snug transition ' +
                  (result?.answer_text === option
                    ? 'border-correct bg-correct-soft font-semibold'
                    : selected === i
                      ? 'border-indigo-600 bg-indigo-500/10'
                      : 'border-hairline bg-paper hover:border-indigo-500/70')
                }
              >
                <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-indigo-500/10 font-mono text-[11px] font-bold text-indigo-700 dark:text-indigo-300">
                  {String.fromCharCode(65 + i)}
                </span>
                <SourceQuestionText text={card.question.options_markup?.[i] || option} />
              </button>
            ))}
          </AnswerOptions>

          {!result ? (
            <div className="mt-5 flex flex-wrap gap-2">
              <button
                disabled={busy}
                onClick={() => void answer('reveal')}
                className="min-h-10 rounded-full border border-hairline bg-paper px-4 text-xs font-semibold"
              >
                I don’t know · show answer
              </button>
              <button
                disabled={busy}
                onClick={() => void answer('defer')}
                className="min-h-10 px-3 text-xs text-muted underline"
              >
                Skip for now
              </button>
            </div>
          ) : (
            <div className="mt-5">
              <div
                role="status"
                className={
                  'rounded-xl p-4 text-sm ' +
                  (result.correct ? 'bg-correct-soft' : 'bg-[#F7EAD0] dark:bg-amber-500/15')
                }
              >
                <strong>
                  {result.correct
                    ? 'Correct.'
                    : result.outcome === 'defer'
                      ? 'Deferred, without a wrong answer.'
                      : result.outcome === 'reveal'
                        ? 'A chance to learn this one.'
                        : 'Not quite.'}
                </strong>
                {result.answer_text && (
                  <p className="mt-1">
                    Answer: <SourceQuestionText text={result.answer_text} />
                  </p>
                )}
                {result.explanation && (
                  <p className="mt-2">
                    <SourceQuestionText text={learnerExplanation(result.explanation)} />
                  </p>
                )}
                <p className="mt-3 text-xs text-secondary">
                  {result.graduated || !result.next_due ? (
                    'Graduated from your shared review queue. Your answer history is saved.'
                  ) : (
                    <>
                      Next review: <time dateTime={result.next_due}>{dateLabel(result.next_due)}</time>{' '}
                      · in your shared review queue.
                    </>
                  )}
                </p>
              </div>
              <button
                onClick={() => {
                  if (completed >= 10) setFinished(true)
                  else void load(false)
                }}
                className="mt-4 min-h-11 rounded-full bg-ink px-6 text-sm font-semibold text-paper"
              >
                {completed >= 10 ? 'Finish session' : 'Next review →'}
              </button>
            </div>
          )}

          <div className="mt-5 flex flex-wrap gap-4 border-t border-hairline pt-3.5 text-xs">
            <Link to={scopeLink('/bank/' + card.question_id)} className="text-link underline">
              Question, source &amp; discussion
            </Link>
            {card.question.source_pdf_url && (
              <a
                href={
                  card.question.source_pdf_url +
                  (card.question.page ? '#page=' + card.question.page : '')
                }
                target="_blank"
                rel="noreferrer"
                className="text-link underline"
              >
                Original source PDF ↗
              </a>
            )}
          </div>
        </section>
      )}

      {auth === 'ready' && !loading && !error && (!card || finished) && (
        <section className="mt-5 rounded-2xl border border-hairline bg-card p-6">
          <h2 className="font-display text-xl font-bold">
            {finished ? 'Session complete' : 'Past-paper queue clear for today'}
          </h2>
          <p className="mt-1.5 text-sm text-secondary">
            {finished
              ? `${completed} reviews saved. Your next dates are already planned.`
              : overview?.eligible
                ? 'No more past-paper vocabulary reviews are due right now — jump into any Reviewed Exam Word Deck above to keep learning new words!'
                : 'No verified vocabulary questions are currently eligible in this focus.'}
          </p>
          {overview?.next_due && (
            <p className="mt-2 text-xs text-secondary">
              Next scheduled past-paper review: {dateLabel(overview.next_due)}
            </p>
          )}
          <div className="mt-4 flex flex-wrap gap-2.5">
            {firstCuratedId && (
              <button
                type="button"
                onClick={() => openCuratedDeck(firstCuratedId)}
                className="h-9 rounded-full bg-indigo-600 px-4 text-xs font-bold text-white hover:bg-indigo-700"
              >
                Practise Reviewed Word Decks →
              </button>
            )}
            <button
              onClick={() => {
                setCompleted(0)
                setFinished(false)
                void load(false)
              }}
              className="min-h-10 rounded-full border border-hairline px-4 text-xs font-semibold"
            >
              {finished ? 'Continue due reviews' : 'Refresh review plan'}
            </button>
          </div>
        </section>
      )}
    </div>
  )
}
