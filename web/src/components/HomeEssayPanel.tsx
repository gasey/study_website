import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { getEssayCatalog, type EssayCatalog, type EssayPromptItem } from '../lib/api'
import {
  ESSAY_KIND_META,
  ESSAY_THEME_RULES,
  detectEssayThemes,
  essayPromptHeadline,
  extractEssayTopicChoices,
  shortEssayExamLabel,
  type EssayKind,
} from '../lib/essayTopics'

interface Props {
  retry?: number
}

const DEFAULT_VISIBLE = 3
const EXPANDED_VISIBLE = 6

export default function HomeEssayPanel({ retry = 0 }: Props) {
  const [expanded, setExpanded] = useState(false)
  const [catalog, setCatalog] = useState<EssayCatalog | null>(null)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [kind, setKind] = useState<EssayKind>('essay')
  const [theme, setTheme] = useState<string>('all')
  const [showMore, setShowMore] = useState(false)
  const loadedRetryRef = useRef<number | null>(null)

  useEffect(() => {
    if (!expanded) return
    if (loadedRetryRef.current === retry) return
    let live = true
    setLoading(true)
    setFailed(false)
    getEssayCatalog('essay', { include_prompts: true })
      .then((res) => {
        if (!live) return
        loadedRetryRef.current = retry
        setCatalog(res)
        const order: EssayKind[] = ['essay', 'letter', 'precis', 'comprehension']
        const firstNonEmpty = order.find((k) => (res.kinds[k] || 0) > 0) || 'essay'
        setKind((prev) => ((res.kinds[prev] || 0) > 0 ? prev : firstNonEmpty))
        setLoading(false)
      })
      .catch(() => {
        if (!live) return
        setFailed(true)
        setLoading(false)
      })
    return () => {
      live = false
    }
  }, [expanded, retry])

  const allPrompts = catalog?.prompts || []
  const kindCounts = catalog?.kinds
  const totalWriting = kindCounts
    ? kindCounts.essay + kindCounts.letter + kindCounts.precis + kindCounts.comprehension
    : 0

  const modePrompts = useMemo(
    () => allPrompts.filter((p) => p.essay_kind === kind),
    [allPrompts, kind],
  )

  const themeStats = useMemo(() => {
    const counts = new Map<string, number>()
    for (const p of modePrompts) {
      for (const tid of detectEssayThemes(p.question)) {
        counts.set(tid, (counts.get(tid) || 0) + 1)
      }
    }
    return ESSAY_THEME_RULES.map((rule) => ({
      id: rule.id,
      short: rule.short,
      label: rule.label,
      count: counts.get(rule.id) || 0,
    }))
      .filter((t) => t.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, 5)
  }, [modePrompts])

  const filtered = useMemo(() => {
    if (theme === 'all') return modePrompts
    return modePrompts.filter((p) => detectEssayThemes(p.question).includes(theme))
  }, [modePrompts, theme])

  const visibleCount = showMore ? EXPANDED_VISIBLE : DEFAULT_VISIBLE
  const visiblePrompts = filtered.slice(0, visibleCount)
  const activeKindMeta = ESSAY_KIND_META.find((m) => m.id === kind) || ESSAY_KIND_META[0]
  const activeKindTotal = kindCounts ? kindCounts[kind] || filtered.length : filtered.length

  return (
    <section
      className={'fhome-panel fhome-essay-panel' + (expanded ? ' is-expanded' : ' is-collapsed')}
      aria-labelledby="home-essay-heading"
    >
      <div className="fhome-panel-head fhome-essay-head">
        <div className="fhome-essay-head-copy">
          <span className="fhome-eyebrow fhome-eyebrow--violet">Writing Studio · Past Papers</span>
          <h2 id="home-essay-heading" className="fhome-panel-title">
            Essay &amp; writing practice
          </h2>
          <p className="fhome-panel-sub">
            Past MPSC essays, official letters, précis &amp; passages with word targets and timer.
          </p>
        </div>
        <div className="fhome-panel-actions fhome-essay-head-actions">
          <Link to={`/essay?kind=${kind}`} className="fhome-essay-studio-btn">
            Open Studio →
          </Link>
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls="home-essay-prompts-body"
            className={'fhome-essay-toggle' + (expanded ? ' is-open' : '')}
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? 'Fold ▲' : 'Expand prompts ▾'}
          </button>
        </div>
      </div>

      {expanded && (
        <div id="home-essay-prompts-body" className="fhome-essay-body">
          {/* Mode tabs with live counts */}
          {kindCounts && totalWriting > 0 && (
            <div className="fhome-essay-tabs" role="tablist" aria-label="Writing format">
              {ESSAY_KIND_META.filter((m) => (kindCounts[m.id] || 0) > 0).map((m) => {
                const active = kind === m.id
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={'fhome-essay-tab' + (active ? ' is-active' : '')}
                    onClick={() => {
                      setKind(m.id)
                      setTheme('all')
                      setShowMore(false)
                    }}
                  >
                    <span>{m.short}</span>
                    <span className="fhome-essay-tab-count">{kindCounts[m.id]}</span>
                  </button>
                )
              })}
            </div>
          )}

          {/* Recurring theme filter strip */}
          {!loading && themeStats.length > 0 && (
            <div className="fhome-essay-themes" role="group" aria-label="Filter by recurring theme">
              <button
                type="button"
                aria-pressed={theme === 'all'}
                className={'fhome-theme-chip' + (theme === 'all' ? ' is-active' : '')}
                onClick={() => {
                  setTheme('all')
                  setShowMore(false)
                }}
              >
                All themes
              </button>
              {themeStats.map((t) => {
                const active = theme === t.id
                return (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={active}
                    title={t.label}
                    className={'fhome-theme-chip' + (active ? ' is-active' : '')}
                    onClick={() => {
                      setTheme(active ? 'all' : t.id)
                      setShowMore(false)
                    }}
                  >
                    <span>{t.short}</span>
                    <span className="fhome-theme-chip-n">{t.count}</span>
                  </button>
                )
              })}
            </div>
          )}

          {/* Prompt cards */}
          {loading ? (
            <div className="fhome-essay-list" aria-hidden="true">
              {[1, 2, 3].map((i) => (
                <div key={i} className="fhome-essay-card fhome-skel" />
              ))}
            </div>
          ) : failed || totalWriting === 0 ? (
            <div className="fhome-empty-box">
              <p>
                {failed
                  ? 'Past essay prompts could not load right now.'
                  : 'No past writing prompts are published yet.'}
              </p>
              <Link to="/essay" className="fhome-head-link">
                Open Writing Studio →
              </Link>
            </div>
          ) : visiblePrompts.length === 0 ? (
            <div className="fhome-empty-box">
              <p>No {activeKindMeta.label.toLowerCase()} match that theme filter.</p>
              <button type="button" className="fhome-link" onClick={() => setTheme('all')}>
                Show all {activeKindMeta.label.toLowerCase()}
              </button>
            </div>
          ) : (
            <div className="fhome-essay-list">
              {visiblePrompts.map((item) => (
                <EssayPromptCard key={item.id} item={item} />
              ))}
            </div>
          )}

          {/* Footer summary & expansion */}
          {!loading && totalWriting > 0 && visiblePrompts.length > 0 && (
            <div className="fhome-essay-foot">
              <span className="fhome-essay-foot-meta">
                Showing {visiblePrompts.length} of {theme === 'all' ? activeKindTotal : filtered.length}{' '}
                {activeKindMeta.label.toLowerCase()}
              </span>
              <div className="fhome-essay-foot-actions">
                {filtered.length > DEFAULT_VISIBLE && (
                  <button
                    type="button"
                    className="fhome-essay-more-btn"
                    onClick={() => setShowMore((s) => !s)}
                  >
                    {showMore
                      ? 'Show fewer'
                      : `Show ${Math.min(EXPANDED_VISIBLE, filtered.length) - DEFAULT_VISIBLE} more`}
                  </button>
                )}
                <Link to={`/essay?kind=${kind}`} className="fhome-head-link">
                  All {activeKindTotal} {activeKindMeta.label.toLowerCase()} →
                </Link>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

function EssayPromptCard({ item }: { item: EssayPromptItem }) {
  const choices = useMemo(() => extractEssayTopicChoices(item.question), [item.question])
  const examLabel = shortEssayExamLabel(item.exam)
  const paperMeta = [item.paper ? `Paper ${item.paper}` : null, item.qnum ? `Q${item.qnum}` : null]
    .filter(Boolean)
    .join(' · ')
  const draftHref = `/essay?kind=${item.essay_kind}&q=${encodeURIComponent(item.id)}`

  return (
    <article className="fhome-essay-card">
      <div className="fhome-essay-card-top">
        <div className="fhome-essay-badges">
          {item.year && <span className="fhome-essay-year">{item.year}</span>}
          <span className="fhome-essay-exam">{examLabel}</span>
          {paperMeta && <span className="fhome-essay-paper">{paperMeta}</span>}
        </div>
        <div className="fhome-essay-card-actions">
          <Link to={`/bank/${encodeURIComponent(item.id)}`} className="fhome-essay-quiet">
            View
          </Link>
          <Link to={draftHref} className="fhome-essay-draft">
            Draft →
          </Link>
        </div>
      </div>

      {choices.length >= 2 ? (
        <div className="fhome-essay-choices-wrap">
          <span className="fhome-essay-choices-label">
            Choose 1 of {choices.length} topics:
          </span>
          <ul className="fhome-essay-choices">
            {choices.slice(0, 3).map((ch, idx) => (
              <li key={idx}>
                <span className="fhome-essay-choice-idx">{String.fromCharCode(97 + idx)})</span>
                <span>{ch}</span>
              </li>
            ))}
          </ul>
          {choices.length > 3 && (
            <Link to={draftHref} className="fhome-essay-more-topics">
              +{choices.length - 3} more {choices.length - 3 === 1 ? 'topic' : 'topics'} in studio
            </Link>
          )}
        </div>
      ) : (
        <Link to={draftHref} className="fhome-essay-headline">
          {essayPromptHeadline(item.question, 165)}
        </Link>
      )}
    </article>
  )
}
