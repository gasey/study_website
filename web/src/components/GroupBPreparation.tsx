import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  listCollections,
  getGroupBRelatedModules,
  getGroupBStudyConfig,
  type CollectionPaper,
} from '../lib/api'
import {
  GROUP_B_EXAM_MODULES,
  effectiveContentScope,
  examGroups,
  matchesExamGroup,
  saveContentScope,
  type GroupBContentScope,
} from '../lib/groupBPreparation'

type Related = Awaited<ReturnType<typeof getGroupBRelatedModules>>[number]

const SCOPE_META: Record<GroupBContentScope, { label: string; hint: string }> = {
  common: {
    label: 'Common Papers',
    hint: 'Shared GK, General English, Computer & Aptitude questions — technical/trade papers excluded.',
  },
  specialist: {
    label: 'Post / Technical',
    hint: 'Departmental and technical subject papers only.',
  },
  all: {
    label: 'All Questions',
    hint: 'Every published question in this Group B collection (common + post-specific).',
  },
}

export default function GroupBPreparation({
  collectionId,
  papers,
  view,
}: {
  collectionId: string
  papers: CollectionPaper[]
  view: string
}) {
  const [params, setParams] = useSearchParams()
  const [availableModules, setAvailableModules] = useState<Set<string>>(new Set())
  const [related, setRelated] = useState<Related[]>([])
  const [roles, setRoles] = useState<Awaited<ReturnType<typeof getGroupBStudyConfig>> | null>(null)
  const [directoryQuery, setDirectoryQuery] = useState('')
  const [examQuery, setExamQuery] = useState('')
  const [directoryPage, setDirectoryPage] = useState(0)

  const scope = effectiveContentScope(collectionId, params)
  const requestedGroup = params.get('exam_group') || ''
  const groups = useMemo(() => examGroups(papers), [papers])
  const selected = useMemo(
    () =>
      groups.find(
        (g) => g.key === requestedGroup || g.aliases.includes(requestedGroup),
      ),
    [groups, requestedGroup],
  )
  const examMatches = useMemo(
    () => groups.filter((g) => matchesExamGroup(g, examQuery)),
    [groups, examQuery],
  )
  const filtered = useMemo(
    () => groups.filter((g) => matchesExamGroup(g, directoryQuery)),
    [groups, directoryQuery],
  )
  const visible = filtered.slice(directoryPage * 12, directoryPage * 12 + 12)

  useEffect(() => {
    let live = true
    listCollections()
      .then((items) => {
        if (live) setAvailableModules(new Set(items.map((item) => item.id)))
      })
      .catch(() => {})
    getGroupBRelatedModules()
      .then((links) => {
        if (live) setRelated(links)
      })
      .catch(() => {})
    getGroupBStudyConfig()
      .then((config) => {
        if (live) setRoles(config)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    setDirectoryQuery('')
    setExamQuery('')
    setDirectoryPage(0)
  }, [collectionId])

  useEffect(() => {
    if (params.has('content_scope')) saveContentScope(collectionId, scope)
  }, [collectionId, params, scope])

  function update(patch: Record<string, string | null>) {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        for (const [key, value] of Object.entries(patch)) {
          if (value) next.set(key, value)
          else next.delete(key)
        }
        next.delete('offset')
        return next
      },
      { replace: false },
    )
  }

  function href(
    viewName: string,
    groupKey?: string,
    content?: GroupBContentScope,
  ) {
    const next = new URLSearchParams(params)
    next.set('view', viewName)
    if (groupKey) next.set('exam_group', groupKey)
    else next.delete('exam_group')
    if (content) next.set('content_scope', content)
    next.delete('paper')
    next.delete('offset')
    return `?${next}`
  }

  const roleByPaper = useMemo(
    () =>
      new Map(
        (roles?.rules || [])
          .filter((r) => r.collection_id === collectionId)
          .map((r) => [r.paper_id, r.role]),
      ),
    [roles, collectionId],
  )

  const paperLink = (paper: CollectionPaper) =>
    `/exams/${encodeURIComponent(collectionId)}/paper?paper=${encodeURIComponent(paper.id)}`

  return (
    <section className="mt-4 space-y-3" aria-label="Group B study controls">
      {/* Compact Scope & Post Filter Strip for Questions & Syllabus */}
      {(view === 'browse' || view === 'practice' || view === 'topics') && (
        <div className="rounded-2xl border border-hairline bg-card p-3.5 shadow-sm sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Paper track">
              {(['common', 'specialist', 'all'] as const).map((value) => {
                const active = scope === value
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      update({
                        content_scope: value,
                        paper: null,
                        subject_id: null,
                        topic_id: null,
                        subtopic_id: null,
                      })
                    }
                    className={
                      'min-h-9 rounded-full border px-3.5 text-xs font-semibold transition ' +
                      (active
                        ? 'border-ink bg-ink text-paper'
                        : 'border-hairline bg-paper text-ink hover:border-ink')
                    }
                  >
                    {SCOPE_META[value].label}
                  </button>
                )
              })}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['group-b-non-gazetted', 'Non-Gazetted'],
                  ['group-b-gazetted', 'Gazetted'],
                ] as const
              ).map(([id, label]) => (
                <Link
                  key={id}
                  to={`/exams/${id}?view=${view}`}
                  aria-current={id === collectionId ? 'page' : undefined}
                  className={
                    'inline-flex min-h-8 items-center rounded-full border px-3 text-[11.5px] font-semibold ' +
                    (id === collectionId
                      ? 'border-exams bg-exams-soft text-exams-dark'
                      : 'border-hairline bg-paper text-secondary hover:text-ink')
                  }
                >
                  {label}
                </Link>
              ))}
            </div>
          </div>

          <p className="mt-2 text-xs text-secondary">
            {params.has('paper')
              ? 'Showing questions from your selected past paper.'
              : SCOPE_META[scope].hint}
          </p>

          {view !== 'topics' && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {selected ? (
                <div className="inline-flex flex-wrap items-center gap-2 rounded-full border border-ink bg-paper px-3 py-1 text-xs">
                  <span className="font-semibold text-ink">
                    Post: {selected.title} ({selected.papers.length}p)
                  </span>
                  <Link
                    to={href('papers', selected.key)}
                    className="font-semibold text-link underline"
                  >
                    Papers
                  </Link>
                  <button
                    type="button"
                    onClick={() => update({ exam_group: null })}
                    className="font-bold text-secondary hover:text-ink"
                    aria-label="Clear selected post"
                  >
                    × Clear
                  </button>
                </div>
              ) : (
                <div className="relative min-w-[220px] flex-1 sm:max-w-md">
                  <input
                    type="search"
                    value={examQuery}
                    onChange={(e) => setExamQuery(e.target.value)}
                    placeholder={`Filter by specific post or department (${groups.length} posts)…`}
                    aria-label="Filter by specific post or department"
                    className="min-h-10 w-full rounded-xl border border-hairline bg-paper px-3 text-xs text-ink"
                  />
                  {examQuery.trim().length > 0 && (
                    <div
                      className="mt-1.5 max-h-60 space-y-1 overflow-y-auto rounded-xl border border-hairline bg-card p-1.5 shadow-md"
                      aria-label="Matching posts"
                    >
                      {examMatches.slice(0, 10).map((group) => (
                        <button
                          key={group.key}
                          type="button"
                          onClick={() => {
                            update({ exam_group: group.key, paper: null })
                            setExamQuery('')
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs hover:bg-exams-soft"
                        >
                          <span className="min-w-0 truncate font-semibold text-ink">
                            {group.title}
                          </span>
                          <span className="shrink-0 font-mono text-[11px] text-secondary">
                            {group.papers.length}p · {group.years[0] || ''}
                          </span>
                        </button>
                      ))}
                      {!examMatches.length && (
                        <p className="px-2 py-2 text-xs text-secondary">
                          No matching post found. Try another department name.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {requestedGroup && !selected && (
            <p role="alert" className="mt-2 text-xs text-mypick">
              Selected post is unavailable.{' '}
              <button
                type="button"
                className="underline"
                onClick={() => update({ exam_group: null })}
              >
                Show all posts
              </button>
            </p>
          )}
        </div>
      )}

      {view === 'papers' && selected && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-hairline bg-card px-4 py-2.5 text-xs">
          <span>
            Showing past papers for <strong>{selected.title}</strong>.
          </span>
          <button
            type="button"
            className="font-semibold text-link underline"
            onClick={() => update({ exam_group: null })}
          >
            Show all papers
          </button>
        </div>
      )}

      {/* Clean Posts & Departments Directory (view === 'exams') */}
      {view === 'exams' && (
        <div className="rounded-2xl border border-hairline bg-card p-4 sm:p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="font-display text-xl">Posts &amp; Departments</h2>
              <p className="mt-1 text-xs text-secondary">
                {papers.length} past papers grouped across {groups.length} posts and recruitments.
              </p>
            </div>
            <Link
              to={`/practice?mode=mock&exam=${encodeURIComponent(collectionId)}`}
              className="inline-flex min-h-9 items-center rounded-full bg-ink px-3.5 text-xs font-semibold text-paper hover:opacity-90"
            >
              Timed Mock →
            </Link>
          </div>

          <input
            type="search"
            value={directoryQuery}
            onChange={(e) => {
              setDirectoryQuery(e.target.value)
              setDirectoryPage(0)
            }}
            className="mt-3 block min-h-11 w-full rounded-xl border border-hairline bg-paper px-3.5 text-sm text-ink"
            placeholder="Search post, department or year (e.g. Sub-Inspector, Excise, Finance…)"
            aria-label="Search posts and departments"
          />

          <div className="mt-4 grid gap-3 lg:grid-cols-2">
            {visible.map((group) => {
              const moduleId = GROUP_B_EXAM_MODULES[group.key]
              const moduleHref =
                moduleId && availableModules.has(moduleId)
                  ? `/exams/${encodeURIComponent(moduleId)}`
                  : null
              const groupLinks = related.filter(
                (link) =>
                  link.hub_id === collectionId &&
                  group.papers.some((p) => p.id === link.paper_id),
              )
              const child = [
                ...new Map(
                  groupLinks.map((link) => [link.collection_id, link]),
                ).values(),
              ].filter(
                (link) =>
                  groupLinks.filter(
                    (item) => item.collection_id === link.collection_id,
                  ).length === group.papers.length,
              )
              const hasTechnical = group.papers.some(
                (p) => roleByPaper.get(p.id) === 'technical',
              )
              const totalQuestions = group.papers.reduce(
                (n, p) => n + p.questions,
                0,
              )
              const totalScorable = group.papers.reduce(
                (n, p) => n + p.scorable,
                0,
              )
              return (
                <article
                  key={group.key}
                  className="min-w-0 rounded-xl border border-hairline bg-paper p-4"
                >
                  <h3 className="font-display text-lg leading-snug">
                    <Link
                      className="text-link hover:underline"
                      to={moduleHref || href('browse', group.key, 'all')}
                    >
                      {group.title}
                    </Link>
                  </h3>
                  <p className="mt-1 font-mono text-xs text-secondary">
                    {group.years.join(', ') || 'Past papers'} ·{' '}
                    {group.papers.length}{' '}
                    {group.papers.length === 1 ? 'paper' : 'papers'} ·{' '}
                    {totalQuestions.toLocaleString('en-IN')} Qs
                    {totalScorable > 0
                      ? ` · ${totalScorable.toLocaleString('en-IN')} mock-ready`
                      : ''}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {moduleHref && (
                      <Link
                        className="inline-flex min-h-9 items-center rounded-full bg-ink px-3.5 text-xs font-semibold text-paper"
                        to={moduleHref}
                      >
                        Open Exam Hub →
                      </Link>
                    )}
                    <Link
                      className="inline-flex min-h-9 items-center rounded-full border border-ink px-3.5 text-xs font-semibold text-ink"
                      to={href('browse', group.key, 'all')}
                    >
                      Practice Qs
                    </Link>
                    {hasTechnical && (
                      <Link
                        className="inline-flex min-h-9 items-center rounded-full border border-hairline bg-card px-3 text-xs font-semibold text-ink"
                        to={href('browse', group.key, 'specialist')}
                      >
                        Technical only
                      </Link>
                    )}
                    {child.map((link) => (
                      <Link
                        key={link.collection_id}
                        to={`/exams/${encodeURIComponent(link.collection_id)}`}
                        className="inline-flex min-h-9 items-center text-xs font-semibold text-link underline"
                      >
                        Open {link.title} →
                      </Link>
                    ))}
                  </div>
                  <details className="mt-3 border-t border-hairline pt-2">
                    <summary className="cursor-pointer text-xs font-semibold text-secondary hover:text-ink">
                      Past papers ({group.papers.length})
                    </summary>
                    <ul className="mt-2 space-y-1.5">
                      {group.papers.map((p) => (
                        <li key={p.id} className="break-words text-xs">
                          <Link
                            to={paperLink(p)}
                            className="font-semibold text-link underline"
                          >
                            {p.paper_label || p.title}
                          </Link>{' '}
                          <span className="text-secondary">
                            · {p.year || 'Year N/A'} · {p.questions} Qs
                          </span>
                        </li>
                      ))}
                    </ul>
                  </details>
                </article>
              )
            })}
          </div>

          {!filtered.length && (
            <p className="mt-4 text-sm text-secondary">
              No matching post found. Try a shorter keyword or clear search.
            </p>
          )}

          {filtered.length > 12 && (
            <div className="mt-4 flex items-center gap-3 text-sm">
              <button
                type="button"
                disabled={!directoryPage}
                className="min-h-11 disabled:opacity-40"
                onClick={() => setDirectoryPage((n) => n - 1)}
              >
                ← Previous
              </button>
              <span>
                Page {directoryPage + 1} of {Math.ceil(filtered.length / 12)}
              </span>
              <button
                type="button"
                disabled={(directoryPage + 1) * 12 >= filtered.length}
                className="min-h-11 disabled:opacity-40"
                onClick={() => setDirectoryPage((n) => n + 1)}
              >
                Next →
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
