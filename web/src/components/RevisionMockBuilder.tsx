import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  cancelMock,
  currentMock,
  getRevisionMockSummary,
  startMock,
  type MockSession,
  type RevisionMockSummary,
  type RevisionPool,
} from '../lib/api'
import { mockResumePath } from '../lib/sharedTests'

type SizeChoice = 20 | 50 | 100 | 'all'
type MarkingChoice = 'practice' | 'mpsc' | 'standard'

const POOLS: {
  id: RevisionPool
  label: string
  hint: string
  countOf: (s: RevisionMockSummary) => number
}[] = [
  {
    id: 'ever_wrong',
    label: 'All mistakes',
    hint: 'Every question you have ever missed',
    countOf: (s) => s.ever_wrong,
  },
  {
    id: 'still_wrong',
    label: 'Still wrong',
    hint: 'Missed questions not answered right yet',
    countOf: (s) => s.still_wrong,
  },
  {
    id: 'due',
    label: 'Due today',
    hint: 'Questions due right now in your review queue',
    countOf: (s) => s.due,
  },
  {
    id: 'scheduled',
    label: 'Full review queue',
    hint: 'All scheduled FSRS revision questions (due + upcoming)',
    countOf: (s) => s.scheduled,
  },
  {
    id: 'all_attempted',
    label: 'All practised',
    hint: 'Large-scale revision test across everything you have practised',
    countOf: (s) => s.all_attempted,
  },
]

const MARKING_PRESETS: Record<
  MarkingChoice,
  { label: string; marks_correct: number; marks_wrong: number }
> = {
  practice: { label: 'No negative (+1 / 0)', marks_correct: 1, marks_wrong: 0 },
  mpsc: { label: 'MPSC Prelims (+2 / −⅔)', marks_correct: 2, marks_wrong: 0.67 },
  standard: { label: 'Standard (+1 / −⅓)', marks_correct: 1, marks_wrong: 0.33 },
}

const SIZE_CHOICES: SizeChoice[] = [20, 50, 100, 'all']

function pickDefaultPool(s: RevisionMockSummary): RevisionPool {
  if (s.ever_wrong >= 10) return 'ever_wrong'
  if (s.due > 0) return 'due'
  if (s.scheduled > 0) return 'scheduled'
  if (s.still_wrong > 0) return 'still_wrong'
  return 'all_attempted'
}

