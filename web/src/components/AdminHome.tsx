import { lazy, Suspense, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Overview } from './BankOverview'
import { canOpenAdminTab, adminTabHref, type AdminGrant } from '../lib/adminNavigation'
import { AdminRecentActivity } from './AdminAuditTimeline'
import AdminPipelineSummary from './AdminPipelineSummary'
import AdminBankProgress from './AdminBankProgress'
import AdminSscBranchCard from './AdminSscBranchCard'

const BankOverview = lazy(() => import('./BankOverview'))

export interface AdminHealth {
  overview?: Overview | null
  assessments?: { pending: number; failed: number }
  assessment_worker?: { seen_at: string; status: string; available: boolean } | null
  worker?: { seen_at: string; status: string; available: boolean } | null
  questions: number
  missing_answers: number
  keyed: number
  defects: number
  held: number
  queue: { state: string; count: number }[]
  sync: { bank_checksum: string; finished_at: string } | null
}

const fmt = (value: number) => value.toLocaleString('en-IN')

function formatTodayIst(): string {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      timeZone: 'Asia/Kolkata',
    }).format(new Date())
  } catch {
    return 'Today'
  }
}

interface InboxItem {
  key: string
  kind: string
  tone: 'bad' | 'warn' | 'info' | 'muted' | 'ok'
  title: string
  meta: string
  actionLabel: string
  to?: string
  onAction?: () => void
}

interface InboxGroup {
  id: string
  title: string
  note: string
  dot: string
  items: InboxItem[]
}

