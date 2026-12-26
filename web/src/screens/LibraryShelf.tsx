import '../styles/exam-experience.css'
import '../styles/exam-overview.css'
import '../styles/finna-exam.css'
import { lazy, Suspense, useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { MaterialCard } from '../components/MaterialDiscovery'
import { contentRequest, type MaterialItem } from '../lib/materials'
import {
  getCommunityFeed,
  getLibraryShelf,
  type CommunityFeedResponse,
  type ShelfDetail,
} from '../lib/api'

const ExamPractice = lazy(() => import('./ExamPractice'))

const SHELF_LINKS: Record<string, { href: string; label: string; extraHref?: string; extraLabel?: string }> = {
  'mizoram-gk': { href: '/atlas', label: 'Mizoram Atlas →', extraHref: '/subjects/mizo', extraLabel: 'Mizo Subject Book →' },
  geography: { href: '/atlas', label: 'Interactive Atlas →', extraHref: '/guides/geography-essentials', extraLabel: 'Geography Guide →' },
  history: { href: '/chronicle', label: 'History Chronicle →', extraHref: '/guides/history-essentials', extraLabel: 'History Guide →' },
  polity: { href: '/guides/polity-codex', label: 'Polity Codex →', extraHref: '/chronicle', extraLabel: 'Constitution Timeline →' },
  economy: { href: '/guides/indian-economy', label: 'Economy Guide →', extraHref: '/stats', extraLabel: 'India & Mizoram Stats →' },
  science: { href: '/guides/general-science', label: 'Science Guide →' },
  environment: { href: '/atlas', label: 'Sanctuaries & Parks Map →', extraHref: '/guides/geography-essentials', extraLabel: 'Geography & Env Guide →' },
  'current-affairs': { href: '/daily-brief', label: 'Open Daily Brief →' },
}

const SHELF_STAMPS: Record<string, { code: string; slot: number }> = {
  'mizoram-gk': { code: 'MIZ', slot: 2 },
  geography: { code: 'GEO', slot: 0 },
  history: { code: 'HIS', slot: 4 },
  polity: { code: 'POL', slot: 1 },
  economy: { code: 'ECO', slot: 3 },
  science: { code: 'SCI', slot: 5 },
  environment: { code: 'ENV', slot: 3 },
  'current-affairs': { code: 'CA', slot: 4 },
}

type ShelfView = 'practice' | 'notes' | 'discussions'

export default function LibraryShelf() {
  const { shelfId = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const rawView = params.get('view') || 'practice'
  const view: ShelfView =
    rawView === 'notes' || rawView === 'discussions' ? rawView : 'practice'

  const [shelf, setShelf] = useState<ShelfDetail | null>(null)
  const [materials, setMaterials] = useState<{ items: MaterialItem[]; total: number } | null>(null)
  const [feed, setFeed] = useState<CommunityFeedResponse | null>(null)
  const [error, setError] = useState('')
  const [auxLoading, setAuxLoading] = useState(false)

  useEffect(() => {
    let live = true
    setShelf(null)
    setError('')
    getLibraryShelf(shelfId)
      .then((r) => {
        if (live) setShelf(r)
      })
      .catch((e) => {
        if (live) setError((e as Error).message || 'Could not load topic shelf.')
      })
    return () => {
      live = false
    }
  }, [shelfId])

  useEffect(() => {
    if (view === 'practice') return
    let live = true
    setAuxLoading(true)
    const req =
      view === 'notes'
        ? contentRequest<{ items: MaterialItem[]; total: number }>(
            '/materials?' + new URLSearchParams({ shelf_id: shelfId, offset: '0', limit: '20' }),
          ).then((r) => live && setMaterials(r))
        : getCommunityFeed('questions', 0, 'all', shelfId).then((r) => live && setFeed(r))
    req
      .catch(() => {})
      .finally(() => live && setAuxLoading(false))
    return () => {
      live = false
    }
  }, [shelfId, view])

  const setView = (nextView: ShelfView) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev)
      if (nextView === 'practice') next.delete('view')
      else next.set('view', nextView)
      return next
    })
  }

  const stamp = SHELF_STAMPS[shelfId] || { code: shelfId.slice(0, 3).toUpperCase(), slot: 1 }
  const links = SHELF_LINKS[shelfId]

  if (error) {
    return (
      <div className="fexam">
        <div className="fexam-wrap" style={{ paddingTop: 32 }}>
          <Link to="/library" className="fexam-back">← Study library</Link>
          <div className="fexam-card" style={{ padding: 24, marginTop: 16 }}>
            <h2 style={{ margin: '0 0 8px' }}>Topic shelf unavailable</h2>
            <p className="fexam-muted">{error}</p>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="fexam" data-screen="library-shelf">
      <div className="fexam-head">
        <div className="fexam-wrap fexam-head-in">
          <Link to="/library" className="fexam-back">← Study library</Link>
          <div className="fexam-id">
            <span
              className="fexam-stamp"
              style={{ background: `var(--subj-${stamp.slot}-bg)`, color: `var(--subj-${stamp.slot}-ink)` }}
            >
              {stamp.code}
            </span>
            <div className="fexam-titles">
              <span className="fexam-eyebrow">GK &amp; GS topic volume · All MPSC exams</span>
              <h1>{shelf?.title || shelfId.replace(/-/g, ' ')}</h1>
              <span className="fexam-lead">
                {shelf?.description || 'Verified MPSC past questions grouped by topic across all exams.'}
              </span>
            </div>
            <div className="fexam-actions">
              {links && (
                <Link to={links.href} className="fexam-btn is-ghost" style={{ textDecoration: 'none' }}>
                  {links.label}
                </Link>
              )}
              {links?.extraHref && links?.extraLabel && (
                <Link to={links.extraHref} className="fexam-btn is-ghost" style={{ textDecoration: 'none' }}>
                  {links.extraLabel}
                </Link>
              )}
            </div>
          </div>

          {shelfId === 'current-affairs' && (
            <div
              className="fexam-card"
              role="note"
              style={{
                padding: '10px 14px',
                fontSize: 13.5,
                background: 'rgba(180, 120, 24, 0.08)',
                borderColor: 'rgba(180, 120, 24, 0.28)',
              }}
            >
              These are historical exam questions. Answer in the context of the original paper year; open Daily Brief for current updates.
            </div>
          )}

          <nav role="tablist" aria-label="Topic shelf sections" className="fexam-tabs">
            {(
              [
                ['practice', 'Practice'],
                ['notes', 'Study notes'],
                ['discussions', 'Discussions'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={view === id}
                className={view === id ? 'is-on' : ''}
                onClick={() => setView(id)}
              >
                {label}
              </button>
            ))}
          </nav>
        </div>
      </div>

      <div className={'fexam-wrap fexam-body' + (view === 'practice' ? ' is-wide' : '')}>
        <main className="fexam-main-col">
          {view === 'practice' && (
            <Suspense fallback={<div className="fexam-skel" style={{ height: 340 }} />}>
              <ExamPractice
                key={'shelf:' + shelfId}
                collectionId={'shelf:' + shelfId}
                shelfId={shelfId}
                sections={[]}
                title={shelf?.title || shelfId.replace(/-/g, ' ')}
                hasWritten={true}
              />
            </Suspense>
          )}

          {view === 'notes' && (
            <div className="fexam-stack is-tight">
              {auxLoading && <div className="fexam-skel" style={{ height: 180 }} />}
              {!auxLoading && (!materials || materials.items.length === 0) && (
                <div className="fexam-card" style={{ padding: 24 }}>
                  <p className="fexam-muted">
                    No community study notes linked to this topic yet.{' '}
                    <Link to="/guides">Browse official Concept Guides →</Link>
                  </p>
                </div>
              )}
              {materials?.items.map((item) => (
                <MaterialCard key={item.id} item={item} />
              ))}
            </div>
          )}

          {view === 'discussions' && (
            <div className="fexam-stack is-tight">
              {auxLoading && <div className="fexam-skel" style={{ height: 180 }} />}
              {!auxLoading && (!feed || feed.items.length === 0) && (
                <div className="fexam-card" style={{ padding: 24 }}>
                  <p className="fexam-muted">No discussions on this topic yet. Open any question in Practice to ask or discuss.</p>
                </div>
              )}
              {feed?.items.map((item) => (
                <article key={item.id} className="fexam-card" style={{ padding: 18 }}>
                  <div className="fexam-muted" style={{ fontSize: 12.5 }}>
                    <strong style={{ color: 'var(--text-primary)' }}>{item.author || 'Learner'}</strong>
                    {item.question ? ` · ${item.question}` : ''}
                  </div>
                  <p style={{ margin: '8px 0 0', fontSize: 14.5, lineHeight: 1.55 }}>{item.body}</p>
                  {item.question_id && (
                    <Link
                      to={`/bank/${encodeURIComponent(item.question_id)}`}
                      className="fexam-link-btn"
                      style={{ marginTop: 8, textDecoration: 'none' }}
                    >
                      Open question →
                    </Link>
                  )}
                </article>
              ))}
            </div>
          )}
        </main>
      </div>
    </div>
  )
}
