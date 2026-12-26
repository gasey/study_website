import type { CSSProperties, ReactNode } from 'react'
import { Link } from 'react-router-dom'
import ConceptBook, { type BookTone, bookToneFor } from './ConceptBook'
import { moduleHref, type Collection, type ExamProgressSummary } from '../lib/api'

const RR_PALETTE: { h: number; c: number; l: string; light: boolean; art: string }[] = [
  { h: 245, c: 0.09, l: '36%', light: true, art: 'sun' },
  { h: 165, c: 0.08, l: '38%', light: true, art: 'arch' },
  { h: 295, c: 0.07, l: '34%', light: true, art: 'rings' },
  { h: 28, c: 0.14, l: '56%', light: true, art: 'horizon' },
  { h: 48, c: 0.13, l: '62%', light: false, art: 'sun' },
  { h: 185, c: 0.08, l: '42%', light: true, art: 'arch' },
]

interface SubjectBookMeta {
  title: string
  subtitle: string
  peek: string
  tone: BookTone
  vol: string
  /** Taxonomy subject_id prefixes that match this book for Focus highlighting. */
  matchTokens: string[]
}

const SUBJECT_BOOK_META: Record<string, SubjectBookMeta> = {
  'subject-gk-gs': {
    title: 'General Knowledge & Studies',
    subtitle: 'Polity, history, economy, geography, general science & environment from all MPSC exams.',
    peek: 'All MPSC GK & GS past questions combined into one volume.',
    tone: 'cobalt',
    vol: 'Vol. I',
    matchTokens: ['gk', 'general', 'polity', 'history', 'geography', 'economy', 'science'],
  },
  'subject-english': {
    title: 'English',
    subtitle: 'Grammar, comprehension, idioms, vocabulary & usage from real papers.',
    peek: 'Practise grammar and past English sets from UDC, LDC & MCS together.',
    tone: 'teal',
    vol: 'Vol. II',
    matchTokens: ['english', 'grammar', 'vocab'],
  },
  'subject-mathematics': {
    title: 'Mathematics & Arithmetic',
    subtitle: 'Quantitative aptitude, percentages, ratios, algebra & geometry.',
    peek: 'Worked quantitative questions combined from past recruitment papers.',
    tone: 'plum',
    vol: 'Vol. III',
    matchTokens: ['math', 'arith', 'quant'],
  },
  'subject-reasoning': {
    title: 'Reasoning & Aptitude',
    subtitle: 'Logical sequences, syllogisms, coding & analytical puzzles.',
    peek: 'Build speed on recurring MPSC reasoning & aptitude patterns.',
    tone: 'amber',
    vol: 'Vol. IV',
    matchTokens: ['reason', 'aptitude', 'logic', 'csat'],
  },
  'subject-mizo': {
    title: 'Mizo & Mizoram Heritage',
    subtitle: 'All 5 MPSC Mizo units: society & heritage, history, state geography/polity, literature & language.',
    peek: 'Every MPSC Mizo & Mizoram heritage question across MCS, UDC, LDC & Group B.',
    tone: 'terracotta',
    vol: 'Vol. V',
    matchTokens: ['mizo'],
  },
  'subject-current-affairs': {
    title: 'Current Affairs · Dated & Updated',
    subtitle: 'Dated exam facts with verified Then vs Now updates & official India/Mizoram stats.',
    peek: 'Every MPSC current affairs question with historical year badges and live fact updates.',
    tone: 'plum',
    vol: 'Vol. VI',
    matchTokens: ['current', 'affairs', 'news', 'gk'],
  },
}

const ORDER = [
  'subject-gk-gs',
  'subject-english',
  'subject-mathematics',
  'subject-reasoning',
  'subject-mizo',
  'subject-current-affairs',
]

function isBookFocused(collectionId: string, focusedIds: string[]): boolean {
  if (!focusedIds.length) return false
  const meta = SUBJECT_BOOK_META[collectionId]
  const lowered = focusedIds.map((id) => id.toLowerCase())
  const slug = collectionId.replace(/^subject-/, '').toLowerCase()
  if (lowered.some((id) => id === slug || id.includes(slug))) return true
  if (!meta) return false
  return lowered.some((id) => meta.matchTokens.some((tok) => id.includes(tok)))
}