export default function AdminHome({
  health,
  grants,
  busy,
  onRetry,
  onRefresh,
}: {
  health: AdminHealth
  grants: AdminGrant[]
  busy: boolean
  onRetry: () => void
  onRefresh?: () => void
}) {
  const owner = grants.some((g) => g.role === 'owner')
  const inventory = canOpenAdminTab('intake', grants)
  const [coverageOpen, setCoverageOpen] = useState(false)
  const liveCoverage = health.overview?.coverage
  const missingAnswers = liveCoverage
    ? liveCoverage.live_mcq - liveCoverage.live_mcq_with_answer
    : health.missing_answers

  const pendingQueue = health.queue
    .filter((q) => ['submitted', 'in_review', 'changes_requested'].includes(q.state))
    .reduce((sum, q) => sum + q.count, 0)
  const failedPublications = health.overview?.publication_health?.open_followups ?? health.queue
    .filter((q) => q.state === 'publication_failed')
    .reduce((sum, q) => sum + q.count, 0)

  const urgentItems: InboxItem[] = []
  if (owner && (health.assessments?.failed || 0) > 0) {
    urgentItems.push({
      key: 'stalled-assessments',
      kind: 'Scoring',
      tone: 'bad',
      title: `${fmt(health.assessments!.failed)} stalled score reassessment ${health.assessments!.failed === 1 ? 'job' : 'jobs'}`,
      meta: 'Learners affected by answer updates are waiting for score recalculation.',
      actionLabel: busy ? 'Retrying…' : 'Retry jobs',
      onAction: onRetry,
    })
  }
  if (failedPublications > 0 && canOpenAdminTab('workflow', grants)) {
    urgentItems.push({
      key: 'failed-pubs',
      kind: 'Publish',
      tone: 'bad',
      title: `${fmt(failedPublications)} open publication ${failedPublications === 1 ? 'follow-up' : 'follow-ups'}`,
      meta: 'Historical withdrawn and reconciled failures are excluded from this count.',
      actionLabel: 'Inspect queue',
      to: adminTabHref('workflow'),
    })
  }
  if (health.held > 0 && canOpenAdminTab('questions', grants)) {
    urgentItems.push({
      key: 'held-questions',
      kind: 'Held',
      tone: 'bad',
      title: `${fmt(health.held)} held ${health.held === 1 ? 'question' : 'questions'} blocked from scoring`,
      meta: 'Learners see a reading-only notice until an owner decision releases or resolves them.',
      actionLabel: 'Inspect held',
      to: '/admin/bank?tab=questions&status=held',
    })
  }
  if (canOpenAdminTab('conflicts', grants)) {
    urgentItems.push({
      key: 'conflicts',
      kind: 'Conflict',
      tone: 'bad',
      title: 'Answer conflicts between official keys and worked solutions',
      meta: 'Triage paper clusters ranked by learner exposure and record an editorial decision.',
      actionLabel: 'Review conflicts',
      to: adminTabHref('conflicts'),
    })
  }

  const dueSoonItems: InboxItem[] = []
  if (pendingQueue > 0) {
    dueSoonItems.push({
      key: 'review-queue',
      kind: 'Queue',
      tone: 'warn',
      title: `${fmt(pendingQueue)} pending ${pendingQueue === 1 ? 'submission' : 'submissions'} awaiting decision`,
      meta: 'Community corrections, notes, and queued proposals in your permitted scope.',
      actionLabel: 'Open queue',
      to: adminTabHref(owner ? 'workflow' : 'review'),
    })
  }
  if (canOpenAdminTab('reports', grants)) {
    dueSoonItems.push({
      key: 'reports',
      kind: 'Reports',
      tone: 'warn',
      title: 'Open learner question reports',
      meta: 'Typos, wrong keys, and ambiguous wording flagged directly from browse & practice cards.',
      actionLabel: 'Open reports',
      to: adminTabHref('reports'),
    })
  }
  if (health.defects > 0 && canOpenAdminTab('questions', grants)) {
    dueSoonItems.push({
      key: 'defects',
      kind: 'Source',
      tone: 'warn',
      title: `${fmt(health.defects)} questions with recorded source defects`,
      meta: 'Duplicate options, unresolved source text, or unembedded diagrams needing verification.',
      actionLabel: 'Review defects',
      to: '/admin/bank?tab=questions&issue=defect',
    })
  }

  const queueItems: InboxItem[] = []
  if (missingAnswers > 0 && canOpenAdminTab('questions', grants)) {
    queueItems.push({
      key: 'missing-answers',
      kind: 'Answers',
      tone: 'info',
      title: `${fmt(missingAnswers)} live MCQs missing a recorded answer`,
      meta: 'Verify official keys or worked solutions to unlock practice & scoring.',
      actionLabel: 'Fill answers',
      to: '/admin/bank?tab=questions&answer_status=unsolved',
    })
  }
  if (canOpenAdminTab('retag', grants)) {
    queueItems.push({
      key: 'retag',
      kind: 'Tags',
      tone: 'info',
      title: 'Learning tags & taxonomy cleanup',
      meta: 'Batch-retag unclassified or misclassified questions with before/after preview.',
      actionLabel: 'Edit tags',
      to: adminTabHref('retag'),
    })
  }
  if (canOpenAdminTab('editorial', grants)) {
    queueItems.push({
      key: 'editorial',
      kind: 'Editorial',
      tone: 'info',
      title: 'Editorial source-check workspace',
      meta: 'Walk through papers side-by-side against original scanned booklets.',
      actionLabel: 'Open workspace',
      to: adminTabHref('editorial'),
    })
  }

  const groups: InboxGroup[] = [
    {
      id: 'urgent',
      title: 'Affects learners now',
      note: 'Scoring holds, conflicts & failures',
      dot: '#C43C29',
      items: urgentItems,
    },
    {
      id: 'soon',
      title: 'Due soon',
      note: 'Reports, submissions & source defects',
      dot: '#B86B00',
      items: dueSoonItems,
    },
    {
      id: 'queues',
      title: 'Queues',
      note: 'Ongoing bank verification & tagging',
      dot: '#2557D6',
      items: queueItems,
    },
  ].filter((g) => g.items.length > 0)

  const continueLinks = [
    ['edit', 'Authoring console', 'Keyboard-first text, option & explanation edits'],
    ['questions', 'Answer decisions', 'Verify official keys and worked solutions'],
    ['guides-studio', 'Concept guides studio', 'Draft & publish subject guides'],
    ['leaderboard-picker', 'Daily Five & Weekly Cup', 'Preview and schedule upcoming event sets'],
    ['users', 'Account & Pro viewer', 'Diagnose billing, Pro grants and learner stats'],
  ].filter(([tab]) => canOpenAdminTab(tab, grants))

  const healthRows = [
    {
      label: 'Publication worker',
      value: health.worker?.available ? health.worker.status || 'healthy' : 'idle',
      dot: health.worker?.available ? '#248046' : '#B86B00',
    },
    {
      label: 'Reassessment worker',
      value: health.assessment_worker?.available
        ? health.assessment_worker.status || 'healthy'
        : health.assessments?.pending
          ? `${health.assessments.pending} pending`
          : 'ready',
      dot:
        (health.assessments?.failed || 0) > 0
          ? '#C43C29'
          : health.assessment_worker?.available
            ? '#248046'
            : '#6B6356',
    },
    {
      label: 'Canonical bank',
      value: `${fmt(health.questions)} Qs`,
      dot: '#248046',
    },
    {
      label: 'Keyed answers',
      value: `${fmt(health.keyed)} keyed`,
      dot: '#2557D6',
    },
    {
      label: 'Last bank sync',
      value: health.sync?.finished_at
        ? new Date(health.sync.finished_at).toLocaleDateString('en-IN', {
            day: 'numeric',
            month: 'short',
            timeZone: 'Asia/Kolkata',
          })
        : '—',
      dot: health.sync ? '#248046' : '#6B6356',
    },
  ]

  const summaryBits = [
    `${fmt(health.questions)} questions`,
    health.held > 0 ? `${fmt(health.held)} held` : null,
    pendingQueue > 0 ? `${fmt(pendingQueue)} in review queue` : null,
    missingAnswers > 0 ? `${fmt(missingAnswers)} live MCQs missing answers` : null,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <div className="cc-today">
      <div className="cc-today-head">
        <div>
          <h1 className="cc-today-h1">{formatTodayIst()}</h1>
          <p className="cc-today-sub">{summaryBits}</p>
        </div>
        <div className="cc-today-meta">
          <span>All times IST · inbox ordered by learner impact</span>
          {onRefresh && (
            <button type="button" onClick={onRefresh} className="cc-refresh-btn">
              ↻ Refresh
            </button>
          )}
        </div>
      </div>

      {health.overview&&<AdminBankProgress data={health.overview} />}
      <div className="cc-today-grid">
        {/* Left: Work Inbox */}
        <section className="cc-today-main" aria-label="Work inbox">
          {groups.map((group) => (
            <div key={group.id} className="cc-inbox-group">
              <div className="cc-inbox-group-head">
                <span className="cc-dot" style={{ backgroundColor: group.dot }} aria-hidden="true" />
                <strong>{group.title}</strong>
                <span>{group.note}</span>
              </div>
              {group.items.map((item) => (
                <div key={item.key} className="cc-inbox-row">
                  <span className={`cc-kind-pill is-${item.tone}`}>{item.kind}</span>
                  <div className="cc-inbox-copy">
                    <div className="cc-inbox-title">{item.title}</div>
                    <div className="cc-inbox-meta">{item.meta}</div>
                  </div>
                  {item.onAction ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={item.onAction}
                      className="cc-row-btn"
                    >
                      {item.actionLabel} →
                    </button>
                  ) : item.to ? (
                    <Link to={item.to} className="cc-row-btn">
                      {item.actionLabel} →
                    </Link>
                  ) : null}
                </div>
              ))}
            </div>
          ))}

          {/* Paper Pipeline Strip */}
          {inventory && <AdminPipelineSummary />}

          {/* Background Totals */}
          <div className="cc-inbox-group">
            <div className="cc-inbox-group-head">
              <span className="cc-dot" style={{ backgroundColor: '#6B6356' }} aria-hidden="true" />
              <strong>Background</strong>
              <span>Bank totals &amp; coverage snapshot</span>
            </div>
            <div className="cc-kpi-strip">
              {[
                [health.questions, 'Canonical questions'],
                [health.overview?.papers ?? null, 'Source papers'],
                [health.keyed, 'Official / keyed'],
                [health.overview?.published_corrections ?? null, 'Published fixes'],
              ].map(([value, label]) => (
                <div key={String(label)} className="cc-kpi-cell">
                  <strong>{typeof value === 'number' ? fmt(value) : '—'}</strong>
                  <span>{label}</span>
                </div>
              ))}
            </div>
          </div>

          <details
            className="finna-admin-coverage"
            onToggle={(e) => setCoverageOpen((e.currentTarget as HTMLDetailsElement).open)}
          >
            <summary>Detailed coverage, exam table &amp; system status</summary>
            {coverageOpen && (
              health.overview ? (
                <Suspense fallback={<p className="p-4 text-sm text-muted">Loading detailed coverage…</p>}>
                  <BankOverview
                    data={health.overview}
                    health={health}
                    grants={grants}
                    busy={busy}
                    onRetry={onRetry}
                  />
                </Suspense>
              ) : (
                <div className="finna-card">
                  <p>
                    Publication worker:{' '}
                    {health.worker?.available ? health.worker.status : 'not seen recently'}
                  </p>
                  {health.sync && (
                    <p>
                      Last completed bank sync:{' '}
                      {new Date(health.sync.finished_at).toLocaleString('en-IN', {
                        timeZone: 'Asia/Kolkata',
                      })}
                    </p>
                  )}
                  <Link to="/admin/bank?tab=editorial">Open paper review →</Link>
                </div>
              )
            )}
          </details>
        </section>

        {/* Right Rail: Continue + System Health + Shortcuts + Recent Activity */}
        <aside className="cc-today-rail">
          <div className="cc-rail-card">
            <div className="cc-rail-card-title">Continue where you left off</div>
            {continueLinks.map(([tabKey, title, meta]) => (
              <Link key={tabKey} to={adminTabHref(tabKey)} className="cc-continue-row">
                <strong>{title}</strong>
                <span>{meta}</span>
              </Link>
            ))}
          </div>

          <div className="cc-rail-card">
            <div className="cc-rail-card-head">
              <span className="cc-rail-card-title">System health</span>
              {canOpenAdminTab('ops', grants) && (
                <Link to={adminTabHref('ops')} className="cc-rail-link">
                  Operations →
                </Link>
              )}
            </div>
            {healthRows.map((row) => (
              <div key={row.label} className="cc-health-row">
                <span className="cc-dot" style={{ backgroundColor: row.dot }} aria-hidden="true" />
                <span className="cc-health-label">{row.label}</span>
                <span className="cc-health-val">{row.value}</span>
              </div>
            ))}
          </div>

          <AdminSscBranchCard owner={owner} />

          <div className="cc-shortcut-card">
            <strong>Shortcuts</strong> · ⌘K search everything · N quick new · / focus search · Esc close panel
          </div>

          <AdminRecentActivity owner={owner} />
        </aside>
      </div>
    </div>
  )
}
