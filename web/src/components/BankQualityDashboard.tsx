import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { reviewRequest, type TaxonomyNode } from '../lib/review'

const CATEGORIES = ['All', 'Quality', 'Learning', 'Operations'] as const

export default function BankQualityDashboard({ taxonomy }: { taxonomy: TaxonomyNode[] }) {
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('All')
  const [subject, setSubject] = useState('')
  const [exam, setExam] = useState('')
  const [year, setYear] = useState('')
  const [data, setData] = useState<Record<string, number> | null>(null)
  const [searchMetrics, setSearchMetrics] = useState<{
    window_days: number
    total_searches: number
    zero_result_searches: number
    top_zero_terms: { term: string; hits: number }[]
  } | null>(null)
  const [exams, setExams] = useState<{ id: string; title: string }[]>([])
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    let live = true
    reviewRequest<{ items: { id: string; title: string }[] }>('/admin/bank/inventory/exams')
      .then((r) => {
        if (live) setExams(r.items)
      })
      .catch(() => {})
    reviewRequest<{
      window_days: number
      total_searches: number
      zero_result_searches: number
      top_zero_terms: { term: string; hits: number }[]
    }>('/admin/cc/metrics/search')
      .then((m) => {
        if (live) setSearchMetrics(m)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    let live = true
    setData(null)
    setError('')
    const qs = new URLSearchParams({ subject_id: subject, exam_id: exam })
    if (/^\d{4}$/.test(year)) qs.set('year', year)
    reviewRequest<Record<string, number>>('/admin/bank/quality?' + qs)
      .then((r) => {
        if (live) setData(r)
      })
      .catch((e) => {
        if (live) setError(e.message)
      })
    return () => {
      live = false
    }
  }, [subject, exam, year, retry])

  const qHref = (extra: Record<string, string>) =>
    '/admin/bank?' +
    new URLSearchParams({
      tab: 'questions',
      ...extra,
      ...(subject ? { subject } : {}),
      ...(exam ? { exam } : {}),
      ...(year ? { year } : {}),
    })

  const metrics = data
    ? [
        {
          cat: 'Quality',
          name: 'Questions without an answer',
          win: 'Now',
          v: (data.missing ?? 0).toLocaleString('en-IN'),
          tone: (data.missing ?? 0) > 0 ? '#99291A' : '#185A30',
          def: 'Canonical MCQ questions with no current answer record. They stay hidden from scored practice.',
          src: 'bank · answer records',
          next: 'Open view: Missing answer →',
          to: qHref({ issue: 'missing' }),
        },
        {
          cat: 'Quality',
          name: 'Answers in dispute',
          win: 'Now',
          v: (data.disputed ?? 0).toLocaleString('en-IN'),
          tone: (data.disputed ?? 0) > 0 ? '#99291A' : '#185A30',
          def: 'Questions where printed key, worked solution, or learner reports disagree.',
          src: 'bank · answer conflicts',
          next: 'Open Answer conflicts →',
          to: '/admin/bank?tab=conflicts',
        },
        {
          cat: 'Quality',
          name: 'Missing explanation',
          win: 'Now',
          v: (data.missing_explanation ?? 0).toLocaleString('en-IN'),
          tone: '#1C1915',
          def: 'Questions that have an answer or appear in practice without a worked explanation yet.',
          src: 'bank · explanations',
          next: 'Open view: Missing explanation →',
          to: qHref({ issue: 'missing-explanation' }),
        },
        {
          cat: 'Quality',
          name: 'Answers not yet confirmed',
          win: 'Now',
          v: (data.needs_review ?? 0).toLocaleString('en-IN'),
          tone: '#7E4800',
          def: 'Recorded answers that still require a verified unofficial solution or mapped official key.',
          src: 'bank · review queue',
          next: 'Open view: Needs review →',
          to: qHref({ answer_status: 'needs-review' }),
        },
        {
          cat: 'Quality',
          name: 'Paused from scored tests',
          win: 'Now',
          v: (data.held ?? 0).toLocaleString('en-IN'),
          tone: (data.held ?? 0) > 0 ? '#7E4800' : '#185A30',
          def: 'Questions placed on scoring hold until their key or wording is checked.',
          src: 'bank · scoring holds',
          next: 'Open view: Held →',
          to: qHref({ issue: 'held' }),
        },
        {
          cat: 'Quality',
          name: 'Source needs checking',
          win: 'Now',
          v: (data.missing_context ?? 0).toLocaleString('en-IN'),
          tone: '#1C1915',
          def: 'Questions with an explicitly flagged unresolved source context or shared passage.',
          src: 'bank · source checks',
          next: 'Open flagged sources →',
          to: qHref({ issue: 'missing-context' }),
        },
        {
          cat: 'Quality',
          name: 'Required image missing',
          win: 'Now',
          v: (data.missing_figure ?? 0).toLocaleString('en-IN'),
          tone: '#1C1915',
          def: 'Questions marked as diagram-dependent that do not yet have an attached figure image.',
          src: 'bank · media checks',
          next: 'Open missing figures →',
          to: qHref({ issue: 'missing-figure' }),
        },
        {
          cat: 'Learning',
          name: 'Total distinct questions in scope',
          win: subject || exam || year ? 'Filtered' : 'All bank',
          v: (data.total ?? 0).toLocaleString('en-IN'),
          tone: '#1C1915',
          def: 'Distinct canonical questions matching the active subject, exam, and year filters.',
          src: 'bank · canonical questions',
          next: 'Browse all in Questions →',
          to: qHref({}),
        },
        {
          cat: 'Learning',
          name: 'Search with no results',
          win: searchMetrics ? `Last ${searchMetrics.window_days} days` : 'Last 30 days',
          v: searchMetrics
            ? searchMetrics.zero_result_searches.toLocaleString('en-IN')
            : '0',
          tone:
            searchMetrics && searchMetrics.zero_result_searches > 0 ? '#7E4800' : '#185A30',
          def: searchMetrics?.top_zero_terms?.length
            ? `Top missed terms: ${searchMetrics.top_zero_terms
                .slice(0, 4)
                .map((t) => `"${t.term}" (${t.hits})`)
                .join(', ')}.`
            : 'Learner searches returning zero results across the site search bar.',
          src: 'search_query_events (result_count = 0)',
          next: 'Create a guide or question →',
          to: '/admin/bank?tab=guides-studio',
        },
        {
          cat: 'Operations',
          name: 'Publication & review trail',
          win: 'Live',
          v: 'Audit',
          tone: '#1A3FA3',
          def: 'Inspect every saved before-and-after change, batch retag, and publication receipt.',
          src: 'publications · worker receipts',
          next: 'Open Publications →',
          to: '/admin/bank?tab=publications',
        },
      ]
    : []

  const visibleMetrics =
    category === 'All' ? metrics : metrics.filter((m) => m.cat === category)

  return (
    <section className="cc-page-wrap">
      <p className="cc-page-lead">
        Every metric states what it counts, where it comes from, and what to open next. Filter by
        subject, exam, or year to narrow the bank scope.
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5 mr-auto">
          {CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCategory(c)}
              className={`cc-pill-btn${category === c ? ' is-active' : ''}`}
            >
              {c}
            </button>
          ))}
        </div>

        <select
          aria-label="Quality subject filter"
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          className="cc-filter-select"
        >
          <option value="">All permitted subjects</option>
          {taxonomy
            .filter((n) => n.level === 'subject')
            .map((n) => (
              <option key={n.id} value={n.id}>
                {n.label}
              </option>
            ))}
        </select>

        <select
          aria-label="Quality exam filter"
          value={exam}
          onChange={(e) => setExam(e.target.value)}
          className="cc-filter-select"
        >
          <option value="">All exams</option>
          {exams.map((e) => (
            <option key={e.id} value={e.id}>
              {e.title}
            </option>
          ))}
        </select>

        <input
          type="number"
          min={1900}
          max={2100}
          aria-label="Quality year filter"
          placeholder="Year"
          value={year}
          onChange={(e) => setYear(e.target.value)}
          className="cc-filter-select w-24"
        />

        <button type="button" onClick={() => setRetry((n) => n + 1)} className="cc-row-btn">
          Refresh
        </button>
      </div>

      {error && (
        <div role="alert" className="cc-alert is-bad mt-4">
          {error}
        </div>
      )}
      {!data && !error && (
        <p role="status" className="mt-5 text-sm text-secondary">
          Counting live bank metrics…
        </p>
      )}

      {data && (
        <div className="cc-insights-grid mt-4">
          {visibleMetrics.map((m) => (
            <Link key={m.name} to={m.to} className="cc-metric-card">
              <div className="cc-metric-head">
                <strong>{m.name}</strong>
                <span>{m.win}</span>
              </div>
              <div className="cc-metric-val" style={{ color: m.tone }}>
                {m.v}
              </div>
              <div className="cc-metric-def">{m.def}</div>
              <div className="cc-metric-src">Source: {m.src}</div>
              <div className="cc-metric-next">{m.next}</div>
            </Link>
          ))}
        </div>
      )}

      <p className="mt-5 text-xs leading-relaxed text-secondary">
        An absent instruction or passage is not automatically a defect. Source checks reflect
        explicitly flagged unresolved sources; missing explanations are coverage gaps rather than
        proof that an answer is wrong.
      </p>
    </section>
  )
}
