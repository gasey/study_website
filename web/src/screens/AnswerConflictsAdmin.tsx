import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { reviewRequest } from '../lib/review'

interface ConflictSummary {
  shape_b_count: number
  shape_a_count: number
  total: number
}

interface ClusteredPaper {
  paper_id: string
  conflicts: number
}

interface ConflictRow {
  canonical_id: string
  paper_id: string
  qnum: number | null
  shape: 'key-won' | 'solution-won'
  official_answer: string | null
  solution_answer: string | null
  solution_publication_id: string | null
  detected_from: string | null
  question: string
  exposure_attempts: number
  paper_conflicts: number
  cluster_flagged: boolean
}

interface ConflictDetail {
  canonical_id: string
  conflicts: (ConflictRow & {
    options?: (string | null)[]
    answer_text?: string | null
    answer_source?: string | null
    key_disputed?: boolean
    dispute_note?: string | null
    explanation?: string | null
  })[]
  publications: {
    id: string
    state: string
    finished_at: string | null
    admin_decision: Record<string, unknown> | null
  }[]
}

interface ConflictsResponse {
  summary: ConflictSummary
  cluster_threshold: number
  clustered_papers: ClusteredPaper[]
  items: ConflictRow[]
}

interface OfficialKeyConflictItem {
  canonical_id: string
  official_answer_text: string
  official_key_ref: string | null
  official_source: 'official' | 'key'
  solution_answer_text: string
  conflict_note: string
  status: 'active' | 'restored'
  created_by: string | null
  created_at: string
  updated_at: string
  question: string
  options: (string | null)[]
  current_answer_text: string | null
  current_answer_source: string
  explanation: string | null
  paper_id: string | null
  qnum: number | null
  exam_name: string | null
  year: number | null
  exposure_attempts: number
}

interface OfficialKeyConflictListResponse {
  summary: { active_count: number; restored_count: number; total: number }
  items: OfficialKeyConflictItem[]
}

interface OfficialKeyCandidate {
  canonical_id: string
  question: string
  options: (string | null)[]
  answer_text: string | null
  answer_source: string
  answer_key_ref: string | null
  explanation: string | null
  paper_id: string | null
  qnum: number | null
  exam_name: string | null
  year: number | null
  conflict_status: string | null
  official_answer_text: string | null
  conflict_note: string | null
}

