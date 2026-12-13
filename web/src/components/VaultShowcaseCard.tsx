import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useVaultState } from '../lib/vault'
import '../styles/finna-revise.css'

const REVISE_BOXES = [
  { id: 1 as const, label: 'Shaky', color: '#C0301E' },
  { id: 2 as const, label: 'Learning', color: '#B45309' },
  { id: 3 as const, label: 'Solid', color: '#1F4BE0' },
  { id: 4 as const, label: 'Locked in', color: '#0F7A57' },
]

export default function VaultShowcaseCard({
  compact = false,
}: {
  compact?: boolean
}) {
  const { items, summary } = useVaultState()

  const byBox = useMemo(() => {
    const counts: Record<1 | 2 | 3 | 4, number> = { 1: 0, 2: 0, 3: 0, 4: 0 }
    for (const item of items) {
      const b = (item.mastery_box >= 1 && item.mastery_box <= 4 ? item.mastery_box : 1) as 1 | 2 | 3 | 4
      counts[b] += 1
    }
    return counts
  }, [items])

  const mins = summary.due > 0 ? Math.max(1, Math.round(summary.due * 0.75)) : 0

  if (summary.total === 0) {
    return (
      <section aria-label="Revise" className={`fn-revise-card${compact ? ' is-compact' : ''}`}>
        <div className="fn-revise-head">
          <span className="fn-revise-eyebrow">Revise</span>
        </div>
        <h2 className="fn-revise-title">Nothing to revise yet</h2>
        <p className="fn-revise-copy">
          Tap <strong>Add to Revise</strong> on any question, or get one wrong. It lands here and comes back when you are about to forget it.
        </p>
        <div className="fn-revise-actions">
          <Link to="/bank" className="fn-revise-outline">
            Browse questions
          </Link>
          <Link to="/vault?action=craft" className="fn-revise-outline">
            ✦ Craft a question
          </Link>
        </div>
      </section>
    )
  }

  const boxBar = (
    <>
      <div className="fn-revise-bar" aria-label="Revision box distribution">
        {REVISE_BOXES.map((box) =>
          byBox[box.id] > 0 ? (
            <span
              key={box.id}
              className="fn-revise-seg"
              style={{ flex: byBox[box.id], background: box.color }}
              title={`${box.label}: ${byBox[box.id]}`}
            />
          ) : null,
        )}
      </div>
      <div className="fn-revise-legend">
        {REVISE_BOXES.map((box) => (
          <span key={box.id} className="fn-revise-legend-item">
            <span className="fn-revise-dot" style={{ background: box.color }} />
            <span>{box.label}</span>
            <span className="fn-revise-mono">{byBox[box.id]}</span>
          </span>
        ))}
      </div>
    </>
  )

  if (summary.due === 0) {
    return (
      <section aria-label="Revise" className={`fn-revise-card${compact ? ' is-compact' : ''}`}>
        <div className="fn-revise-head">
          <span className="fn-revise-eyebrow">Revise</span>
          <span className="fn-revise-count">{summary.total} in your collection</span>
        </div>
        <h2 className="fn-revise-title">All caught up</h2>
        <p className="fn-revise-copy">
          Locked in: {byBox[4]}. Next due questions will appear here automatically.
        </p>
        {boxBar}
        <div className="fn-revise-actions">
          <Link to="/bank" className="fn-revise-outline">
            Practise new questions
          </Link>
          <Link to="/vault" className="fn-revise-outline">
            Collection
          </Link>
        </div>
      </section>
    )
  }

  const sources: string[] = []
  if (summary.saved > 0) sources.push(`${summary.saved} saved`)
  if (summary.custom > 0) sources.push(`${summary.custom} crafted`)

  return (
    <section aria-label="Revise" className={`fn-revise-card${compact ? ' is-compact' : ''}`}>
      <div className="fn-revise-head">
        <span className="fn-revise-eyebrow">Revise</span>
        <span className="fn-revise-count">{summary.total} in your collection</span>
      </div>

      <div className="fn-revise-due-row">
        <span className="fn-revise-due-num">{summary.due}</span>
        <span className="fn-revise-due-label">due today</span>
        <span className="fn-revise-due-time">about {mins} min</span>
      </div>

      {boxBar}

      {sources.length > 0 && (
        <p className="fn-revise-source">From {sources.join(' and ')}.</p>
      )}

      <div className="fn-revise-actions">
        <Link to="/vault?action=test" className="fn-revise-primary">
          Start review →
        </Link>
        <Link to="/vault" className="fn-revise-outline">
          Collection
        </Link>
      </div>

      <div className="fn-revise-quiet">
        <Link to="/vault?action=craft">✦ Craft a question</Link>
        <Link to="/vault?action=spin" className="is-muted">
          Surprise me · 10
        </Link>
      </div>
    </section>
  )
}