export default function SubjectBookshelf({
  subjects,
  progress,
  focusedSubjectIds = [],
  variant = 'featured',
  eyebrow = 'All-exam subject books',
  heading = 'Study a subject once for every exam',
  subtitle,
  action,
  footer,
}: {
  subjects: Collection[]
  progress?: Record<string, ExamProgressSummary>
  focusedSubjectIds?: string[]
  variant?: 'featured' | 'compact' | 'reading-room'
  eyebrow?: string
  heading?: string
  subtitle?: string
  action?: ReactNode
  footer?: ReactNode
}) {
  if (!subjects.length) return null

  const resolvedSubtitle =
    subtitle === undefined
      ? `Questions from UDC, LDC, MCS, Group B and other MPSC exams combined into ${subjects.length} subject ${subjects.length === 1 ? 'book' : 'books'} — pull any volume open to practise.`
      : subtitle

  const ordered = [...subjects].sort((a, b) => {
    const ia = ORDER.indexOf(a.id)
    const ib = ORDER.indexOf(b.id)
    if (ia >= 0 && ib >= 0) return ia - ib
    if (ia >= 0) return -1
    if (ib >= 0) return 1
    return b.questions - a.questions
  })

  const totalQs = ordered.reduce((sum, s) => sum + (s.questions || 0), 0)
  const isCompact = variant === 'compact'

  if (variant === 'reading-room') {
    const startedCount = ordered.filter((s) => (progress?.[s.id]?.unique_questions || 0) > 0).length
    const rows: Collection[][] = []
    for (let i = 0; i < ordered.length; i += 2) {
      rows.push(ordered.slice(i, i + 2))
    }

    return (
      <aside aria-label="Subject-wise Reading Room bookshelf" className="rr-bookcase">
        <header className="rr-bar">
          <div>
            <span className="cr-eyebrow">{eyebrow}</span>
            <h2 className="rr-title">{heading}</h2>
          </div>
          <p className="rr-count">
            <span className="rr-spines" aria-hidden="true">
              {ordered.map((s, idx) => {
                const pal = RR_PALETTE[idx % RR_PALETTE.length]
                const active = (progress?.[s.id]?.unique_questions || 0) > 0
                return (
                  <i
                    key={s.id}
                    className={`rr-spine${active ? ' is-started' : ''}`}
                    style={
                      {
                        '--h': pal.h,
                        '--c': pal.c,
                        '--l': pal.l,
                      } as CSSProperties
                    }
                  />
                )
              })}
            </span>
            <span className="rr-tally">
              {startedCount > 0
                ? `${startedCount} of ${ordered.length} started`
                : `${ordered.length} books · ${totalQs.toLocaleString('en-IN')} Qs`}
            </span>
          </p>
        </header>

        <div className="rr-shelf" aria-label="Subject books">
          {rows.map((pair, rIdx) => (
            <div key={rIdx} className="rr-row">
              {pair.map((s, cIdx) => {
                const idx = rIdx * 2 + cIdx
                const meta = SUBJECT_BOOK_META[s.id]
                const pal = RR_PALETTE[idx % RR_PALETTE.length]
                const prog = progress?.[s.id]
                const pct =
                  prog && s.questions > 0
                    ? Math.min(100, Math.round((prog.unique_questions / s.questions) * 100))
                    : 0
                const done = pct >= 80
                const fav = isBookFocused(s.id, focusedSubjectIds)
                const styleVars = {
                  '--h': pal.h,
                  '--c': pal.c,
                  '--l': pal.l,
                } as CSSProperties
                return (
                  <Link
                    key={s.id}
                    to={moduleHref(s)}
                    className={`rr-book${done ? ' is-done' : ''}${fav ? ' is-fav' : ''}`}
                    aria-label={`${meta?.title || s.title} (${s.questions.toLocaleString('en-IN')} questions)`}
                  >
                    <span className="rr-under" style={styleVars} aria-hidden="true">
                      <i className="rr-slab s4" />
                      <i className="rr-slab s3" />
                      <i className="rr-slab s2" />
                      <i className="rr-slab s1" />
                    </span>
                    <span
                      className={`rr-cover p-${pal.art}${pal.light ? ' is-light' : ''}`}
                      style={styleVars}
                    >
                      <i className="rr-art" aria-hidden="true" />
                      <span className="rr-vol">{meta?.vol || `Vol. ${idx + 1}`}</span>
                      <b>{meta?.title || s.title}</b>
                      <small>
                        {s.questions.toLocaleString('en-IN')} Qs{pct > 0 ? ` · ${pct}%` : ''}
                      </small>
                    </span>
                    {(done || fav) && (
                      <span className="rr-marks" aria-hidden="true">
                        {done && <i className="rr-mark done">✓</i>}
                        {fav && <i className="rr-mark fav">★</i>}
                      </span>
                    )}
                  </Link>
                )
              })}
            </div>
          ))}
        </div>

        {action && <div className="rr-foot">{action}</div>}
      </aside>
    )
  }

  return (
    <section
      aria-label="All-exam subject bookshelf"
      className={`bk-shelf-wrap sb-shelf${isCompact ? ' is-compact' : ''}`}
    >
      <div className="bk-shelf-head">
        <div className="min-w-0">
          <span className="cr-eyebrow">{eyebrow}</span>
          <h2>{heading}</h2>
          {resolvedSubtitle && <p className="sb-shelf-sub">{resolvedSubtitle}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {!isCompact && (
            <span className="finna-st-pill finna-st-pill--teal">
              {ordered.length} books · {totalQs.toLocaleString('en-IN')} Qs
            </span>
          )}
          {action}
        </div>
      </div>

      <div className={`bk-shelf-grid sb-shelf-grid${isCompact ? ' is-compact' : ''}`}>
        {ordered.map((s, idx) => {
          const meta = SUBJECT_BOOK_META[s.id]
          const prog = progress?.[s.id]
          const pct =
            prog && s.questions > 0
              ? Math.min(100, Math.round((prog.unique_questions / s.questions) * 100))
              : null
          const highlighted = isBookFocused(s.id, focusedSubjectIds)
          return (
            <ConceptBook
              key={s.id}
              to={moduleHref(s)}
              title={meta?.title || s.title}
              subtitle={meta?.subtitle}
              eyebrow={highlighted ? '★ Focus' : meta?.vol || `Vol. ${idx + 1}`}
              meta={`${s.questions.toLocaleString('en-IN')} Qs`}
              peekTitle="All-exam volume"
              peekNote={meta?.peek || 'Practise questions from every MPSC exam in one volume.'}
              tone={meta?.tone || bookToneFor(s.id || s.title, idx)}
              compact={isCompact}
              progressPct={pct}
              highlighted={highlighted}
            />
          )
        })}
      </div>

      <div className="bk-shelf-ledge" aria-hidden="true" />

      {footer && <div className="sb-shelf-footer">{footer}</div>}
    </section>
  )
}
