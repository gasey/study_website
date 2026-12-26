import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { atlasAccount, atlasRead } from '../lib/atlas'
import type { Chapter } from '../atlas/types'
import AtlasChapter from '../atlas/AtlasChapter'
import { CHAPTER_META } from '../atlas/chapterTags'
import { onAtlasQuizChange, readAtlasQuizProgress } from '../atlas/geo'

const subjects = [
  { id: 'geography', title: 'Geography' },
  { id: 'history', title: 'History' },
  { id: 'polity', title: 'Polity' },
]

const UNIT_ORDER: Record<string, string[]> = {
  geography: ['Mizoram', 'India Physical', 'World'],
  history: ['Ancient', 'Medieval', 'Modern'],
  polity: ['Constitution', 'Federalism', 'Institutions'],
}

const control = 'min-h-11 w-full rounded-lg border border-hairline bg-card px-3 text-sm'

type ChapterIndexItem = {
  id: string
  title: string
  subject: string
  unit?: string
  source_sha256: string
  exam_relevant?: boolean
}

export default function Atlas() {
  const { chapter: chapterParam } = useParams()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [exam, setExam] = useState<{ id: string; title: string } | null>(null)
  const [ordering, setOrdering] = useState('exam')
  const [explored, setExplored] = useState<string[]>([])
  const [search, setSearch] = useState('')
  const [quizProgress, setQuizProgress] = useState(() => readAtlasQuizProgress())

  useEffect(() => onAtlasQuizChange(() => setQuizProgress(readAtlasQuizProgress())), [])

  useEffect(() => {
    let live = true
    let serial = 0
    const load = () => {
      const run = ++serial
      return atlasAccount<{ items: { chapter_id: string; explored: boolean }[] }>('/atlas/me/progress')
        .then((r) => {
          if (live && run === serial) setExplored(r.items.filter((i) => i.explored).map((i) => i.chapter_id))
        })
        .catch(() => {
          if (live && run === serial) setExplored([])
        })
    }
    void load()
    window.addEventListener('ism-progress-change', load)
    const reset = () => {
      setExplored([])
      void load()
    }
    window.addEventListener('ism-auth-change', reset)
    window.addEventListener('ism-auth-expired', reset)
    return () => {
      live = false
      window.removeEventListener('ism-progress-change', load)
      window.removeEventListener('ism-auth-change', reset)
      window.removeEventListener('ism-auth-expired', reset)
    }
  }, [])

  const [chapters, setChapters] = useState<ChapterIndexItem[]>([])
  const [chapter, setChapter] = useState<Chapter | null>(null)
  const [error, setError] = useState('')
  const [catalogError, setCatalogError] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [retry, setRetry] = useState(0)

  const selected =
    chapterParam ||
    params.get('chapter') ||
    chapters.find((c) => c.id.includes('mizoram'))?.id ||
    chapters[0]?.id

  useEffect(() => {
    let live = true
    let serial = 0
    const load = () => {
      const run = ++serial
      return atlasAccount<{ items: ChapterIndexItem[]; exam: { id: string; title: string } | null }>(
        '/atlas/me/index'
      )
        .catch(() =>
          atlasRead<{ items: ChapterIndexItem[] }>('/atlas/chapters').then((r) => ({
            ...r,
            exam: null,
          }))
        )
        .then((r) => {
          if (live && run === serial) {
            setChapters(r.items)
            setExam(r.exam)
            setCatalogError('')
            setLoaded(true)
          }
        })
        .catch((e) => {
          if (live && run === serial) {
            setChapters([])
            setChapter(null)
            setCatalogError(e.message)
            setLoaded(true)
          }
        })
    }
    void load()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load()
    }, 30000)
    window.addEventListener('focus', load)
    const reset = () => {
      setExam(null)
      setChapters([])
      void load()
    }
    window.addEventListener('ism-auth-change', reset)
    window.addEventListener('ism-content-change', load)
    return () => {
      live = false
      clearInterval(timer)
      window.removeEventListener('focus', load)
      window.removeEventListener('ism-auth-change', reset)
      window.removeEventListener('ism-content-change', load)
    }
  }, [retry])

  const hash = chapters.find((c) => c.id === selected)?.source_sha256

  useEffect(() => {
    let live = true
    setChapter(null)
    if (!selected || !hash) return
    setError('')
    atlasRead<{ body: Chapter }>('/atlas/chapters/' + encodeURIComponent(selected))
      .then((r) => {
        if (live) {
          setChapter(r.body)
          setError('')
        }
      })
      .catch((e) => {
        if (live) setError(e.message)
      })
    return () => {
      live = false
    }
  }, [selected, hash, retry, chapters.length])

  function select(id: string) {
    setSearch('')
    const next = new URLSearchParams(params)
    next.set('chapter', id)
    next.delete('layer')
    next.delete('event')
    if (chapterParam) {
      navigate('/atlas?' + next.toString())
    } else {
      setParams(next)
    }
  }

  const allChapterMeta = useMemo(
    () =>
      chapters.map((c) => ({
        id: c.id,
        title: c.title,
        subject: c.subject,
        unit: c.unit,
        summary: CHAPTER_META[c.id]?.summary,
        tags: CHAPTER_META[c.id]?.tags,
      })),
    [chapters]
  )

  const activeSubject = chapter?.subject || chapters.find((c) => c.id === selected)?.subject || 'geography'
  const relevant = ordering === 'exam' && !!exam
  const q = search.trim().toLocaleLowerCase()

  const visibleChapters = useMemo(() => {
    if (q) {
      return chapters.filter((c) => {
        const meta = CHAPTER_META[c.id]
        return (
          c.title.toLocaleLowerCase().includes(q) ||
          (c.unit || '').toLocaleLowerCase().includes(q) ||
          (meta?.summary || '').toLocaleLowerCase().includes(q) ||
          (meta?.tags || []).some((t) => t.toLocaleLowerCase().includes(q))
        )
      })
    }
    const inSubject = chapters.filter((c) => c.subject === activeSubject)
    return [...inSubject].sort((a, b) =>
      relevant ? Number(!!b.exam_relevant) - Number(!!a.exam_relevant) : 0
    )
  }, [chapters, activeSubject, relevant, q])

  const groupLabel = (c: ChapterIndexItem) =>
    q ? c.subject.toUpperCase() : relevant && c.exam_relevant ? 'For your exam' : c.unit || 'Chapters'

  const units = useMemo(() => {
    const raw = [...new Set(visibleChapters.map(groupLabel))]
    if (q) return raw
    const preferred = ['For your exam', ...(UNIT_ORDER[activeSubject] ?? [])]
    return [
      ...preferred.filter((u) => raw.includes(u)),
      ...raw.filter((u) => !preferred.includes(u)),
    ]
  }, [visibleChapters, activeSubject, q])

  const issue =
    catalogError ||
    error ||
    (loaded && selected && !hash ? 'This Atlas chapter is unavailable. Choose another chapter.' : '')

  if (!chapter) {
    return (
      <main className="finna-page">
        <h1>Atlas</h1>
        {issue ? (
          <p role="alert">
            {issue}{' '}
            <button className="min-h-11 underline" onClick={() => setRetry((n) => n + 1)}>
              Try again
            </button>
          </p>
        ) : (
          <p role="status">
            {loaded && !chapters.length
              ? 'No published chapters are available yet.'
              : 'Loading published chapters…'}
          </p>
        )}
        {chapters.map((c) => (
          <button
            key={c.id}
            className="block min-h-11 text-link underline"
            onClick={() => select(c.id)}
          >
            {c.title}
            {explored.includes(c.id) ? ' · Explored' : ''}
          </button>
        ))}
      </main>
    )
  }

  return (
    <main className="finna-page finna-atlas" data-screen="atlas">
      <header className="finna-page-heading">
        <div>
          <Link className="text-sm font-bold text-map-dark" to="/library">
            ← Library
          </Link>
          <h1 className="mt-1.5">Study Atlas</h1>
        </div>
        <nav className="finna-segments" aria-label="Atlas subjects">
          {subjects.map((s) => {
            const count = chapters.filter((c) => c.subject === s.id).length
            return (
              <button
                type="button"
                key={s.id}
                aria-pressed={chapter.subject === s.id}
                onClick={() => {
                  setSearch('')
                  const first =
                    chapters.find((c) => c.subject === s.id && c.id.includes('mizoram')) ||
                    chapters.find((c) => c.subject === s.id)
                  if (first) select(first.id)
                }}
              >
                {s.title} <span className="ml-1 opacity-70">{count}</span>
              </button>
            )
          })}
        </nav>
      </header>

      {exam && (
        <div className="mb-4 max-w-xl">
          <label className="text-sm font-semibold">
            Chapter order
            <select
              className={control + ' mt-2'}
              value={ordering}
              onChange={(e) => setOrdering(e.target.value)}
            >
              <option value="exam">Relevant to {exam.title} first</option>
              <option value="all">Full chapter order</option>
            </select>
          </label>
          <p className="mt-2 text-xs text-secondary">
            Uses current published exam sections and owner-curated topic links. Every chapter remains available.
          </p>
        </div>
      )}

      <div className="finna-atlas-layout">
        <aside className="finna-card finna-atlas-nav">
          {/* Mobile chapter picker */}
          <label className="block text-xs font-bold lg:hidden">
            Map chapter
            <select
              className={`${control} mt-2`}
              value={chapter.id}
              onChange={(e) => select(e.target.value)}
            >
              {visibleChapters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                  {explored.includes(c.id) ? ' · Explored' : ''}
                </option>
              ))}
            </select>
          </label>

          {/* Desktop chapter search + rich list */}
          <div className="hidden lg:block">
            <input
              type="search"
              aria-label="Search atlas chapters"
              placeholder={`Search all ${chapters.length} maps…`}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="mb-3 min-h-9 w-full rounded-lg border border-hairline bg-canvas px-2.5 text-xs text-ink"
            />
            <nav aria-label="Atlas chapters" className="space-y-4">
              {units.length === 0 && (
                <p className="px-2 py-2 text-xs text-secondary">No chapters match &ldquo;{search}&rdquo;.</p>
              )}
              {units.map((unit) => (
                <section key={unit}>
                  <h2 className="mb-1.5 px-2 font-mono text-[10px] font-bold uppercase tracking-widest text-secondary">
                    {unit}
                  </h2>
                  <div className="space-y-1">
                    {visibleChapters
                      .filter((c) => groupLabel(c) === unit)
                      .map((c) => {
                        const meta = CHAPTER_META[c.id]
                        const doneCount = quizProgress[c.id]?.completed.length ?? 0
                        const totalQuiz = meta?.quizCount ?? 0
                        const isActive = c.id === chapter.id
                        return (
                          <button
                            type="button"
                            key={c.id}
                            aria-current={isActive ? 'page' : undefined}
                            className={
                              'block w-full rounded-[10px] px-2.5 py-2 text-left transition-colors ' +
                              (isActive
                                ? 'bg-map-soft font-bold text-map-dark'
                                : 'font-medium hover:bg-canvas')
                            }
                            onClick={() => select(c.id)}
                          >
                            <div className="flex items-start justify-between gap-1.5 text-xs leading-snug">
                              <span>{c.title}</span>
                              {totalQuiz > 0 && doneCount > 0 && (
                                <span className="shrink-0 rounded-full bg-card px-1.5 py-0.5 font-mono text-[10px] text-secondary border border-hairline">
                                  {doneCount}/{totalQuiz}
                                </span>
                              )}
                            </div>
                            {meta?.summary && (
                              <div className="mt-0.5 line-clamp-2 text-[11px] font-normal leading-snug text-secondary">
                                {meta.summary}
                              </div>
                            )}
                            {explored.includes(c.id) && (
                              <span className="mt-1 inline-block font-mono text-[10px] text-map-dark">
                                ✓ Explored
                              </span>
                            )}
                          </button>
                        )
                      })}
                  </div>
                </section>
              ))}
            </nav>
          </div>
        </aside>

        <AtlasChapter
          key={[chapter.id, params.get('layer'), params.get('event')].join(':')}
          chapter={chapter}
          allChapters={allChapterMeta}
          onSelectChapter={select}
        />
      </div>
    </main>
  )
}
