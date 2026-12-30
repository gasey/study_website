import '../styles/exam-experience.css'
import '../styles/exam-overview.css'
import '../styles/finna-exam.css'
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { getProgress, listTaxonomy, type Progress, type TaxonomyFacet } from '../lib/api'
import {
  COMPUTER_TRACK_IDS,
  COMPUTER_TRACKS,
  parseComputerTrack,
  type ComputerTrackId,
} from '../lib/computerLibrary'

const ExamPractice = lazy(() => import('./ExamPractice'))

export default function LibrarySubject() {
  const { subjectId: rawSubjectId = '', shelfId = '' } = useParams()
  const subjectId = rawSubjectId || shelfId
  const [params, setParams] = useSearchParams()
  const [facets, setFacets] = useState<TaxonomyFacet[]>([])
  const [progress, setProgress] = useState<Progress | null>(null)

  const isComputer = subjectId === 'computer-science'
  const track: ComputerTrackId = isComputer ? parseComputerTrack(params.get('track')) : 'all'
  const activeTrack = isComputer ? COMPUTER_TRACKS[track] : null

  const selectedTopicIds = useMemo(() => {
    const multi = params.get('topics')
    if (multi) {
      return Array.from(
        new Set(
          multi
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        ),
      )
    }
    const single = params.get('topic_id')?.trim()
    return single ? [single] : []
  }, [params])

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

  function selectTrack(nextTrack: ComputerTrackId) {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (nextTrack === 'all') next.delete('track')
        else next.set('track', nextTrack)
        next.delete('topics')
        next.delete('topic_id')
        next.delete('subtopics')
        next.delete('subtopic_id')
        next.delete('offset')
        return next
      },
      { replace: true },
    )
  }

  function toggleSyllabusTopic(topicId: string) {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        const current = prev.get('topics')
          ? prev
              .get('topics')!
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : prev.get('topic_id')?.trim()
            ? [prev.get('topic_id')!.trim()]
            : []
        next.delete('topic_id')
        next.delete('subtopics')
        next.delete('subtopic_id')
        next.delete('offset')
        if (current.length === 1 && current[0] === topicId) {
          next.delete('topics')
        } else {
          next.set('topics', topicId)
        }
        return next
      },
      { replace: true },
    )
  }

  function clearSyllabusTopics() {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete('topics')
        next.delete('topic_id')
        next.delete('subtopics')
        next.delete('subtopic_id')
        next.delete('offset')
        return next
      },
      { replace: true },
    )
  }

  const subject = facets.find((f) => f.subject_id === subjectId)
  const fallbackTitle =
    subject?.subject ||
    subjectId
      .replace(/-/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase())
  const title = activeTrack ? activeTrack.title : fallbackTitle
  const stats = progress?.subjects.find((s) => s.subject_id === subjectId)
  const code = isComputer
    ? 'CS'
    : title
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 3)
        .map((w) => w[0])
        .join('')
        .toUpperCase() || 'SUB'

  const statsSuffix =
    stats && stats.unique_questions > 0
      ? ` · ${stats.unique_questions.toLocaleString('en-IN')} answered (${stats.answered ? Math.round((stats.correct / stats.answered) * 100) : 0}% right)`
      : ''

  return (
    <div className="fexam" data-screen="library-subject">
      <div className="fexam-head">
        <div className="fexam-wrap fexam-head-in" style={{ paddingBottom: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            <Link to="/library" className="fexam-back">← Study library</Link>
            {isComputer && (
              <Link to="/guides/computer-fundamentals" className="fexam-back">
                Open Computer Fundamentals Guide →
              </Link>
            )}
          </div>
          <div className="fexam-id">
            <span className="fexam-stamp" style={{ background: 'var(--subj-1-bg)', color: 'var(--subj-1-ink)' }}>
              {code}
            </span>
            <div className="fexam-titles">
              <span className="fexam-eyebrow">
                {isComputer ? 'Computer · Official syllabus tracks' : 'Bank subject · All MPSC exams'}
              </span>
              <h1>{title}</h1>
              <span className="fexam-lead">
                {activeTrack
                  ? `${activeTrack.subtitle}${statsSuffix}`
                  : `Practise past questions for ${title} across all MPSC papers with topic filters, search and checked answers.${statsSuffix}`}
              </span>
            </div>
          </div>

          {activeTrack && (
            <>
              <nav aria-label="Computer syllabus tracks" className="fexam-seg" style={{ alignSelf: 'flex-start' }}>
                {COMPUTER_TRACK_IDS.map((id) => {
                  const cfg = COMPUTER_TRACKS[id]
                  const active = track === id
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={active}
                      className={active ? 'is-on' : ''}
                      onClick={() => selectTrack(id)}
                    >
                      {cfg.label}
                    </button>
                  )
                })}
              </nav>

              <div className="fexam-chips" role="group" aria-label="Computer syllabus units">
                <button
                  type="button"
                  aria-pressed={selectedTopicIds.length === 0}
                  className={`fexam-chip${selectedTopicIds.length === 0 ? ' is-on' : ''}`}
                  onClick={clearSyllabusTopics}
                >
                  All units ({activeTrack.syllabusTopics.length})
                </button>
                {activeTrack.syllabusTopics.map((unit) => {
                  const active = selectedTopicIds.includes(unit.id)
                  return (
                    <button
                      key={unit.id}
                      type="button"
                      aria-pressed={active}
                      className={`fexam-chip${active ? ' is-on' : ''}`}
                      onClick={() => toggleSyllabusTopic(unit.id)}
                    >
                      {unit.label}
                    </button>
                  )
                })}
              </div>
            </>
          )}
        </div>
      </div>

      <div className="fexam-wrap fexam-body is-wide">
        <div className="fexam-main-col">
          <Suspense fallback={<div className="fexam-skel" style={{ height: 340 }} />}>
            <ExamPractice
              key={isComputer ? `subject:${subjectId}:${track}` : `subject:${subjectId}`}
              collectionId={isComputer ? `subject-bank:${subjectId}:${track}` : `subject-bank:${subjectId}`}
              lockedSubjectId={subjectId}
              lockedCollectionIds={activeTrack?.collectionIds}
              lockedTopicIds={activeTrack?.topicIds}
              sections={[]}
              title={title}
              hasWritten={true}
            />
          </Suspense>
        </div>
      </div>
    </div>
  )
}
