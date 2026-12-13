import { Link } from 'react-router-dom'
import type { AdminHealth } from './AdminHome'

interface BankRow {
  name: string
  sub: string
  owner: string
  visibility: string
  membership: string
  count: string
  status: 'Live' | 'Partial' | 'Proposed'
  to?: string
}

export default function ControlCentreBanks({ health }: { health: AdminHealth | null }) {
  const totalOfficial = health?.questions ? health.questions.toLocaleString('en-IN') : '~ 81,000'
  const banks: BankRow[] = [
    {
      name: 'MPSC official papers',
      sub: 'Questions from registered MPSC source papers & verified official keys',
      owner: 'Finna',
      visibility: 'Public',
      membership: 'Reference',
      count: totalOfficial,
      status: 'Live',
      to: '/admin/bank?tab=questions',
    },
    {
      name: 'Finna practice (first-party)',
      sub: 'Self-authored practice, concept checks and drills — no exam paper required',
      owner: 'Finna',
      visibility: 'Public',
      membership: 'Reference',
      count: 'First-party',
      status: 'Live',
      to: '/admin/bank?tab=questions&q=practice',
    },
    {
      name: 'Vocabulary drills (first-party)',
      sub: 'Word and usage questions linked to weekly vocabulary sets',
      owner: 'Finna',
      visibility: 'Public',
      membership: 'Reference',
      count: 'Active',
      status: 'Live',
      to: '/admin/bank?tab=questions&subject=english',
    },
    {
      name: 'Community questions',
      sub: 'Learner-submitted MCQs published after independent review',
      owner: 'Contributors',
      visibility: 'Public',
      membership: 'Reference',
      count: 'Moderated',
      status: 'Partial',
      to: '/admin/bank?tab=review',
    },
    {
      name: 'Personal banks',
      sub: "Each learner's own saved and authored questions",
      owner: 'Each learner',
      visibility: 'Private',
      membership: 'Reference + forks',
      count: 'Not browsable',
      status: 'Proposed',
    },
    {
      name: 'Shared study-desk banks',
      sub: 'Banks shared inside a private study desk',
      owner: 'Desk owner',
      visibility: 'Desk members',
      membership: 'Reference + forks',
      count: 'Not browsable',
      status: 'Proposed',
    },
  ]

  return (
    <section className="cc-page-wrap">
      <p className="cc-page-lead">
        A bank is a container with an owner and visibility rules. The same question can appear in
        several banks by reference, or be forked into a private bank. Admin never browses private
        learner banks — only reported items appear in Community.
      </p>

      <div className="cc-table-card mt-4">
        <div className="cc-banks-grid cc-table-head">
          <span>Bank</span>
          <span>Owner</span>
          <span>Visibility</span>
          <span>Membership</span>
          <span>Questions</span>
          <span>Status</span>
          <span />
        </div>
        {banks.map((b) => (
          <div key={b.name} className="cc-banks-grid cc-table-row">
            <div className="min-w-0">
              <div className="cc-cell-title">{b.name}</div>
              <div className="cc-cell-sub">{b.sub}</div>
            </div>
            <span>{b.owner}</span>
            <span>{b.visibility}</span>
            <span className="cc-cell-muted">{b.membership}</span>
            <span className="cc-mono-cell">{b.count}</span>
            <span>
              <span
                className={`cc-kind-pill ${
                  b.status === 'Live'
                    ? 'is-ok'
                    : b.status === 'Partial'
                      ? 'is-warn'
                      : 'is-muted'
                }`}
              >
                {b.status}
              </span>
            </span>
            <div>
              {b.to ? (
                <Link to={b.to} className="cc-link-inline">
                  Open →
                </Link>
              ) : (
                <span className="cc-mono-cell">—</span>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="cc-banks-cards mt-4">
        <div className="cc-info-card">
          <strong>Reference</strong>
          <p>
            A module or bank points at the canonical question. When you fix a typo or answer, every
            referencing module and bank gets the fix automatically.
          </p>
        </div>
        <div className="cc-info-card">
          <strong>Fork</strong>
          <p>
            A learner or desk copies a question to adapt it. The fork owns its own revisions and
            remembers what it was forked from, without touching the source bank.
          </p>
        </div>
        <div className="cc-info-card">
          <strong>Scoped access</strong>
          <p>
            Private learner and study-desk banks do not appear in admin lists. When a member reports
            an item, only that item and its immediate thread open in Community.
          </p>
        </div>
      </div>
    </section>
  )
}
