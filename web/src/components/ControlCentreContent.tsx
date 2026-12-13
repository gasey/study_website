import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import guidesSeed from '../data/guides-seed.json'
import { reviewRequest } from '../lib/review'
import GuidesStudio from '../screens/GuidesStudio'

interface GuideChapter {
  ord: number
  anchor: string
  heading: string
  body_markdown: string
  question_ids?: string[]
}

interface GuideEntry {
  slug: string
  title: string
  subject_id?: string | null
  topic_id?: string | null
  exam_scope?: string[]
  summary: string
  reading_minutes: number
  status?: string
  version?: number
  chapters?: GuideChapter[]
}

interface CalendarRow {
  key?: string
  id?: string
  title: string
  exam_name?: string
  event_date?: string
  status?: string
  note?: string
}

type ContentTypeFilter = 'all' | 'Guide' | 'Notice' | 'Atlas' | 'Lesson'

const SEED_GUIDES = guidesSeed as GuideEntry[]

function slugify(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
}

/** Exact Control Centre 3-pane Content Library workspace wired to live /guides/admin + /admin/calendar. */
export default function ControlCentreContent() {
  const [fullStudio, setFullStudio] = useState(false)
  const [ctype, setCtype] = useState<ContentTypeFilter>('all')
  const [search, setSearch] = useState('')
  const [guides, setGuides] = useState<GuideEntry[]>([])
  const [calendarItems, setCalendarItems] = useState<CalendarRow[]>([])
  const [loading, setLoading] = useState(true)

  const [selectedKey, setSelectedKey] = useState<string>('')
  const [title, setTitle] = useState('')
  const [slug, setSlug] = useState('')
  const [summary, setSummary] = useState('')
  const [subjectId, setSubjectId] = useState('')
  const [topicId, setTopicId] = useState('')
  const [readingMins, setReadingMins] = useState(8)
  const [chapters, setChapters] = useState<GuideChapter[]>([])
  const [pubMode, setPubMode] = useState<'published' | 'draft'>('published')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const toastTimer = useRef<number | undefined>(undefined)

  const showToast = useCallback((msg: string) => {
    window.clearTimeout(toastTimer.current)
    setToast(msg)
    toastTimer.current = window.setTimeout(() => setToast(''), 5500)
  }, [])

  useEffect(() => () => window.clearTimeout(toastTimer.current), [])

  const loadCatalog = useCallback(async () => {
    setLoading(true)
    try {
      const [gRes, cRes] = await Promise.all([
        reviewRequest<{ items: GuideEntry[] }>('/guides/admin').catch(() => ({ items: [] })),
        reviewRequest<{ items: CalendarRow[] }>('/admin/calendar').catch(() => ({ items: [] })),
      ])
      const dbGuides = gRes.items || []
      const merged = new Map<string, GuideEntry>()
      for (const s of SEED_GUIDES) merged.set(s.slug, { ...s, status: s.status || 'published' })
      for (const g of dbGuides) merged.set(g.slug, { ...(merged.get(g.slug) || {}), ...g })
      setGuides(Array.from(merged.values()))
      setCalendarItems(cRes.items || [])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadCatalog()
  }, [loadCatalog])

  const entries = useMemo(() => {
    const list: {
      key: string
      type: 'Guide' | 'Notice'
      title: string
      slug: string
      status: string
      statusColor: string
      guide?: GuideEntry
      notice?: CalendarRow
    }[] = []

    for (const g of guides) {
      const st = g.status || 'published'
      list.push({
        key: `guide:${g.slug}`,
        type: 'Guide',
        title: g.title,
        slug: `guides/${g.slug}`,
        status: st === 'published' ? 'Published' : 'Draft',
        statusColor: st === 'published' ? '#185A30' : '#7E4800',
        guide: g,
      })
    }
    for (const c of calendarItems) {
      const k = c.key || c.id || c.title
      list.push({
        key: `notice:${k}`,
        type: 'Notice',
        title: c.title,
        slug: `calendar/${k}`,
        status: c.status || 'Published',
        statusColor: c.status === 'expired' ? '#99291A' : '#185A30',
        notice: c,
      })
    }
    return list
  }, [guides, calendarItems])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return entries.filter((e) => {
      if (ctype !== 'all' && e.type !== ctype) return false
      if (q && !(e.title + ' ' + e.slug + ' ' + e.type).toLowerCase().includes(q)) return false
      return true
    })
  }, [entries, ctype, search])

  const activeEntry = useMemo(
    () => filtered.find((e) => e.key === selectedKey) || filtered[0] || null,
    [filtered, selectedKey],
  )

  // Hydrate block editor when active guide changes
  useEffect(() => {
    if (!activeEntry?.guide) return
    const g = activeEntry.guide
    setError('')
    setTitle(g.title || '')
    setSlug(g.slug || '')
    setSummary(g.summary || '')
    setSubjectId(g.subject_id || '')
    setTopicId(g.topic_id || '')
    setReadingMins(g.reading_minutes || 8)
    setPubMode(g.status === 'draft' ? 'draft' : 'published')

    if (g.chapters?.length) {
      setChapters(g.chapters)
    } else {
      let live = true
      reviewRequest<GuideEntry>('/guides/admin/' + encodeURIComponent(g.slug))
        .then((full) => {
          if (!live) return
          setSummary(full.summary || g.summary || '')
          setChapters(
            full.chapters?.length
              ? full.chapters
              : [
                  {
                    ord: 1,
                    anchor: 'overview',
                    heading: 'Overview',
                    body_markdown: full.summary || '',
                    question_ids: [],
                  },
                ],
          )
        })
        .catch(() => {
          const seed = SEED_GUIDES.find((s) => s.slug === g.slug)
          if (live && seed?.chapters) setChapters(seed.chapters)
        })
      return () => {
        live = false
      }
    }
  }, [activeEntry?.key])

  function startNewGuide() {
    setSelectedKey('guide:__new__')
    setTitle('Untitled concept guide')
    setSlug('')
    setSummary('')
    setSubjectId('gk-gs')
    setTopicId('')
    setReadingMins(6)
    setPubMode('draft')
    setChapters([
      {
        ord: 1,
        anchor: 'key-concepts',
        heading: 'Key concepts',
        body_markdown: 'Write the main concept explanation here…',
        question_ids: [],
      },
    ])
  }

  async function saveGuide() {
    const cleanSlug = slugify(slug || title)
    if (!cleanSlug || title.trim().length < 3) {
      setError('Enter a guide title (at least 3 characters).')
      return
    }
    const cleanChapters = chapters
      .filter((c) => c.heading.trim() || c.body_markdown.trim())
      .map((c, idx) => ({
        ord: idx + 1,
        anchor: slugify(c.anchor || c.heading) || `part-${idx + 1}`,
        heading: c.heading.trim() || `Section ${idx + 1}`,
        body_markdown: c.body_markdown.trim() || 'Section content pending.',
        question_ids: c.question_ids || [],
      }))
    if (!cleanChapters.length) {
      setError('Add at least one content block before saving.')
      return
    }
    setSaving(true)
    setError('')
    try {
      const res = await reviewRequest<{ slug: string; version: number; status: string }>(
        '/guides/admin',
        {
          slug: cleanSlug,
          title: title.trim(),
          subject_id: subjectId.trim() || null,
          topic_id: topicId.trim() || null,
          exam_scope: [],
          summary: summary.trim() || title.trim(),
          reading_minutes: readingMins,
          status: pubMode,
          chapters: cleanChapters,
        },
      )
      setSlug(res.slug)
      setSelectedKey(`guide:${res.slug}`)
      showToast(`Saved "${title.trim()}" (v${res.version} · ${res.status})`)
      await loadCatalog()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save guide')
    } finally {
      setSaving(false)
    }
  }

  if (fullStudio) {
    return (
      <div className="p-5">
        <div className="mb-3">
          <button
            type="button"
            onClick={() => setFullStudio(false)}
            className="cc-outline-btn"
          >
            ← Back to Content Control Centre
          </button>
        </div>
        <GuidesStudio />
      </div>
    )
  }

  const typeCounts: Record<ContentTypeFilter, number> = {
    all: entries.length,
    Guide: entries.filter((e) => e.type === 'Guide').length,
    Notice: entries.filter((e) => e.type === 'Notice').length,
    Atlas: 0,
    Lesson: 0,
  }

  const isGuideEditing = selectedKey === 'guide:__new__' || activeEntry?.type === 'Guide'
  const linkedQCount = chapters.reduce((acc, c) => acc + (c.question_ids?.length || 0), 0)

  return (
    <section className="cc-content-shell" aria-label="Content library workspace">
      {/* Pane 1: Content Types Rail */}
      <aside className="cc-q-views">
        <div className="cc-mono-eyebrow px-2 pt-1 pb-2">Content types</div>
        {(
          [
            ['all', 'All content'],
            ['Guide', 'Guides'],
            ['Notice', 'Calendar & notices'],
          ] as [ContentTypeFilter, string][]
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setCtype(k)}
            className={`cc-view-btn${ctype === k ? ' is-active' : ''}`}
          >
            <span>{label}</span>
            <span className="cc-view-count">{typeCounts[k]}</span>
          </button>
        ))}

        <div className="cc-mono-eyebrow px-2 pt-4 pb-2">Studios</div>
        {[
          ['content', 'Notes & lessons'],
          ['current-affairs', 'Current affairs'],
          ['atlas', 'Atlas studio'],
          ['topic-trail', 'Topic Trail'],
        ].map(([tabId, label]) => (
          <Link key={tabId} to={`/admin/bank?tab=${tabId}`} className="cc-view-btn">
            <span>{label}</span>
            <span className="cc-view-count">→</span>
          </Link>
        ))}
      </aside>

      {/* Pane 2: Entry List */}
      <div className="cc-content-list">
        <div className="flex gap-2 border-b border-[#E2D9C5] p-3">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search content"
            className="cc-q-search flex-1"
          />
          <button type="button" onClick={startNewGuide} className="cc-primary-btn h-[34px] px-3">
            New
          </button>
        </div>
        <div className="flex-1 overflow-y-auto">
          {loading && <div className="p-4 text-xs text-secondary">Loading content…</div>}
          {filtered.map((e) => {
            const on = activeEntry?.key === e.key && selectedKey !== 'guide:__new__'
            return (
              <button
                key={e.key}
                type="button"
                onClick={() => setSelectedKey(e.key)}
                className={`cc-comm-row${on ? ' is-active' : ''}`}
              >
                <div className="text-[13.5px] font-semibold leading-snug">{e.title}</div>
                <div className="mt-1 flex items-center gap-2 text-[11.5px] text-[#4A443A]">
                  <span>{e.type}</span>
                  <span className="font-bold" style={{ color: e.statusColor }}>
                    ● {e.status}
                  </span>
                </div>
              </button>
            )
          })}
        </div>
      </div>

      {/* Pane 3: Block Editor + Sticky Publishing/Connected/Checks Rail */}
      <div className="cc-content-editor">
        {isGuideEditing ? (
          <>
            <div className="min-w-0 flex-[2_1_440px] flex flex-col gap-3">
              <div className="font-mono text-[11px] uppercase tracking-wider text-[#085E61]">
                Guide · /guides/{slugify(slug || title) || 'untitled'}
              </div>

              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Guide title"
                className="w-full border-0 bg-transparent p-0 font-display text-[30px] font-medium outline-none"
              />

              {error && (
                <div role="alert" className="cc-alert is-bad">
                  {error}
                </div>
              )}

              {/* Intro block */}
              <div className="flex items-start gap-2.5">
                <span className="w-[76px] shrink-0 pt-2.5 font-mono text-[10px] uppercase tracking-wider text-[#6B6356]">
                  Intro
                </span>
                <textarea
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  rows={2}
                  placeholder="Concise learner-facing summary shown on the guide header and catalog…"
                  className="cc-expl-input flex-1"
                />
              </div>

              {/* Chapter Blocks */}
              {chapters.map((ch, idx) => (
                <div key={idx} className="flex flex-col gap-2">
                  <div className="flex items-start gap-2.5">
                    <span className="w-[76px] shrink-0 pt-2 font-mono text-[10px] uppercase tracking-wider text-[#6B6356]">
                      Heading {idx + 1}
                    </span>
                    <input
                      value={ch.heading}
                      onChange={(e) =>
                        setChapters((prev) =>
                          prev.map((c, i) => (i === idx ? { ...c, heading: e.target.value } : c)),
                        )
                      }
                      className="cc-opt-input flex-1 font-display text-[17px] font-semibold"
                    />
                  </div>
                  <div className="flex items-start gap-2.5">
                    <span className="w-[76px] shrink-0 pt-2.5 font-mono text-[10px] uppercase tracking-wider text-[#6B6356]">
                      Body
                    </span>
                    <textarea
                      value={ch.body_markdown}
                      onChange={(e) =>
                        setChapters((prev) =>
                          prev.map((c, i) =>
                            i === idx ? { ...c, body_markdown: e.target.value } : c,
                          ),
                        )
                      }
                      rows={4}
                      className="cc-expl-input flex-1"
                    />
                  </div>
                  {(ch.question_ids?.length ?? 0) > 0 && (
                    <div className="flex items-center gap-2.5">
                      <span className="w-[76px] shrink-0 font-mono text-[10px] uppercase tracking-wider text-[#6B6356]">
                        Questions
                      </span>
                      <div className="flex-1 rounded-lg border border-[#E2D9C5] bg-[#FBF7EE] px-3 py-2 text-[12.5px] text-[#4A443A]">
                        Linked bank questions · <b>{ch.question_ids?.length ?? 0}</b> (live from the bank
                        — edits there appear here)
                      </div>
                    </div>
                  )}
                </div>
              ))}

              <button
                type="button"
                onClick={() =>
                  setChapters((prev) => [
                    ...prev,
                    {
                      ord: prev.length + 1,
                      anchor: `section-${prev.length + 1}`,
                      heading: `Section ${prev.length + 1}`,
                      body_markdown: '',
                      question_ids: [],
                    },
                  ])
                }
                className="ml-[86px] rounded-[8px] border border-dashed border-[#D5CAB3] px-3 py-2 text-left text-[13px] text-[#4A443A] hover:border-[#1C1915]"
              >
                + Block: add chapter section…
              </button>
            </div>

            {/* Sticky Right Publishing / Connected / Checks Rail */}
            <aside className="min-w-0 flex-[1_1_260px] max-w-[340px] flex flex-col gap-3 sticky top-4">
              <div className="cc-sub-card p-4 flex flex-col gap-2.5">
                <div className="flex items-center justify-between">
                  <strong className="text-[13px] font-extrabold">Publishing</strong>
                  <span
                    className="text-[12px] font-bold"
                    style={{ color: pubMode === 'published' ? '#185A30' : '#7E4800' }}
                  >
                    ● {pubMode === 'published' ? 'Published' : 'Draft'}
                  </span>
                </div>
                <div className="cc-seg-group self-start">
                  {(
                    [
                      ['published', 'Publish now'],
                      ['draft', 'Keep draft'],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setPubMode(k)}
                      className={pubMode === k ? 'is-active' : ''}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="cc-kv-row">
                  <span className="text-[#6B6356]">Subject</span>
                  <span className="cc-mono-cell">{subjectId || 'General'}</span>
                </div>
                <div className="cc-kv-row">
                  <span className="text-[#6B6356]">Reading time</span>
                  <span className="cc-mono-cell">{readingMins} min</span>
                </div>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void saveGuide()}
                  className="cc-primary-btn justify-center"
                >
                  {saving
                    ? 'Saving…'
                    : pubMode === 'published'
                      ? 'Save & publish'
                      : 'Save draft'}
                </button>
                <div className="flex flex-wrap gap-3 text-xs pt-0.5">
                  {slug && (
                    <Link to={`/guides/${encodeURIComponent(slug)}`} className="cc-link-inline">
                      Preview live
                    </Link>
                  )}
                  <button
                    type="button"
                    onClick={() => setFullStudio(true)}
                    className="cc-link-inline"
                  >
                    Full Guides Studio →
                  </button>
                </div>
              </div>

              <div className="cc-sub-card p-4">
                <div className="text-[13px] font-extrabold mb-1">Connected</div>
                <div className="cc-kv-row">
                  <span className="text-[#6B6356]">Chapters</span>
                  <span className="cc-mono-cell">{chapters.length}</span>
                </div>
                <div className="cc-kv-row">
                  <span className="text-[#6B6356]">Questions</span>
                  <span className="cc-mono-cell">{linkedQCount} linked</span>
                </div>
                <div className="cc-kv-row">
                  <span className="text-[#6B6356]">Topic</span>
                  <span className="cc-mono-cell truncate">{topicId || '—'}</span>
                </div>
              </div>

              <div className="cc-sub-card p-4">
                <div className="text-[13px] font-extrabold mb-1">Checks</div>
                <div className="flex gap-2 py-1 text-[12.5px]">
                  <span style={{ color: summary.trim().length >= 20 ? '#248046' : '#B86B00' }}>
                    ●
                  </span>
                  <span>
                    {summary.trim().length >= 20
                      ? 'Summary present for guide cards'
                      : 'Add a 1–2 sentence intro summary'}
                  </span>
                </div>
                <div className="flex gap-2 py-1 text-[12.5px]">
                  <span style={{ color: chapters.length > 0 ? '#248046' : '#C43C29' }}>●</span>
                  <span>{chapters.length} chapter block(s) configured</span>
                </div>
              </div>
            </aside>
          </>
        ) : activeEntry?.notice ? (
          <div className="cc-sub-card p-5 max-w-2xl">
            <div className="font-mono text-[11px] uppercase tracking-wider text-[#085E61]">
              Calendar notice · /{activeEntry.slug}
            </div>
            <h2 className="mt-1 font-display text-[26px] font-medium">
              {activeEntry.notice.title}
            </h2>
            <p className="mt-2 text-sm text-[#4A443A]">
              {activeEntry.notice.note || 'Official exam date / calendar notice.'}
            </p>
            <div className="mt-4">
              <Link to="/admin/bank?tab=calendar" className="cc-primary-btn">
                Edit in Calendar &amp; notices →
              </Link>
            </div>
          </div>
        ) : (
          <div className="p-8 text-sm text-secondary">
            Select a guide or notice on the left, or click <strong>New</strong> to draft one.
          </div>
        )}
      </div>

      {toast && (
        <div role="status" className="cc-toast">
          <span>{toast}</span>
        </div>
      )}
    </section>
  )
}
