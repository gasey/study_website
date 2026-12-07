import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { getAccountSession } from '../lib/api'
import { reviewSession } from '../lib/review'
import {
  vocabularyRequest,
  type CuratedCard,
  type CuratedMode,
  type CuratedResult,
  type VocabularyDecks,
} from '../lib/vocabulary'
import CuratedWordQuestion, { wordModeLabel } from './CuratedWordQuestion'

const B =
  'min-h-11 rounded-full border border-hairline bg-card px-4 py-2 text-sm font-bold transition hover:border-ink disabled:opacity-40'

export default function CuratedVocabulary({ embedded = false }: { embedded?: boolean }) {
  const [params, setParams] = useSearchParams()
  const deck = params.get('curated_deck') || ''
  const resume = params.get('word_review') || ''
  const cardId = params.get('word_card') || ''
  const scope = params.get('exam_scope') || ''
  const requested = params.get('word_mode') || 'recognition'
  const mode = (
    Object.prototype.hasOwnProperty.call(wordModeLabel, requested) ? requested : 'recognition'
  ) as CuratedMode

  const [user, setUser] = useState('')
  const [auth, setAuth] = useState<'loading' | 'guest' | 'ready'>('loading')
  const [data, setData] = useState<VocabularyDecks | null>(null)
  const [card, setCard] = useState<CuratedCard | null>(null)
  const [result, setResult] = useState<CuratedResult | null>(null)
  const [pick, setPick] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [retry, setRetry] = useState(0)
  const [authRetry, setAuthRetry] = useState(0)
  const epoch = useRef(0)
  const generation = useRef(0)
  const answering = useRef(false)

  useEffect(() => {
    let live = true
    function clear() {
      epoch.current++
      generation.current++
      answering.current = false
      setUser('')
      setData(null)
      setCard(null)
      setResult(null)
      setPick(null)
      setBusy(false)
      setLoading(false)
    }
    async function sync() {
      clear()
      setAuth('loading')
      setError('')
      const run = epoch.current
      try {
        const session = await getAccountSession()
        if (!live || run !== epoch.current) return
        if (!session.authenticated) {
          setAuth('guest')
          return
        }
        const who = await reviewSession(true)
        if (live && run === epoch.current) {
          setUser(who.user_id)
          setAuth('ready')
        }
      } catch (e) {
        if (live && run === epoch.current) {
          setError((e as Error).message)
          setAuth('guest')
        }
      }
    }
    const expired = () => {
      clear()
      setAuth('guest')
      setError('Your session expired. Sign in to continue your word reviews.')
    }
    void sync()
    window.addEventListener('ism-auth-change', sync)
    window.addEventListener('ism-auth-expired', expired)
    return () => {
      live = false
      epoch.current++
      generation.current++
      window.removeEventListener('ism-auth-change', sync)
      window.removeEventListener('ism-auth-expired', expired)
    }
  }, [authRetry])

  useEffect(() => {
    const refresh = () => {
      generation.current++
      setData(null)
      setCard(null)
      setResult(null)
      setRetry((n) => n + 1)
    }
    window.addEventListener('ism-community-change', refresh)
    return () => window.removeEventListener('ism-community-change', refresh)
  }, [])

  useEffect(() => {
    if (!user) return
    let live = true
    const run = ++generation.current
    const owner = epoch.current
    setCard(null)
    setResult(null)
    setPick(null)
    setError('')
    setMessage('')
    setLoading(true)
    answering.current = false

    async function load() {
      try {
        const catalog = await vocabularyRequest<VocabularyDecks>('/decks', user)
        if (!live || run !== generation.current || owner !== epoch.current) return
        setData(catalog)
        const found = catalog.curated_items?.find((x) => x.id === deck)
        if (!found) {
          setMessage('This reviewed word deck is not available in your current exam scope.')
          return
        }
        if (!found.modes.includes(mode)) {
          setMessage('Choose a practice mode provided by this reviewed deck.')
          return
        }
        if (catalog.curated_practice_enabled === false) {
          setMessage('Word practice is temporarily paused. You can still read available reviewed decks.')
          return
        }
        const value = await vocabularyRequest<{
          card: CuratedCard | null
          result?: CuratedResult
          message?: string
        }>('/curated/card', user, {
          deck_id: deck,
          mode,
          ...(resume ? { resume_id: resume } : {}),
          ...(cardId ? { card_id: cardId } : {}),
        })
        if (!live || run !== generation.current || owner !== epoch.current) return
        setCard(value.card)
        setResult(value.result || null)
        setPick(null)
        setMessage(value.message || '')
        if (value.card && resume !== value.card.id) {
          setParams(
            (old) => {
              const next = new URLSearchParams(old)
              next.set('word_review', value.card!.id)
              return next
            },
            { replace: true, preventScrollReset: true },
          )
        }
      } catch (e) {
        if (live && run === generation.current && owner === epoch.current) {
          setCard(null)
          setResult(null)
          setData(null)
          setError((e as Error).message)
        }
      } finally {
        if (live && run === generation.current && owner === epoch.current) setLoading(false)
      }
    }
    void load()
    return () => {
      live = false
      generation.current++
    }
  }, [user, deck, mode, resume, cardId, scope, retry])

  const renderEpoch = epoch.current
  const renderGeneration = generation.current

  async function answer(action: 'answer' | 'reveal' | 'defer', index: number | null = null) {
    if (
      !card ||
      busy ||
      answering.current ||
      renderEpoch !== epoch.current ||
      renderGeneration !== generation.current
    )
      return
    answering.current = true
    setBusy(true)
    setError('')
    const owner = epoch.current
    const run = generation.current
    try {
      const saved = await vocabularyRequest<CuratedResult>(
        '/curated/cards/' + card.id + '/answer',
        user,
        { action, chosen_index: index },
      )
      if (owner !== epoch.current || run !== generation.current) return
      setResult(saved)
      setPick(index)
      const catalog = await vocabularyRequest<VocabularyDecks>('/decks', user)
      if (owner === epoch.current && run === generation.current) {
        setData(catalog)
        window.dispatchEvent(new Event('ism-progress-change'))
      }
    } catch (e) {
      if (owner === epoch.current && run === generation.current) {
        setCard(null)
        setResult(null)
        setData(null)
        setError((e as Error).message)
      }
    } finally {
      if (owner === epoch.current && run === generation.current) {
        answering.current = false
        setBusy(false)
      }
    }
  }

  function choose(value: string) {
    generation.current++
    setCard(null)
    setResult(null)
    setData(null)
    setParams(
      (old) => {
        const next = new URLSearchParams(old)
        for (const key of ['word_review', 'word_card', 'review', 'deck']) next.delete(key)
        if (value.startsWith('curated:')) next.set('curated_deck', value.slice(8))
        else {
          next.delete('curated_deck')
          next.delete('word_mode')
          if (value) next.set('deck', value)
        }
        return next
      },
      { replace: true, preventScrollReset: true },
    )
  }

  const selected = data?.curated_items?.find((x) => x.id === deck)
  const englishModes = (selected?.modes || ['recognition', 'cloze']).filter(
    (m) => m === 'recognition' || m === 'cloze',
  )
  const pct = selected?.eligible_words
    ? Math.round((selected.attempted / selected.eligible_words) * 100)
    : 0

  return (
    <section
      aria-label="Curated vocabulary practice"
      className={embedded ? 'mt-5' : 'mx-auto max-w-4xl px-4 pb-24 pt-6 sm:px-6'}
    >
      {!embedded && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => choose('')}
            className="font-mono text-xs font-semibold text-link hover:underline"
          >
            ← All Vocabulary Decks
          </button>
          <span className="font-mono text-xs text-muted">Word-First Spaced Repetition</span>
        </div>
      )}

      {auth === 'loading' && (
        <p role="status" className="mt-4 text-sm text-secondary">
          Checking your word practice account…
        </p>
      )}
      {auth === 'guest' && (
        <div className="mt-4 rounded-2xl border border-hairline bg-card p-6">
          <h2 className="font-display text-xl font-bold">Sign in to practise full word decks</h2>
          <p className="mt-1.5 text-sm text-secondary">
            Save your word ladder across UDC, LDC &amp; Prelims decks, or try the 5-word sample on
            the main Vocabulary studio.
          </p>
          <div className="mt-4 flex flex-wrap gap-2.5">
            <Link
              to={'/login?next=' + encodeURIComponent('/vocabulary?' + params.toString())}
              className="inline-flex min-h-10 items-center rounded-full bg-ink px-5 text-sm font-semibold text-paper"
            >
              Sign in →
            </Link>
            <button type="button" onClick={() => choose('')} className={B}>
              Try 5-word guest sample
            </button>
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="mt-4 rounded-2xl border border-hairline bg-card p-4 text-sm">
          <p>{error}</p>
          <button className={B + ' mt-3'} onClick={() => setAuthRetry((n) => n + 1)}>
            Reload word practice
          </button>
        </div>
      )}

      {auth === 'ready' && (
        <>
          <section className="rounded-2xl border border-hairline bg-card p-4 shadow-sm">
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                  Curated English Deck
                </span>
                <h1 className="truncate font-display text-lg font-bold text-ink sm:text-xl">
                  {selected?.label || 'Reviewed Word Decks'}
                </h1>
              </div>

              <select
                id="curated-deck"
                aria-label="Switch vocabulary deck"
                disabled={busy || loading}
                value={'curated:' + deck}
                onChange={(e) => choose(e.target.value)}
                className="h-9 w-full truncate rounded-xl border border-hairline bg-paper px-3 text-xs font-semibold text-ink sm:w-auto sm:max-w-[270px]"
              >
                <option value="">← All Vocabulary Studio</option>
                {data?.curated_items?.map((x) => (
                  <option key={x.id} value={'curated:' + x.id}>
                    ★ {x.label} ({x.eligible_words})
                  </option>
                ))}
                {data?.items.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label} · Past-paper MCQs
                  </option>
                ))}
              </select>
            </div>

            {selected && (
              <>
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="flex items-baseline justify-between rounded-xl border border-hairline bg-paper px-3 py-1.5 sm:block">
                    <div className="font-display text-base font-bold text-ink">
                      {selected.attempted}/{selected.eligible_words}
                    </div>
                    <div className="text-[11px] text-secondary">checked</div>
                  </div>
                  <div className="flex items-baseline justify-between rounded-xl border border-hairline bg-paper px-3 py-1.5 sm:block">
                    <div className="font-display text-base font-bold text-emerald-700 dark:text-emerald-300">
                      {selected.known}
                    </div>
                    <div className="text-[11px] text-secondary">retained</div>
                  </div>
                  <div className="flex items-baseline justify-between rounded-xl border border-hairline bg-paper px-3 py-1.5 sm:block">
                    <div className="font-display text-base font-bold text-ink">{selected.due}</div>
                    <div className="text-[11px] text-secondary">due today</div>
                  </div>
                  <div className="flex items-baseline justify-between rounded-xl border border-hairline bg-paper px-3 py-1.5 sm:block">
                    <div className="font-display text-base font-bold text-indigo-700 dark:text-indigo-300">
                      {selected.daily_new_target || 15}/day
                    </div>
                    <div className="text-[11px] text-secondary">new cap</div>
                  </div>
                </div>

                <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-hairline">
                  <div
                    className="h-full rounded-full bg-indigo-600 transition-all duration-300"
                    style={{ width: `${pct}%` }}
                  />
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1 rounded-full border border-hairline bg-paper p-0.5" role="group" aria-label="Practice mode">
                    {englishModes.map((m) => (
                      <button
                        key={m}
                        type="button"
                        disabled={busy || loading}
                        onClick={() =>
                          setParams(
                            (old) => {
                              const next = new URLSearchParams(old)
                              next.set('word_mode', m)
                              next.delete('word_review')
                              next.delete('word_card')
                              return next
                            },
                            { replace: true, preventScrollReset: true },
                          )
                        }
                        className={
                          'rounded-full px-3 py-1 text-xs font-semibold transition ' +
                          (mode === m
                            ? 'bg-indigo-600 text-white shadow-sm'
                            : 'text-secondary hover:text-ink')
                        }
                      >
                        {wordModeLabel[m]}
                      </button>
                    ))}
                  </div>
                  <Link
                    className="font-mono text-xs font-semibold text-link hover:underline"
                    to={'/revise?' + new URLSearchParams({ item_type: 'vocab', word_deck: deck })}
                  >
                    Saved review set →
                  </Link>
                </div>
              </>
            )}
          </section>

          {loading && (
            <p role="status" className="mt-4 text-sm text-secondary">
              Loading your next word card…
            </p>
          )}
          {message && !loading && (
            <div role="status" className="mt-4 rounded-2xl border border-hairline bg-card p-5 text-sm text-secondary">
              {message}
            </div>
          )}

          {card && (
            <>
              <CuratedWordQuestion
                prompt={card.prompt}
                options={card.options}
                meta={{ deck_id: card.deck_id, deck_title: card.deck_title, mode: card.mode }}
                result={result}
                pick={pick}
                disabled={busy || loading}
                onPick={(i) => void answer('answer', i)}
                onReveal={() => void answer('reveal')}
              />
              <div className="mt-4 flex flex-wrap gap-2.5">
                {result ? (
                  <button
                    type="button"
                    className="min-h-11 rounded-full bg-ink px-6 text-sm font-semibold text-paper hover:opacity-90 disabled:opacity-40"
                    disabled={busy}
                    onClick={() =>
                      setParams(
                        (old) => {
                          const next = new URLSearchParams(old)
                          next.delete('word_review')
                          next.delete('word_card')
                          return next
                        },
                        { replace: true, preventScrollReset: true },
                      )
                    }
                  >
                    Next word →
                  </button>
                ) : (
                  <button
                    type="button"
                    className={B}
                    disabled={busy || loading}
                    onClick={() => void answer('defer')}
                  >
                    Skip for now
                  </button>
                )}
              </div>
            </>
          )}
        </>
      )}
    </section>
  )
}
