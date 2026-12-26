import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  getExamStudyTopics,
  type CollectionDetail,
  type ExamStudyTopics,
} from '../../lib/api'
import { examGroups, matchesExamGroup } from '../../lib/groupBPreparation'
import { SunburstHeroCard } from './FlagshipPrimitives'

const COMMON_SUBJECTS = [
  {
    id: 'gk-gs',
    label: 'General Knowledge & GS',
    desc: 'Polity, history, geography, economy, current affairs & Mizoram GK.',
    accent: '#0A7D8C',
  },
  {
    id: 'english',
    label: 'General English',
    desc: 'Grammar, idioms, one-word substitution, comprehension & usage.',
    accent: '#2563EB',
  },
  {
    id: 'computer-science',
    label: 'Computer Basics',
    desc: 'MS Office, shortcuts, hardware, networking & internet essentials.',
    accent: '#7C3AED',
  },
  {
    id: 'mathematics',
    label: 'Simple Arithmetic',
    desc: 'Percentages, ratios, profit & loss, averages & mensuration.',
    accent: '#D97706',
  },
  {
    id: 'reasoning-and-aptitude',
    label: 'Reasoning & Aptitude',
    desc: 'Verbal logic, coding-decoding, series & data interpretation.',
    accent: '#059669',
  },
  {
    id: 'science',
    label: 'General Science',
    desc: 'Everyday physics, chemistry, biology & environment questions.',
    accent: '#0284C7',
  },
] as const