export default function AnswerConflictsAdmin({ isOwner = false }: { isOwner?: boolean }) {
  const [okcStatus, setOkcStatus] = useState<'active' | 'restored' | 'all'>('active')
  const [okcQuery, setOkcQuery] = useState('')
  const [okcData, setOkcData] = useState<OfficialKeyConflictListResponse | null>(null)
  const [okcLoading, setOkcLoading] = useState(true)
  const [showAddForm, setShowAddForm] = useState(false)
  const [candQuery, setCandQuery] = useState('')
  const [candSearching, setCandSearching] = useState(false)
  const [candidates, setCandidates] = useState<OfficialKeyCandidate[]>([])
  const [editing, setEditing] = useState<{
    canonical_id: string
    question: string
    options: string[]
    official_answer_text: string
    solution_answer_text: string
    conflict_note: string
    explanation: string
  } | null>(null)
  const [savingOkc, setSavingOkc] = useState(false)

  const [shape, setShape] = useState<'all' | 'key-won' | 'solution-won'>('all')
  const [paperId, setPaperId] = useState('')
  const [data, setData] = useState<ConflictsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<ConflictDetail | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)

  async function loadOkc(nextStatus = okcStatus, nextQ = okcQuery) {
    setOkcLoading(true)
    try {
      const qs = new URLSearchParams({ status: nextStatus, limit: '100' })
      if (nextQ.trim()) qs.set('q', nextQ.trim())
      const res = await reviewRequest<OfficialKeyConflictListResponse>(
        '/admin/bank/official-key-conflicts?' + qs.toString(),
      )
      setOkcData(res)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load official key conflicts.')
    } finally {
      setOkcLoading(false)
    }
  }

  async function searchOfficialCandidates(e: React.FormEvent) {
    e.preventDefault()
    if (candQuery.trim().length < 2) return
    setCandSearching(true)
    setError('')
    try {
      const res = await reviewRequest<{ items: OfficialKeyCandidate[] }>(
        '/admin/bank/official-key-conflicts/search?' +
          new URLSearchParams({ q: candQuery.trim(), limit: '20' }).toString(),
      )
      setCandidates(res.items)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not search official-key questions.')
    } finally {
      setCandSearching(false)
    }
  }

  async function submitOkcResolution(e: React.FormEvent) {
    e.preventDefault()
    if (!editing) return
    setSavingOkc(true)
    setError('')
    setNotice('')
    try {
      await reviewRequest(
        `/admin/bank/official-key-conflicts/${encodeURIComponent(editing.canonical_id)}/resolve`,
        {
          solution_answer_text: editing.solution_answer_text,
          conflict_note: editing.conflict_note,
          explanation: editing.explanation.trim() || null,
        },
      )
      setNotice(
        `Recorded official key conflict on ${editing.canonical_id}. Printed official key preserved for learner transparency and our verified solution is now active & scorable.`,
      )
      setEditing(null)
      setShowAddForm(false)
      await loadOkc(okcStatus, okcQuery)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save official key conflict.')
    } finally {
      setSavingOkc(false)
    }
  }

  async function restoreOfficialKey(qid: string) {
    setSavingOkc(true)
    setError('')
    setNotice('')
    try {
      await reviewRequest(
        `/admin/bank/official-key-conflicts/${encodeURIComponent(qid)}/restore`,
        {},
      )
      setNotice(`Restored original official key on ${qid}.`)
      await loadOkc(okcStatus, okcQuery)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not restore official key.')
    } finally {
      setSavingOkc(false)
    }
  }

  useEffect(() => {
    void loadOkc(okcStatus, okcQuery)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [okcStatus])

  async function load(nextShape = shape, nextPaper = paperId) {
    setLoading(true)
    setError('')
    try {
      const qs = new URLSearchParams({ shape: nextShape, limit: '100' })
      if (nextPaper.trim()) qs.set('paper_id', nextPaper.trim())
      const res = await reviewRequest<ConflictsResponse>('/admin/bank/conflicts?' + qs.toString())
      setData(res)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load answer conflicts.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load(shape, paperId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shape, paperId])

  async function refreshMaterializedView() {
    setRefreshing(true)
    setError('')
    setNotice('')
    try {
      const res = await reviewRequest<{ refreshed: boolean; shape_b: number; shape_a: number }>(
        '/admin/bank/conflicts/refresh',
        {},
      )
      setNotice(
        `Refreshed v_answer_conflicts (${res.shape_b} key-won · ${res.shape_a} solution-won) and recorded worker heartbeat.`,
      )
      await load(shape, paperId)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not refresh conflicts view.')
    } finally {
      setRefreshing(false)
    }
  }

  async function inspectConflict(qid: string) {
    if (expandedId === qid) {
      setExpandedId(null)
      setDetail(null)
      return
    }
    setExpandedId(qid)
    setDetail(null)
    setLoadingDetail(true)
    try {
      const res = await reviewRequest<ConflictDetail>(
        '/admin/bank/conflicts/' + encodeURIComponent(qid),
      )
      setDetail(res)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load conflict detail.')
    } finally {
      setLoadingDetail(false)
    }
  }

  const summary = data?.summary || { total: 0, shape_b_count: 0, shape_a_count: 0 }

  return (
    <section className="mt-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-hairline bg-card p-4">
        <div>
          <h2 className="font-display text-xl font-semibold text-ink">
            Key vs. Solution Conflicts
          </h2>
          <p className="mt-0.5 text-xs text-secondary">
            Disagreements between official exam answer keys and derived/reviewed solutions, ranked by paper cluster and learner exposure.
          </p>
        </div>
        {isOwner && (
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void refreshMaterializedView()}
            className="min-h-10 rounded-pill bg-ink px-4 text-xs font-bold text-paper disabled:opacity-50"
          >
            {refreshing ? 'Refreshing…' : '↻ Refresh conflicts view'}
          </button>
        )}
      </div>

      {error && (
        <p role="alert" className="rounded-[10px] border border-mypick bg-mypick-soft px-4 py-3 text-sm text-mypick">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-[10px] border border-correct bg-correct-soft px-4 py-3 text-sm text-ink">
          {notice}
        </p>
      )}

      {/* Official Key Conflicts Registry (Official removed ONLY for factual conflict) */}
      <section className="space-y-4 rounded-[14px] border border-amber-500/35 bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
              Official Key Conflict Registry
            </span>
            <h3 className="font-display text-lg font-bold text-ink">
              Official Keys Replaced With Our Verified Solution ({okcData?.summary.active_count ?? 0} active)
            </h3>
            <p className="mt-0.5 text-xs text-secondary">
              Official keys are removed only when a factual conflict is documented. The printed official key is preserved and displayed to learners alongside our verified, scorable solution.
            </p>
          </div>
          {isOwner && (
            <button
              type="button"
              onClick={() => {
                setShowAddForm((v) => !v)
                setEditing(null)
              }}
              className="h-9 rounded-pill bg-amber-600 px-4 text-xs font-bold text-white hover:bg-amber-700"
            >
              {showAddForm ? 'Close form' : '+ Record Official Key Conflict'}
            </button>
          )}
        </div>

        {showAddForm && isOwner && (
          <div className="space-y-3 rounded-xl border border-hairline bg-paper p-4">
            <form onSubmit={(e) => void searchOfficialCandidates(e)} className="flex flex-wrap gap-2">
              <input
                type="search"
                value={candQuery}
                onChange={(e) => setCandQuery(e.target.value)}
                placeholder="Search official-key MCQ by question ID (cq_...) or keyword…"
                className="h-9 min-w-[220px] flex-1 rounded-lg border border-hairline bg-card px-3 text-sm text-ink"
              />
              <button
                type="submit"
                disabled={candSearching || candQuery.trim().length < 2}
                className="h-9 rounded-lg bg-ink px-4 text-xs font-bold text-paper disabled:opacity-40"
              >
                {candSearching ? 'Searching…' : 'Search Official MCQs'}
              </button>
            </form>

            {candidates.length > 0 && !editing && (
              <div className="max-h-72 space-y-2 overflow-y-auto">
                {candidates.map((cand) => (
                  <div
                    key={cand.canonical_id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline bg-card p-3 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-mono text-[11px] text-muted">
                        {cand.canonical_id} · {cand.exam_name || cand.paper_id || 'Paper'}
                        {cand.year ? ` (${cand.year})` : ''}
                        {cand.qnum ? ` · Q${cand.qnum}` : ''} · Official: <strong className="text-ink">{cand.official_answer_text || cand.answer_text}</strong>
                      </div>
                      <p className="mt-1 line-clamp-2 text-ink">{cand.question}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const opts = (cand.options || []).filter((x): x is string => Boolean(x))
                        const offAns = cand.official_answer_text || cand.answer_text || ''
                        const defaultSol = opts.find((o) => o !== offAns) || ''
                        setEditing({
                          canonical_id: cand.canonical_id,
                          question: cand.question,
                          options: opts,
                          official_answer_text: offAns,
                          solution_answer_text: cand.conflict_status === 'active' && cand.answer_text ? cand.answer_text : defaultSol,
                          conflict_note: cand.conflict_note || '',
                          explanation: cand.explanation || '',
                        })
                      }}
                      className="h-8 shrink-0 rounded-full border border-ink px-3 text-xs font-bold text-ink hover:bg-ink hover:text-paper"
                    >
                      Select →
                    </button>
                  </div>
                ))}
              </div>
            )}

            {editing && (
              <form onSubmit={(e) => void submitOkcResolution(e)} className="space-y-3 rounded-lg border border-amber-500/40 bg-card p-3.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <strong className="font-mono text-ink">{editing.canonical_id}</strong>
                  <button type="button" onClick={() => setEditing(null)} className="text-muted underline">
                    Cancel
                  </button>
                </div>
                <p className="text-sm text-ink">{editing.question}</p>
                <div className="rounded-lg bg-amber-500/10 px-3 py-2">
                  <span className="font-mono font-bold uppercase text-amber-800 dark:text-amber-200">
                    Preserved Printed Official Key:
                  </span>{' '}
                  <strong className="text-ink">{editing.official_answer_text}</strong>
                </div>
                <label className="block">
                  <span className="font-semibold text-ink">Our Verified Solution (replaces official key for scoring)</span>
                  <select
                    required
                    value={editing.solution_answer_text}
                    onChange={(e) => setEditing({ ...editing, solution_answer_text: e.target.value })}
                    className="mt-1 h-9 w-full rounded-lg border border-hairline bg-paper px-2.5 text-sm text-ink"
                  >
                    {editing.options.map((opt, idx) => (
                      <option key={idx} value={opt} disabled={opt === editing.official_answer_text}>
                        {String.fromCharCode(65 + idx)}. {opt}
                        {opt === editing.official_answer_text ? ' (current official key)' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="font-semibold text-ink">Learner-facing Conflict Note (explains why official key was removed)</span>
                  <textarea
                    required
                    minLength={10}
                    rows={2}
                    value={editing.conflict_note}
                    onChange={(e) => setEditing({ ...editing, conflict_note: e.target.value })}
                    placeholder="e.g. Official provisional key marked Option B, but per Article 280 of the Constitution the Finance Commission is constituted every 5 years (Option C)."
                    className="mt-1 w-full rounded-lg border border-hairline bg-paper p-2.5 text-sm text-ink"
                  />
                </label>
                <label className="block">
                  <span className="font-semibold text-ink">Worked Explanation (optional — keeps existing if blank)</span>
                  <textarea
                    rows={3}
                    value={editing.explanation}
                    onChange={(e) => setEditing({ ...editing, explanation: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-hairline bg-paper p-2.5 text-sm text-ink"
                  />
                </label>
                <button
                  type="submit"
                  disabled={savingOkc}
                  className="h-9 rounded-full bg-amber-600 px-5 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50"
                >
                  {savingOkc ? 'Saving…' : 'Replace Official Key with Our Solution'}
                </button>
              </form>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="finna-segments" role="group" aria-label="Official key conflict status">
            {(
              [
                ['active', `Active (${okcData?.summary.active_count ?? 0})`],
                ['restored', `Restored (${okcData?.summary.restored_count ?? 0})`],
                ['all', `All (${okcData?.summary.total ?? 0})`],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                aria-pressed={okcStatus === val}
                onClick={() => setOkcStatus(val)}
              >
                {label}
              </button>
            ))}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void loadOkc(okcStatus, okcQuery)
            }}
            className="flex items-center gap-1.5"
          >
            <input
              type="search"
              value={okcQuery}
              onChange={(e) => setOkcQuery(e.target.value)}
              placeholder="Filter recorded conflicts…"
              className="h-9 rounded-lg border border-hairline bg-paper px-3 text-xs text-ink"
            />
            <button type="submit" className="h-9 rounded-lg border border-hairline bg-canvas px-3 text-xs font-semibold text-ink">
              Filter
            </button>
          </form>
        </div>

        {okcLoading ? (
          <p className="text-xs text-muted">Loading official key conflicts…</p>
        ) : !okcData?.items.length ? (
          <p className="rounded-xl border border-hairline bg-paper p-4 text-xs text-secondary">
            No official key conflicts recorded in this view. Use <strong>+ Record Official Key Conflict</strong> above whenever an official MPSC key has a factual error that needs to be replaced with our verified solution.
          </p>
        ) : (
          <div className="space-y-2.5">
            {okcData.items.map((item) => (
              <article key={item.canonical_id} className="rounded-xl border border-hairline bg-paper p-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted">
                    <span className={`rounded-full px-2 py-0.5 font-bold uppercase ${item.status === 'active' ? 'bg-amber-500/15 text-amber-800 dark:text-amber-200' : 'bg-card text-secondary'}`}>
                      {item.status}
                    </span>
                    <span className="text-ink">{item.canonical_id}</span>
                    <span>· {item.exam_name || item.paper_id || 'Paper'}{item.year ? ` (${item.year})` : ''}{item.qnum ? ` · Q${item.qnum}` : ''}</span>
                    <span>· {item.exposure_attempts} attempts</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Link
                      to={`/bank/${item.canonical_id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-8 items-center rounded-full border border-hairline bg-card px-3 font-semibold text-link hover:border-ink"
                    >
                      Learner view ↗
                    </Link>
                    {isOwner && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setShowAddForm(true)
                            setEditing({
                              canonical_id: item.canonical_id,
                              question: item.question,
                              options: (item.options || []).filter((x): x is string => Boolean(x)),
                              official_answer_text: item.official_answer_text,
                              solution_answer_text: item.solution_answer_text,
                              conflict_note: item.conflict_note,
                              explanation: item.explanation || '',
                            })
                          }}
                          className="h-8 rounded-full border border-hairline bg-card px-3 font-semibold text-ink hover:border-ink"
                        >
                          Edit
                        </button>
                        {item.status === 'active' && (
                          <button
                            type="button"
                            disabled={savingOkc}
                            onClick={() => void restoreOfficialKey(item.canonical_id)}
                            className="h-8 rounded-full border border-rose-500/40 bg-rose-500/10 px-3 font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 disabled:opacity-40"
                          >
                            Restore Official Key
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
                <p className="mt-2 font-reading text-sm text-ink">{item.question}</p>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <div className="rounded-lg border border-amber-500/30 bg-card p-2.5">
                    <span className="font-mono text-[10px] font-bold uppercase text-amber-700 dark:text-amber-300">
                      Printed Official Key (removed)
                    </span>
                    <p className="mt-0.5 font-semibold text-ink">{item.official_answer_text}</p>
                  </div>
                  <div className="rounded-lg border border-emerald-500/30 bg-card p-2.5">
                    <span className="font-mono text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-300">
                      Our Verified Solution (active &amp; scorable)
                    </span>
                    <p className="mt-0.5 font-semibold text-ink">{item.solution_answer_text}</p>
                  </div>
                </div>
                <p className="mt-2 text-secondary">
                  <strong className="text-ink">Learner conflict note:</strong> {item.conflict_note}
                </p>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Summary KPI Grid */}
      <div className="grid gap-3 sm:grid-cols-4">
        <div className="rounded-[12px] border border-hairline bg-card p-4">
          <div className="font-mono text-[11px] uppercase tracking-[.08em] text-muted">Active conflicts</div>
          <div className="mt-1 font-display text-2xl font-bold text-ink">{summary.total.toLocaleString('en-IN')}</div>
        </div>
        <div className="rounded-[12px] border border-hairline bg-card p-4">
          <div className="font-mono text-[11px] uppercase tracking-[.08em] text-muted">Key-won (Shape B)</div>
          <div className="mt-1 font-display text-2xl font-bold text-ink">{summary.shape_b_count.toLocaleString('en-IN')}</div>
        </div>
        <div className="rounded-[12px] border border-hairline bg-card p-4">
          <div className="font-mono text-[11px] uppercase tracking-[.08em] text-muted">Solution-won (Shape A)</div>
          <div className="mt-1 font-display text-2xl font-bold text-ink">{summary.shape_a_count.toLocaleString('en-IN')}</div>
        </div>
        <div className="rounded-[12px] border border-hairline bg-card p-4">
          <div className="font-mono text-[11px] uppercase tracking-[.08em] text-muted">Clustered papers</div>
          <div className="mt-1 font-display text-2xl font-bold text-ink">
            {(data?.clustered_papers.length || 0).toLocaleString('en-IN')}
          </div>
        </div>
      </div>

      {/* Clustered Papers Alert Strip */}
      {data && data.clustered_papers.length > 0 && (
        <div className="rounded-[12px] border border-attention bg-attention-soft p-4">
          <p className="text-xs font-bold text-ink">
            Cluster gate triggered (&gt;{data.cluster_threshold} key-won conflicts in one paper — check booklet series alignment before bulk edits):
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {data.clustered_papers.map((cp) => (
              <button
                key={cp.paper_id}
                type="button"
                onClick={() => setPaperId(paperId === cp.paper_id ? '' : cp.paper_id)}
                className={`min-h-8 rounded-pill border px-3 font-mono text-xs font-semibold ${
                  paperId === cp.paper_id
                    ? 'border-ink bg-ink text-paper'
                    : 'border-hairline bg-card text-ink'
                }`}
              >
                {cp.paper_id} ({cp.conflicts})
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="finna-segments" role="group" aria-label="Conflict shape">
          {(
            [
              ['all', 'All'],
              ['key-won', 'Key-won'],
              ['solution-won', 'Solution-won'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              aria-pressed={shape === val}
              onClick={() => setShape(val)}
            >
              {label}
            </button>
          ))}
        </div>
        {paperId && (
          <button
            type="button"
            onClick={() => setPaperId('')}
            className="min-h-9 rounded-pill border border-hairline bg-card px-3 font-mono text-xs font-semibold text-ink"
          >
            Paper: {paperId} ×
          </button>
        )}
      </div>

      {/* Conflict Queue */}
      {loading ? (
        <p className="py-8 text-sm text-muted">Loading conflicts…</p>
      ) : !data?.items.length ? (
        <div className="rounded-[14px] border border-hairline bg-card p-6 text-sm text-secondary">
          No active answer conflicts match this filter. Click <strong>Refresh conflicts view</strong> if new official keys or derived solutions were published recently.
        </div>
      ) : (
        <div className="space-y-3">
          {data.items.map((item) => {
            const isOpen = expandedId === item.canonical_id
            return (
              <article
                key={`${item.canonical_id}-${item.paper_id}`}
                className="rounded-[12px] border border-hairline bg-card p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-muted">
                    <span className="rounded-pill bg-paper px-2.5 py-0.5 font-bold text-ink">
                      {item.shape}
                    </span>
                    <span>{item.paper_id}{item.qnum ? ` · Q${item.qnum}` : ''}</span>
                    <span>· {item.exposure_attempts} attempts</span>
                    {item.cluster_flagged && (
                      <span className="rounded-pill bg-mypick-soft px-2 py-0.5 font-bold text-mypick">
                        Cluster ({item.paper_conflicts})
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void inspectConflict(item.canonical_id)}
                      className="min-h-9 rounded-pill border border-hairline bg-canvas px-3 text-xs font-bold text-ink hover:border-ink"
                    >
                      {isOpen ? 'Hide detail' : 'Inspect conflict'}
                    </button>
                    <Link
                      to={`/admin/bank?${new URLSearchParams({
                        tab: 'questions',
                        question: item.canonical_id,
                        issue: 'all',
                      })}`}
                      className="inline-flex min-h-9 items-center rounded-pill border border-ink px-3 text-xs font-bold text-ink"
                    >
                      Open workbench →
                    </Link>
                  </div>
                </div>

                <p className="mt-2 font-reading text-base text-ink">{item.question}</p>

                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  <div className="rounded-[9px] border border-hairline bg-canvas p-2.5 text-xs">
                    <span className="font-mono font-bold uppercase text-muted">Official key</span>
                    <p className="mt-1 font-semibold text-ink">{item.official_answer || '—'}</p>
                  </div>
                  <div className="rounded-[9px] border border-hairline bg-canvas p-2.5 text-xs">
                    <span className="font-mono font-bold uppercase text-muted">Derived / solution answer</span>
                    <p className="mt-1 font-semibold text-ink">{item.solution_answer || '—'}</p>
                  </div>
                </div>

                {isOpen && (
                  <div className="mt-3 border-t border-hairline pt-3 text-xs">
                    {loadingDetail ? (
                      <p className="text-muted">Loading full options &amp; publication history…</p>
                    ) : detail ? (
                      <div className="space-y-3">
                        {detail.conflicts[0]?.options && detail.conflicts[0].options.length > 0 && (
                          <div>
                            <span className="font-mono font-bold uppercase text-muted">Printed options</span>
                            <ul className="mt-1 grid gap-1 sm:grid-cols-2">
                              {detail.conflicts[0].options.map((opt, idx) => (
                                <li key={idx} className="rounded bg-canvas px-2.5 py-1.5 text-ink">
                                  <strong>{String.fromCharCode(65 + idx)}.</strong> {opt || '—'}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {detail.conflicts[0]?.explanation && (
                          <div>
                            <span className="font-mono font-bold uppercase text-muted">Current explanation</span>
                            <p className="mt-1 whitespace-pre-wrap text-secondary">
                              {detail.conflicts[0].explanation}
                            </p>
                          </div>
                        )}
                        {detail.publications.length > 0 && (
                          <div>
                            <span className="font-mono font-bold uppercase text-muted">
                              Recent publications ({detail.publications.length})
                            </span>
                            <ul className="mt-1 space-y-1 font-mono text-[11px] text-secondary">
                              {detail.publications.map((p) => (
                                <li key={p.id}>
                                  {p.id} · {p.state}
                                  {p.finished_at ? ` · ${new Date(p.finished_at).toLocaleDateString('en-IN')}` : ''}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    ) : null}
                  </div>
                )}
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}
