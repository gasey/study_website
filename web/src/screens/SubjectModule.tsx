import '../styles/exam-experience.css'
import '../styles/exam-overview.css'
import '../styles/finna-exam.css'
import { lazy, Suspense, useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import CurrentAffairsHub, { CURRENT_AFFAIRS_EXAM_OPTIONS } from '../components/CurrentAffairsHub'
import { getCollection, type CollectionDetail } from '../lib/api'
import { examCard } from '../lib/examBoard'

const ExamPractice = lazy(() => import('./ExamPractice'))

const ALLOWED_CA_EXAMS = new Set(
  CURRENT_AFFAIRS_EXAM_OPTIONS.map(([id]) => id).filter(Boolean),
)

const SUBJECT_META: Record<
  string,
  {
    collectionId: string
    eyebrow: string
    subtitle: string
    guideHref?: string
    guideLabel?: string
    extraHref?: string
    extraLabel?: string
    datedNotice?: string
  }
> = {
  reasoning: {
    collectionId: 'subject-reasoning',
    eyebrow: 'Cross-exam subject book · All MPSC exams',
    subtitle: 'Verbal, non-verbal, series, coding-decoding, syllogism, blood relations & analytical reasoning from every MPSC exam.',
    guideHref: '/guides/reasoning-aptitude',
    guideLabel: 'Open Reasoning Guide →',
  },
  mathematics: {
    collectionId: 'subject-mathematics',
    eyebrow: 'Cross-exam subject book · All MPSC exams',
    subtitle: 'Simple arithmetic, percentages, ratio, profit & loss, interest, time & work, algebra, mensuration & geometry with formula cards.',
    guideHref: '/guides/maths-and-arithmetic',
    guideLabel: 'Open Arithmetic Guide →',
  },
  english: {
    collectionId: 'subject-english',
    eyebrow: 'Cross-exam subject book · All MPSC exams',
    subtitle: 'Grammar, tenses, voice, vocabulary, idioms, synonyms, antonyms, sentence correction & comprehension across all MPSC papers.',
    guideHref: '/guides/tenses-and-voice',
    guideLabel: 'Open English Guide →',
    extraHref: '/vocabulary',
    extraLabel: 'Vocabulary Builder →',
  },
  'gk-gs': {
    collectionId: 'subject-gk-gs',
    eyebrow: 'Cross-exam subject book · All MPSC exams',
    subtitle: 'Indian History, Polity, Economy, Geography, Environment, Science & General Awareness combined across Gazetted & Non-Gazetted exams.',
    guideHref: '/guides',
    guideLabel: 'Concept Guides →',
    extraHref: '/atlas',
    extraLabel: 'Interactive Atlas →',
  },
  mizo: {
    collectionId: 'subject-mizo',
    eyebrow: 'Cross-exam subject book · Mizoram heritage',
    subtitle: 'Mizo society, culture, heritage, literature, grammar & Mizoram history collected from MCS, UDC, LDC, Group B & allied MPSC exams.',
    guideHref: '/library/topics/mizoram-gk',
    guideLabel: 'Mizoram Acts & Administration →',
    extraHref: '/atlas',
    extraLabel: 'Mizoram Atlas →',
  },
  'current-affairs': {
    collectionId: 'subject-current-affairs',
    eyebrow: 'Cross-exam subject book · Dated PYQs',
    subtitle: 'Current events asked in past MPSC papers, paired with year context and daily updates.',
    guideHref: '/daily-brief',
    guideLabel: 'Open Daily Brief →',
    extraHref: '/stats',
    extraLabel: 'India & Mizoram Stats →',
  },
}

export default function SubjectModule() {
  const { id = '' } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const slug = id.replace(/^subject-/, '')
  const isCurrentAffairs = slug === 'current-affairs'
  const meta = SUBJECT_META[slug]
  const collectionId = meta?.collectionId || (id.startsWith('subject-') ? id : `subject-${id}`)

  const rawExamFilter = searchParams.get('exam_filter') || ''
  const examFilter = isCurrentAffairs && ALLOWED_CA_EXAMS.has(rawExamFilter) ? rawExamFilter : ''

  const handleExamFilterChange = (examId: string) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (examId && ALLOWED_CA_EXAMS.has(examId)) next.set('exam_filter', examId)
        else next.delete('exam_filter')
        next.delete('offset')
        return next
      },
      { replace: true },
    )
  }

  const [c, setC] = useState<CollectionDetail | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    setC(null)
    setError('')
    getCollection(collectionId)
      .then((res) => {
        if (live) setC(res)
      })
      .catch((e) => {
        if (live) setError((e as Error).message || 'Could not load this subject.')
      })
    return () => {
      live = false
    }
  }, [collectionId])

  if (error) {
    return (
      <div className="fexam">
        <div className="fexam-wrap" style={{ paddingTop: 32 }}>
          <Link to="/library" className="fexam-back">← Study library</Link>
          <div className="fexam-card" style={{ padding: 24, marginTop: 16 }}>
            <h2 style={{ margin: '0 0 8px' }}>Could not open subject</h2>
            <p className="fexam-muted">{error}</p>
          </div>
        </div>
      </div>
    )
  }

  const card = c ? examCard(c) : null

  return (
    <div className="fexam" data-screen="subject-module">
      <div className="fexam-head">
        <div className="fexam-wrap fexam-head-in" style={{ paddingBottom: 20 }}>
          <Link to="/library" className="fexam-back">← Study library</Link>
          <div className="fexam-id">
            {card && (
              <span
                className="fexam-stamp"
                style={{ background: `var(--subj-${card.slot}-bg)`, color: `var(--subj-${card.slot}-ink)` }}
              >
                {card.short}
              </span>
            )}
            <div className="fexam-titles">
              <span className="fexam-eyebrow">{meta?.eyebrow || 'Cross-exam subject book'}</span>
              <h1>{c ? c.title : slug.replace(/-/g, ' ')}</h1>
              <span className="fexam-lead">
                {meta?.subtitle || 'Verified past questions from every MPSC exam in one searchable workspace.'}
                {c ? ` · ${c.questions.toLocaleString('en-IN')} questions` : ''}
              </span>
            </div>
            <div className="fexam-actions">
              {meta?.guideHref && meta?.guideLabel && (
                <Link to={meta.guideHref} className="fexam-btn is-ghost" style={{ textDecoration: 'none' }}>
                  {meta.guideLabel}
                </Link>
              )}
              {meta?.extraHref && meta?.extraLabel && (
                <Link to={meta.extraHref} className="fexam-btn is-ghost" style={{ textDecoration: 'none' }}>
                  {meta.extraLabel}
                </Link>
              )}
            </div>
          </div>
          {meta?.datedNotice && (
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
              {meta.datedNotice}
            </div>
          )}
        </div>
      </div>

      <div className="fexam-wrap fexam-body is-wide">
        <main className="fexam-main-col">
          {!c ? (
            <div className="fexam-skel" style={{ height: 340 }} />
          ) : (
            <>
              {isCurrentAffairs && (
                <CurrentAffairsHub
                  totalQuestions={c.questions}
                  examFilter={examFilter}
                  onExamFilterChange={handleExamFilterChange}
                />
              )}
              <Suspense fallback={<div className="fexam-skel" style={{ height: 340 }} />}>
                <ExamPractice
                  key={isCurrentAffairs && examFilter ? `${c.id}:${examFilter}` : c.id}
                  collectionId={isCurrentAffairs && examFilter ? examFilter : c.id}
                  sections={isCurrentAffairs && examFilter ? [] : c.section_list}
                  title={c.title}
                  hasWritten={false}
                  lockedTopicIds={isCurrentAffairs && examFilter ? ['gk-gs:current-affairs'] : undefined}
                  defaultOrder={isCurrentAffairs ? 'newest' : 'mixed'}
                  hideTopicRail={isCurrentAffairs}
                />
              </Suspense>
            </>
          )}
        </main>
      </div>
    </div>
  )
}
