import '../styles/exam-experience.css'
import '../styles/exam-overview.css'
import '../styles/finna-exam.css'
import { lazy, Suspense, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { getProgress, listTaxonomy, type Progress, type TaxonomyFacet } from '../lib/api'

const ExamPractice = lazy(() => import('./ExamPractice'))

export default function LibrarySubject() {
  const { subjectId: rawSubjectId = '', shelfId = '' } = useParams()
  const subjectId = rawSubjectId || shelfId
  const [facets, setFacets] = useState<TaxonomyFacet[]>([])
  const [progress, setProgress] = useState<Progress | null>(null)

  useEffect(() => {
    let live = true
    listTaxonomy('all', subjectId === 'gk-gs')
      .then((rows) => {
        if (live) setFacets(rows)
      })
      .catch(() => {})
    getProgress()
      .then((p) => {
        if (live) setProgress(p)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [subjectId])

  const subject = facets.find((f) => f.subject_id === subjectId)
  const title =
    subject?.subject ||
    subjectId
      .replace(/-/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase())
  const stats = progress?.subjects.find((s) => s.subject_id === subjectId)
  const code = title
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 3)
    .map((w) => w[0])
    .join('')
    .toUpperCase() || 'SUB'

  return (
    <div className="fexam" data-screen="library-subject">
      <div className="fexam-head">
        <div className="fexam-wrap fexam-head-in" style={{ paddingBottom: 20 }}>
          <Link to="/library" className="fexam-back">← Study library</Link>
          <div className="fexam-id">
            <span className="fexam-stamp" style={{ background: 'var(--subj-1-bg)', color: 'var(--subj-1-ink)' }}>
              {code}
            </span>
            <div className="fexam-titles">
              <span className="fexam-eyebrow">Bank subject · All MPSC exams</span>
              <h1>{title}</h1>
              <span className="fexam-lead">
                Practise past questions for {title} across all MPSC papers with topic filters, search and checked answers.
                {stats && stats.unique_questions > 0
                  ? ` · ${stats.unique_questions.toLocaleString('en-IN')} answered (${stats.answered ? Math.round((stats.correct / stats.answered) * 100) : 0}% right)`
                  : ''}
              </span>
            </div>
          </div>
        </div>
      </div>

      <div className="fexam-wrap fexam-body is-wide">
        <main className="fexam-main-col">
          <Suspense fallback={<div className="fexam-skel" style={{ height: 340 }} />}>
            <ExamPractice
              key={'subject:' + subjectId}
              collectionId={'subject-bank:' + subjectId}
              lockedSubjectId={subjectId}
              sections={[]}
              title={title}
              hasWritten={true}
            />
          </Suspense>
        </main>
      </div>
    </div>
  )
}
