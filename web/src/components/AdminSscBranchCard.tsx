import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { reviewRequest } from '../lib/review'

interface SscReadiness {
  scope: {
    id: string
    title: string
    short_title: string | null
    launch_enabled: boolean
    listing: 'hidden' | 'coming_soon' | 'live'
  }
  counts: {
    papers: number
    sittings: number
    questions: number
    answered_derived: number
    unanswered: number
    sitting_links: number
    syllabus_rows: number
    collections: number
    tags_pending: number
    tags_approved: number
    d1_explanations_nonzero: number
    d2_bad_answer_source: number
    d4_blocked_cross_exam_dupes: number
    leak_v_launch_all: number
  }
  guardrails_clean: boolean
  exam_families: {
    exam_family: string
    questions: number
    sittings: number
  }[]
}

export default function AdminSscBranchCard({ owner }: { owner: boolean }) {
  const [data, setData] = useState<SscReadiness | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = () => {
    reviewRequest<SscReadiness>('/admin/cc/ssc/readiness')
      .then((res) => {
        setData(res)
        setError('')
      })
      .catch(() => {})
  }

  useEffect(() => {
    load()
  }, [])

  if (!data) return null

  const { scope, counts } = data
  const isLive = scope.launch_enabled && scope.listing === 'live'
  const dotColor = !data.guardrails_clean
    ? '#C43C29'
    : isLive
      ? '#248046'
      : scope.listing === 'coming_soon'
        ? '#B86B00'
        : '#6B6356'

  async function setBranchState(listing: 'hidden' | 'coming_soon' | 'live', launchEnabled: boolean) {
    if (!owner || busy) return
    setBusy(true)
    setError('')
    try {
      await reviewRequest('/admin/cc/ssc/state', {
        method: 'POST',
        body: JSON.stringify({
          listing,
          launch_enabled: launchEnabled,
          approve_pending_tags: listing === 'live' && counts.tags_pending > 0,
        }),
      })
      load()
    } catch (e) {
      setError((e as Error).message || 'Could not update SSC branch state')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="cc-rail-card">
      <div className="cc-rail-card-head">
        <span className="cc-rail-card-title">SSC exam branch</span>
        {isLive && (
          <Link to="/exams/ssc-general-awareness?exam_scope=ssc" className="cc-rail-link">
            Open bank →
          </Link>
        )}
      </div>

      <div className="cc-health-row">
        <span className="cc-dot" style={{ backgroundColor: dotColor }} aria-hidden="true" />
        <span className="cc-health-label">Visibility</span>
        <span className="cc-health-val">{isLive ? 'Live' : scope.listing.replace('_', ' ')}</span>
      </div>
      <div className="cc-health-row">
        <span className="cc-dot" style={{ backgroundColor: '#248046' }} aria-hidden="true" />
        <span className="cc-health-label">Bank inventory</span>
        <span className="cc-health-val">
          {counts.questions.toLocaleString('en-IN')} Qs · {counts.papers} papers
        </span>
      </div>
      <div className="cc-health-row">
        <span className="cc-dot" style={{ backgroundColor: '#2557D6' }} aria-hidden="true" />
        <span className="cc-health-label">Shifts &amp; overlaps</span>
        <span className="cc-health-val">
          {counts.sittings} shifts · {counts.d4_blocked_cross_exam_dupes} linked
        </span>
      </div>
      <div className="cc-health-row">
        <span
          className="cc-dot"
          style={{ backgroundColor: data.guardrails_clean ? '#248046' : '#C43C29' }}
          aria-hidden="true"
        />
        <span className="cc-health-label">Guardrails (D1–D5)</span>
        <span className="cc-health-val">{data.guardrails_clean ? 'Clean' : 'Check required'}</span>
      </div>

      {owner && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {(['hidden', 'coming_soon', 'live'] as const).map((mode) => {
            const active = scope.listing === mode && (mode !== 'live' || scope.launch_enabled)
            const label = mode === 'coming_soon' ? 'Coming soon' : mode === 'live' ? 'Live' : 'Hidden'
            return (
              <button
                key={mode}
                type="button"
                disabled={busy || active}
                onClick={() => void setBranchState(mode, mode === 'live')}
                className={`min-h-7 rounded-md border px-2.5 text-[11px] font-semibold transition ${
                  active
                    ? 'border-ink bg-ink text-paper'
                    : 'border-hairline bg-paper text-ink hover:border-ink disabled:opacity-50'
                }`}
              >
                {label}
              </button>
            )
          })}
        </div>
      )}
      {error && <p className="mt-2 text-xs font-medium text-rose-700">{error}</p>}
    </div>
  )
}