export default function RevisionMockBuilder() {
  const nav = useNavigate()
  const [summary, setSummary] = useState<RevisionMockSummary | null>(null)
  const [openMock, setOpenMock] = useState<MockSession | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [starting, setStarting] = useState(false)
  const [cancellingOpen, setCancellingOpen] = useState(false)

  const [pool, setPool] = useState<RevisionPool>('ever_wrong')
  const [subjectId, setSubjectId] = useState<string>('')
  const [size, setSize] = useState<SizeChoice>(50)
  const [marking, setMarking] = useState<MarkingChoice>('practice')
  const [customMinutes, setCustomMinutes] = useState<string>('')

  useEffect(() => {
    let live = true
    setLoading(true)
    setError('')
    Promise.all([
      getRevisionMockSummary(),
      currentMock().catch(() => null),
    ])
      .then(([sum, active]) => {
        if (!live) return
        setSummary(sum)
        setOpenMock(active)
        setPool(pickDefaultPool(sum))
      })
      .catch((e) => {
        if (live) setError((e as Error).message || 'Could not load your revision bank.')
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    return () => {
      live = false
    }
  }, [])

  const poolCount = useMemo(() => {
    if (!summary) return 0
    const meta = POOLS.find((p) => p.id === pool)
    return meta ? meta.countOf(summary) : 0
  }, [summary, pool])

  const maxCap = summary?.max_questions || 200
  const effectiveCount = useMemo(() => {
    if (poolCount <= 0) return 0
    if (size === 'all') return Math.min(maxCap, poolCount)
    return Math.min(size, poolCount)
  }, [poolCount, size, maxCap])

  const autoMinutes = Math.max(5, Math.min(240, effectiveCount || 20))
  const resolvedMinutes = customMinutes.trim()
    ? Math.max(1, Math.min(240, Math.round(Number(customMinutes) || autoMinutes)))
    : autoMinutes

  async function launch() {
    if (starting || effectiveCount <= 0) return
    setStarting(true)
    setError('')
    try {
      const m = MARKING_PRESETS[marking]
      const session = await startMock({
        collection_id: 'revision-mock',
        revision_pool: pool,
        revision_subject_id: subjectId || null,
        revision_all: size === 'all',
        answer_mode: 'derived-practice',
        count: size === 'all' ? maxCap : size,
        duration_minutes: resolvedMinutes,
        marks_correct: m.marks_correct,
        marks_wrong: m.marks_wrong,
      })
      window.dispatchEvent(new Event('ism-mock-change'))
      nav(mockResumePath(session))
    } catch (e) {
      setError((e as Error).message || 'Could not start Revision Mock Test.')
    } finally {
      setStarting(false)
    }
  }

  return (
    <section className="finna-card mt-5 print:hidden" aria-labelledby="rev-mock-heading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <span className="finna-eyebrow">Timed Revision Mock Test</span>
          <h2 id="rev-mock-heading" className="mt-1 font-reading text-2xl font-semibold text-ink">
            Turn your mistakes &amp; revision into a full timed mock
          </h2>
          <p className="mt-1 max-w-[66ch] text-sm leading-relaxed text-secondary">
            Test yourself on 20, 50, 100, or all your revision questions (up to {maxCap}) with a
            real exam timer, question palette, and instant score review. Every answer automatically
            updates your FSRS-5 memory schedule.
          </p>
        </div>
      </div>

      {openMock && (
        <div
          role="status"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
        >
          <span>You already have a timed mock test in progress. Resume it or cancel it to start a new one.</span>
          <div className="flex flex-wrap items-center gap-2">
            <Link to={mockResumePath(openMock)} className="finna-btn min-h-10 px-4 text-xs">
              Resume open mock →
            </Link>
            <button
              type="button"
              disabled={cancellingOpen}
              onClick={async () => {
                if (!openMock || cancellingOpen) return
                setCancellingOpen(true)
                setError('')
                try {
                  await cancelMock(openMock.id)
                  setOpenMock(null)
                  window.dispatchEvent(new Event('ism-mock-change'))
                } catch (e) {
                  setError((e as Error).message || 'Could not cancel open mock.')
                } finally {
                  setCancellingOpen(false)
                }
              }}
              className="min-h-10 rounded-xl border border-amber-400 bg-white px-3.5 text-xs font-bold text-amber-950 hover:border-rose-500 hover:text-rose-800 disabled:opacity-50"
            >
              {cancellingOpen ? 'Cancelling…' : 'Cancel open mock'}
            </button>
          </div>
        </div>
      )}

      {loading && (
        <p role="status" className="mt-4 text-sm text-secondary">
          Counting your mistakes &amp; revision pool…
        </p>
      )}

      {error && (
        <div
          role="alert"
          className="mt-4 rounded-xl border border-wrong bg-wrong-soft px-4 py-3 text-sm font-medium text-wrong-dark"
        >
          {error}
        </div>
      )}

      {summary && (
        <div className="mt-5 space-y-5">
          {/* 1. Choose pool */}
          <div>
            <div className="text-xs font-extrabold uppercase tracking-wider text-secondary">
              1. What to include
            </div>
            <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
              {POOLS.map((p) => {
                const count = p.countOf(summary)
                const active = pool === p.id
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={active}
                    disabled={count === 0}
                    onClick={() => setPool(p.id)}
                    className={`rounded-xl border px-3.5 py-3 text-left transition disabled:opacity-45 ${
                      active
                        ? 'border-practice bg-practice text-white shadow-sm'
                        : 'border-hairline bg-paper text-ink hover:border-practice'
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-sm font-bold">{p.label}</span>
                      <span
                        className={`font-mono text-xs font-extrabold ${
                          active ? 'text-white/95' : 'text-link'
                        }`}
                      >
                        {count.toLocaleString('en-IN')}
                      </span>
                    </div>
                    <p
                      className={`mt-1 text-[11.5px] leading-snug ${
                        active ? 'text-white/85' : 'text-secondary'
                      }`}
                    >
                      {p.hint}
                    </p>
                  </button>
                )
              })}
            </div>
          </div>

          {/* 2. Choose test size */}
          <div>
            <div className="text-xs font-extrabold uppercase tracking-wider text-secondary">
              2. Number of questions
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {SIZE_CHOICES.map((choice) => {
                const active = size === choice
                const label =
                  choice === 'all'
                    ? poolCount > maxCap
                      ? `All (max ${maxCap})`
                      : `All (${poolCount.toLocaleString('en-IN')})`
                    : `${choice} questions`
                return (
                  <button
                    key={String(choice)}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setSize(choice)
                      setCustomMinutes('')
                    }}
                    className={`min-h-10 rounded-full border px-4 text-sm font-bold transition ${
                      active
                        ? 'border-practice bg-practice text-white shadow-sm'
                        : 'border-hairline bg-paper text-ink hover:border-practice'
                    }`}
                  >
                    {label}
                  </button>
                )
              })}
            </div>
            {size !== 'all' && poolCount > 0 && poolCount < size && !subjectId && (
              <p className="mt-1.5 text-xs text-secondary">
                You have {poolCount.toLocaleString('en-IN')} questions in this pool — the test will
                include all {poolCount.toLocaleString('en-IN')}.
              </p>
            )}
          </div>

          {/* 3. Optional subject filter */}
          {summary.subjects.length > 1 && (
            <div>
              <div className="text-xs font-extrabold uppercase tracking-wider text-secondary">
                3. Subject filter (optional)
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  aria-pressed={subjectId === ''}
                  onClick={() => setSubjectId('')}
                  className={`min-h-8 rounded-full border px-3 text-xs font-semibold transition ${
                    subjectId === ''
                      ? 'border-practice bg-practice text-white'
                      : 'border-hairline bg-paper text-ink hover:border-practice'
                  }`}
                >
                  All subjects
                </button>
                {summary.subjects.map((s) => {
                  const active = subjectId === s.id
                  return (
                    <button
                      key={s.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSubjectId(active ? '' : s.id)}
                      className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition ${
                        active
                          ? 'border-practice bg-practice text-white'
                          : 'border-hairline bg-paper text-ink hover:border-practice'
                      }`}
                    >
                      <span>{s.title}</span>
                      <span className={`font-mono text-[11px] ${active ? 'text-white/90' : 'text-secondary'}`}>
                        {s.count}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {/* 4. Marking & Timer */}
          <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-hairline bg-paper p-3.5">
            <div className="space-y-1.5">
              <div className="text-xs font-bold text-secondary">Scoring rule</div>
              <div className="flex flex-wrap gap-1.5">
                {(Object.entries(MARKING_PRESETS) as [MarkingChoice, (typeof MARKING_PRESETS)['practice']][]).map(
                  ([key, meta]) => {
                    const active = marking === key
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setMarking(key)}
                        className={`min-h-8 rounded-lg border px-2.5 text-xs font-semibold transition ${
                          active
                            ? 'border-practice bg-practice text-white'
                            : 'border-hairline bg-card text-ink hover:border-practice'
                        }`}
                      >
                        {meta.label}
                      </button>
                    )
                  },
                )}
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs font-bold text-secondary">
              <span>Timer (min)</span>
              <input
                type="number"
                min={1}
                max={240}
                value={customMinutes}
                placeholder={String(autoMinutes)}
                onChange={(e) => setCustomMinutes(e.target.value)}
                className="w-20 rounded-lg border border-hairline bg-card px-2.5 py-1.5 font-mono text-sm font-bold text-ink"
              />
            </label>
          </div>

          {/* Launch */}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={starting || effectiveCount === 0 || Boolean(openMock)}
              onClick={() => void launch()}
              className="finna-btn min-h-12 px-7 text-[15px] disabled:opacity-45"
            >
              {starting
                ? 'Building your Revision Mock…'
                : effectiveCount > 0
                  ? `Start ${subjectId ? '' : `${effectiveCount}-Question `}Revision Mock (${resolvedMinutes} min) →`
                  : 'Practise some questions first to unlock Revision Mock'}
            </button>
            {summary.all_attempted === 0 && (
              <Link to="/exams" className="finna-btn finna-btn-quiet">
                Browse exams →
              </Link>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