export default function GroupBCommandHub({
  collection,
  answeredCount,
  initialTopics = null,
}: {
  collection: CollectionDetail
  answeredCount: number | null
  initialTopics?: ExamStudyTopics | null
}) {
  const isNonGazetted = collection.id === 'group-b-non-gazetted'
  const [topics, setTopics] = useState<ExamStudyTopics | null>(initialTopics)
  const [trackTab, setTrackTab] = useState<'common' | 'post'>('common')
  const [postQuery, setPostQuery] = useState('')

  useEffect(() => {
    if (initialTopics) {
      setTopics(initialTopics)
      return
    }
    let live = true
    getExamStudyTopics(collection.id, 'common')
      .then((res) => {
        if (live) setTopics(res)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [collection.id, initialTopics])

  const subjectMap = useMemo(() => {
    const map = new Map<string, { questions: number; topTopics: string[] }>()
    for (const s of topics?.subjects || []) {
      map.set(s.id, {
        questions: s.questions,
        topTopics: (s.topics || []).slice(0, 3).map((t) => t.title),
      })
    }
    return map
  }, [topics])

  const posts = useMemo(() => examGroups(collection.paper_list), [collection.paper_list])

  const matchedPosts = useMemo(() => {
    const q = postQuery.trim()
    const list = q ? posts.filter((g) => matchesExamGroup(g, q)) : posts
    return list.slice(0, 8)
  }, [posts, postQuery])

  const visibleSubjects = useMemo(() => {
    const withCounts = COMMON_SUBJECTS.map((s) => ({
      ...s,
      count: subjectMap.get(s.id)?.questions ?? 0,
      topTopics: subjectMap.get(s.id)?.topTopics ?? [],
    }))
    const nonZero = withCounts.filter((s) => s.count > 0)
    return nonZero.length ? nonZero : withCounts.slice(0, 4)
  }, [subjectMap])

  const accent = isNonGazetted ? '#0F766E' : '#4338CA'
  const siblingHref = isNonGazetted
    ? '/exams/group-b-gazetted'
    : '/exams/group-b-non-gazetted'

  return (
    <div className="fm-hub">
      {/* Band 1: Sunburst Hero + 2-Track Student Selector ("Common Papers" vs "Find Your Post") */}
      <section
        className="fm-editorial-grid"
        aria-label={`${collection.title} Command Center`}
      >
        <SunburstHeroCard
          badge={
            isNonGazetted
              ? 'Group B · Non-Gazetted (MPSC)'
              : 'Group B · Gazetted (MPSC)'
          }
          title={isNonGazetted ? 'Group B Non-Gazetted' : 'Group B Gazetted'}
          subtitle={
            isNonGazetted
              ? 'One common GK, English & Computer foundation across Inspector, SI, Assistant, Auditor & Co-operative posts — plus post-specific past papers.'
              : 'Common General Studies & English foundation alongside department-specific and technical officer papers across Mizoram services.'
          }
          accent={accent}
          backgroundImage={
            isNonGazetted
              ? '/images/discover/atlas.webp'
              : '/images/discover/chronicle.webp'
          }
          topSlot={
            <Link
              to={siblingHref}
              className="rounded-full border border-white/25 bg-white/10 px-2.5 py-1 font-mono text-[11px] font-semibold text-white/95 hover:bg-white/20"
            >
              Switch to {isNonGazetted ? 'Gazetted' : 'Non-Gazetted'} ⇄
            </Link>
          }
          metrics={[
            {
              value: collection.scorable
                ? collection.scorable.toLocaleString('en-IN')
                : collection.questions.toLocaleString('en-IN'),
              label: 'Mock-ready MCQs',
            },
            {
              value: String(collection.paper_list.length),
              label: 'Past Booklets',
            },
            {
              value:
                answeredCount != null
                  ? answeredCount.toLocaleString('en-IN')
                  : String(posts.length),
              label: answeredCount != null ? 'Attempted' : 'Posts Covered',
            },
          ]}
          primaryCta={{
            label: 'Start Timed Mock →',
            to: `/practice?mode=mock&exam=${encodeURIComponent(collection.id)}`,
          }}
          secondaryCta={{
            label: 'Practice Common Qs',
            to: `/exams/${encodeURIComponent(collection.id)}?view=browse&content_scope=common`,
          }}
        />

        {/* Right Interactive Card: Clear 2-Track Student Picker */}
        <article className="fm-card">
          <div className="fm-card-body">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="fm-card-kicker">
                {trackTab === 'common'
                  ? 'Step 1 · Common Foundation'
                  : `Step 2 · ${posts.length} Posts & Departments`}
              </span>
              <div className="fm-seg-tabs" role="tablist" aria-label="Group B study path">
                <button
                  type="button"
                  role="tab"
                  aria-selected={trackTab === 'common'}
                  className={`fm-seg-tab${trackTab === 'common' ? ' is-active' : ''}`}
                  onClick={() => setTrackTab('common')}
                >
                  Common Papers
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={trackTab === 'post'}
                  className={`fm-seg-tab${trackTab === 'post' ? ' is-active' : ''}`}
                  onClick={() => setTrackTab('post')}
                >
                  Find Your Post
                </button>
              </div>
            </div>

            {trackTab === 'common' ? (
              <>
                <p className="fm-card-copy">
                  {isNonGazetted
                    ? 'Start here if you are preparing for combined Group B Non-Gazetted exams. Technical/trade papers are kept out of this common stream.'
                    : 'Start here for shared General Studies & General English papers across Gazetted posts without mixing in technical engineering or medical papers.'}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <Link
                    to={`/exams/${encodeURIComponent(collection.id)}?view=browse&content_scope=common&status=unseen#exam-question-browser`}
                    className="rounded-xl border border-hairline bg-canvas p-3 transition hover:border-ink"
                  >
                    <div className="font-mono text-[10.5px] font-bold uppercase text-exams-dark">
                      Untimed Drill
                    </div>
                    <div className="mt-0.5 text-sm font-bold text-ink">
                      Fresh Common Qs →
                    </div>
                  </Link>
                  <Link
                    to={`/exams/${encodeURIComponent(collection.id)}?view=topics&content_scope=common`}
                    className="rounded-xl border border-hairline bg-canvas p-3 transition hover:border-ink"
                  >
                    <div className="font-mono text-[10.5px] font-bold uppercase text-correct-dark">
                      Topic Map
                    </div>
                    <div className="mt-0.5 text-sm font-bold text-ink">
                      Common Syllabus →
                    </div>
                  </Link>
                </div>
                <div className="mt-auto flex flex-wrap gap-2 pt-2">
                  <Link
                    to={`/practice?mode=mock&exam=${encodeURIComponent(collection.id)}`}
                    className="inline-flex min-h-10 items-center rounded-pill border border-ink bg-ink px-4 text-xs font-semibold text-paper hover:opacity-90"
                  >
                    Launch Timed Mock →
                  </Link>
                  <button
                    type="button"
                    onClick={() => setTrackTab('post')}
                    className="inline-flex min-h-10 items-center rounded-pill border border-hairline bg-paper px-3.5 text-xs font-semibold text-ink hover:border-ink"
                  >
                    Search specific post ({posts.length}) →
                  </button>
                </div>
              </>
            ) : (
              <>
                <input
                  type="search"
                  value={postQuery}
                  onChange={(e) => setPostQuery(e.target.value)}
                  placeholder={
                    isNonGazetted
                      ? 'Search post (Sub-Inspector, Excise, Assistant, Surveyor…)'
                      : 'Search post (Finance, Agriculture, Medical, Departmental…)'
                  }
                  aria-label="Search posts or departments"
                  className="w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs text-ink"
                />
                <div className="max-h-44 space-y-1.5 overflow-y-auto pr-0.5">
                  {matchedPosts.map((g) => (
                    <Link
                      key={g.key}
                      to={`/exams/${encodeURIComponent(collection.id)}?view=browse&exam_group=${encodeURIComponent(g.key)}&content_scope=all#exam-question-browser`}
                      className="flex items-center justify-between gap-2 rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs transition hover:border-ink"
                    >
                      <span className="min-w-0 truncate font-semibold text-ink">
                        {g.title}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] text-secondary">
                        {g.papers.length}p · {g.years[0] || ''}
                      </span>
                    </Link>
                  ))}
                  {!matchedPosts.length && (
                    <p className="py-3 text-center text-xs text-secondary">
                      No matching post found. Try a shorter keyword.
                    </p>
                  )}
                </div>
                <div className="mt-auto flex items-center justify-between gap-2 pt-1">
                  <Link
                    to={`/exams/${encodeURIComponent(collection.id)}?view=exams`}
                    className="text-xs font-bold text-link underline"
                  >
                    Browse all {posts.length} posts →
                  </Link>
                  <Link
                    to={`/exams/${encodeURIComponent(collection.id)}?view=papers`}
                    className="text-xs font-semibold text-secondary hover:text-ink"
                  >
                    All {collection.paper_list.length} papers →
                  </Link>
                </div>
              </>
            )}
          </div>
        </article>
      </section>

      {/* Band 2: Clean Common Subject Pillars (Single Scannable Grid — Zero Repetition) */}
      <section aria-label="Common subject pillars" className="space-y-3">
        <div className="fm-section-head">
          <div>
            <span className="fm-card-kicker">Common Paper Subjects</span>
            <h2>Start by Subject</h2>
          </div>
          <Link
            to={`/exams/${encodeURIComponent(collection.id)}?view=topics&content_scope=common`}
            className="text-xs font-bold text-link underline"
          >
            Full Topic Syllabus →
          </Link>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {visibleSubjects.map((s) => (
            <article
              key={s.id}
              className="flex min-w-0 flex-col justify-between gap-3 rounded-2xl border border-hairline bg-card p-4 shadow-sm transition hover:border-ink"
              style={{ borderTopWidth: 3, borderTopColor: s.accent }}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-base font-bold text-ink">
                    {s.label}
                  </h3>
                  {s.count > 0 && (
                    <span className="shrink-0 rounded-full bg-canvas px-2 py-0.5 font-mono text-[11px] font-bold text-secondary">
                      {s.count.toLocaleString('en-IN')} Qs
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs leading-relaxed text-secondary">
                  {s.desc}
                </p>
                {s.topTopics.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {s.topTopics.map((tp) => (
                      <span
                        key={tp}
                        className="rounded-full border border-hairline bg-paper px-2 py-0.5 text-[10.5px] text-secondary"
                      >
                        {tp}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <Link
                  to={`/exams/${encodeURIComponent(collection.id)}?view=browse&content_scope=common&subject_id=${encodeURIComponent(s.id)}&status=unseen#exam-question-browser`}
                  className="inline-flex min-h-9 items-center rounded-pill bg-ink px-3.5 text-xs font-semibold text-paper hover:opacity-90"
                >
                  Practice →
                </Link>
                <Link
                  to={`/exams/${encodeURIComponent(collection.id)}?view=browse&content_scope=common&subject_id=${encodeURIComponent(s.id)}#exam-question-browser`}
                  className="inline-flex min-h-9 items-center rounded-pill border border-hairline bg-paper px-3 text-xs font-semibold text-ink hover:border-ink"
                >
                  Browse all
                </Link>
              </div>
            </article>
          ))}
        </div>
        <p className="text-xs text-muted">
          Always check your specific post’s official MPSC recruitment notice for paper-wise marks and qualifying rules.
        </p>
      </section>
    </div>
  )
}
