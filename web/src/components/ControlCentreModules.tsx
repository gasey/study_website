import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { reviewRequest } from '../lib/review'
import type { SchemeRevision } from '../lib/bankOrganization'
import BankOrganization from '../screens/BankOrganization'
import GroupBAdminAudit from './GroupBAdminAudit'

interface CollectionSummary {
  id: string
  title: string
  description?: string
  exam_id?: string | null
  question_count?: number
  status?: string
}

interface UnifiedModule {
  key: string
  id: string
  kind: 'Exam scheme' | 'Learning module'
  name: string
  status: string
  statusColor: string
  maps: string[]
  versionLine: string
  changeLine: string
  sections: {
    n: string
    title: string
    meta: string
    items: { kind: string; bg: string; c: string; title: string; meta: string }[]
  }[]
  checks: { ok: 'ok' | 'warn' | 'bad'; title: string; detail: string }[]
  learnerLine: string
  editHref: string
  tagsHref: string
  previewHref: string
}

export default function ControlCentreModules({ canWrite }: { canWrite: boolean }) {
  const [surface, setSurface] = useState<'builder' | 'advanced'>('builder')
  const [schemes, setSchemes] = useState<SchemeRevision[]>([])
  const [collections, setCollections] = useState<CollectionSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selectedKey, setSelectedKey] = useState('')

  useEffect(() => {
    let live = true
    setLoading(true)
    Promise.allSettled([
      reviewRequest<{ items: SchemeRevision[] }>('/admin/bank/organization/schemes'),
      reviewRequest<CollectionSummary[]>('/collections'),
    ])
      .then(([s, m]) => {
        if (!live) return
        if (s.status==='fulfilled') setSchemes(s.value.items || [])
        if (m.status==='fulfilled') setCollections(Array.isArray(m.value) ? m.value : [])
        if (s.status==='rejected'||m.status==='rejected') setError('Could not check '+[s.status==='rejected'?'exam schemes':null,m.status==='rejected'?'modules':null].filter(Boolean).join(' and ')+'. Retry this page; missing rows are unknown, not zero.')
      })
      .catch((e) => {
        if (live) setError(e instanceof Error ? e.message : 'Could not load modules')
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    return () => {
      live = false
    }
  }, [])

  const items: UnifiedModule[] = useMemo(() => {
    const latestSchemes = schemes.filter(
      (s, i) => schemes.findIndex((t) => t.scheme_id === s.scheme_id) === i,
    )

    const fromSchemes: UnifiedModule[] = latestSchemes.map((s) => {
      const p = s.payload
      const totalSections = p.papers.reduce((acc, paper) => acc + (paper.sections?.length || 0), 0)
      const totalQs = p.papers.reduce((acc, paper) => acc + (paper.questions || 0), 0)
      return {
        key: `scheme:${s.scheme_id}`,
        id: s.scheme_id,
        kind: 'Exam scheme',
        name: p.title || s.scheme_id,
        status: p.state === 'verified' ? `Live r${s.revision}` : `${p.state} r${s.revision}`,
        statusColor: p.state === 'verified' ? '#185A30' : '#7E4800',
        maps: [
          `Exam: ${p.exam_key || 'General'}`,
          `Edition: ${p.edition || 'Unspecified'}`,
          `Era: ${p.period}`,
        ],
        versionLine: `Revision r${s.revision} · ${p.state}`,
        changeLine: `${p.papers.length} paper${p.papers.length === 1 ? '' : 's'} · ${totalSections} sections${totalQs ? ` · ${totalQs} printed Qs` : ''}`,
        sections: p.papers.map((paper, idx) => ({
          n: String(idx + 1).padStart(2, '0'),
          title: paper.title || paper.key,
          meta: [
            paper.questions ? `${paper.questions} Qs` : null,
            paper.duration_minutes ? `${paper.duration_minutes} min` : null,
            paper.marks ? `${paper.marks} marks` : null,
          ]
            .filter(Boolean)
            .join(' · ') || paper.format.toUpperCase(),
          items: paper.sections?.length
            ? paper.sections.map((sec) => ({
                kind: sec.format.toUpperCase(),
                bg: sec.format === 'mcq' ? '#DEF3E5' : '#E4ECFF',
                c: sec.format === 'mcq' ? '#185A30' : '#1A3FA3',
                title: sec.title,
                meta: [
                  sec.questions ? `${sec.questions} Qs` : null,
                  sec.marks ? `${sec.marks} m` : null,
                ]
                  .filter(Boolean)
                  .join(' · ') || sec.allocation || 'Section',
              }))
            : [
                {
                  kind: 'PAPER',
                  bg: '#F0E7FE',
                  c: '#5B21B6',
                  title: paper.instructions || `${paper.title} · full paper composition`,
                  meta: paper.format.toUpperCase(),
                },
              ],
        })),
        checks: [
          {
            ok: p.source_checked ? 'ok' : 'warn',
            title: 'Source verification',
            detail: p.source_checked
              ? 'Official notification and scheme applicability verified.'
              : 'Source applicability checkbox not yet ticked on this revision.',
          },
          {
            ok: p.papers.length > 0 ? 'ok' : 'bad',
            title: 'Papers & structure',
            detail: `${p.papers.length} paper${p.papers.length === 1 ? '' : 's'} configured (${totalSections} sections).`,
          },
          {
            ok: p.source_url ? 'ok' : 'warn',
            title: 'Evidence URL',
            detail: p.source_url || 'No official source URL attached yet.',
          },
        ],
        learnerLine:
          'Editing a scheme creates a new revision. Existing papers and completed mocks stay pinned to the exact edition they were taken under.',
        editHref: '/admin/bank?tab=organization&organization_view=schemes',
        tagsHref: `/admin/bank?tab=retag&tag_issue=all`,
        previewHref: '/exams',
      }
    })

    const fromCollections: UnifiedModule[] = collections.map((m) => ({
      key: `mod:${m.id}`,
      id: m.id,
      kind: 'Learning module',
      name: m.title,
      status: m.status || 'Live',
      statusColor: '#185A30',
      maps: [
        `Module ID: ${m.id}`,
        m.exam_id ? `Exam: ${m.exam_id}` : 'Reusable collection',
      ],
      versionLine: 'Live module composition',
      changeLine: m.question_count
        ? `${m.question_count.toLocaleString('en-IN')} linked questions`
        : 'Source-paper & rule-based composition',
      sections: [
        {
          n: '01',
          title: 'Source composition & rules',
          meta: 'Live bank references',
          items: [
            {
              kind: 'RULE',
              bg: '#E4ECFF',
              c: '#1A3FA3',
              title:
                m.description ||
                'Draws canonical questions by reference — edits in Questions update here automatically.',
              meta: m.question_count ? `${m.question_count} Qs` : 'Dynamic',
            },
            {
              kind: 'TAGS',
              bg: '#DEF3E5',
              c: '#185A30',
              title: 'Review subject & topic taxonomy for this module',
              meta: 'Review',
            },
          ],
        },
      ],
      checks: [
        {
          ok: 'warn',
          title: 'Reference integrity not checked here',
          detail: 'This summary has not run an exact source and question integrity check.',
        },
        {
          ok: 'warn',
          title: 'Tag coverage not checked here',
          detail: 'Open the module-scoped tag review to inspect unresolved classifications.',
        },
      ],
      learnerLine:
        'Learners keep their progress when a module updates and see newly matched questions cleanly without losing completed attempts.',
      editHref: `/admin/bank?tab=editorial&scope=${encodeURIComponent('module:' + m.id)}`,
      tagsHref: `/admin/bank?tab=retag&tag_module=${encodeURIComponent(m.id)}`,
      previewHref: `/exams/${encodeURIComponent(m.id)}`,
    }))

    return [...fromCollections, ...fromSchemes]
  }, [schemes, collections])

  const active = useMemo(
    () => items.find((m) => m.key === selectedKey) || items[0] || null,
    [items, selectedKey],
  )

  if (surface === 'advanced') {
    return (
      <div className="p-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setSurface('builder')}
            className="cc-outline-btn"
          >
            ← Back to Module builder view
          </button>
        </div>
        <BankOrganization canWrite={canWrite} />
      </div>
    )
  }

  return (
    <section className="cc-mod-shell" aria-label="Modules and exams workspace">
      {/* Left Modules Rail */}
      <aside className="cc-mod-rail">
        <div className="flex items-center justify-between px-2.5 pt-0.5 pb-2">
          <span className="cc-mono-eyebrow">Modules &amp; schemes</span>
          <Link to="/admin/bank?tab=add-exam" className="cc-link-inline text-xs">
            + New
          </Link>
        </div>

        {loading && <div className="p-3 text-xs text-secondary">Loading modules…</div>}
        {error && <div className="p-3 text-xs text-[#99291A]">{error}</div>}

        <div className="flex flex-col gap-0.5">
          {items.map((m) => {
            const on = active?.key === m.key
            return (
              <button
                key={m.key}
                type="button"
                onClick={() => setSelectedKey(m.key)}
                className={`cc-mod-item${on ? ' is-active' : ''}`}
              >
                <div className="text-[13.5px] font-bold leading-snug">{m.name}</div>
                <div className="mt-1 flex items-center gap-1.5 text-[11.5px] text-[#4A443A]">
                  <span>{m.kind}</span>
                  <span style={{ color: m.statusColor }}>· {m.status}</span>
                </div>
              </button>
            )
          })}
        </div>

        <div className="mt-4 border-t border-[#E2D9C5] pt-3 px-2">
          <button
            type="button"
            onClick={() => setSurface('advanced')}
            className="cc-link-inline text-xs"
          >
            Open raw scheme &amp; paper editor →
          </button>
        </div>
      </aside>

      {/* Main Builder + Sticky Readiness Rail */}
      <div className="cc-mod-body">
        {active ? (
          <>
            <div className="min-w-0 flex-[2_1_520px] flex flex-col gap-3.5">
              <div>
                <div className="font-mono text-[11px] uppercase tracking-wider text-[#5B21B6]">
                  {active.kind}
                </div>
                <h2 className="mt-1 font-display text-[28px] font-medium leading-tight">
                  {active.name}
                </h2>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {active.maps.map((mp) => (
                    <span
                      key={mp}
                      className="rounded-full bg-[#F0E7FE] px-2.5 py-0.5 text-[12px] font-semibold text-[#5B21B6]"
                    >
                      {mp}
                    </span>
                  ))}
                </div>
              </div>
              {(active.id==='group-b-non-gazetted'||active.id==='group-b-gazetted')&&<GroupBAdminAudit collectionId={active.id}/>}

              <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-[8px] bg-[#F9EBD0] px-3 py-2 text-[12.5px] text-[#5B3D08]">
                <b>{active.versionLine}</b>
                <span>{active.changeLine}</span>
              </div>

              {active.sections.map((s) => (
                <div key={s.n} className="rounded-[12px] border border-[#E2D9C5] bg-[#FFFDF9]">
                  <div className="flex items-center gap-2.5 border-b border-[#E2D9C5] px-3.5 py-2.5">
                    <span className="font-mono text-[11px] text-[#6B6356]">{s.n}</span>
                    <span className="flex-1 text-[15px] font-extrabold">{s.title}</span>
                    <span className="text-[12px] text-[#4A443A]">{s.meta}</span>
                    <button
                      type="button"
                      onClick={() => setSurface('advanced')}
                      className="cc-link-inline text-xs"
                    >
                      Edit
                    </button>
                  </div>
                  {s.items.map((it, idx) => (
                    <div
                      key={idx}
                      className="grid grid-cols-[18px_86px_minmax(0,1fr)_auto] items-center gap-2.5 border-b border-[#EFE8D9] px-3.5 py-2.5 last:border-b-0"
                    >
                      <span className="text-[#A89F8E]" aria-hidden="true">
                        ⋮⋮
                      </span>
                      <span
                        className="rounded-full px-2 py-0.5 text-center font-mono text-[10px] uppercase tracking-wider font-bold"
                        style={{ background: it.bg, color: it.c }}
                      >
                        {it.kind}
                      </span>
                      <span className="min-w-0 text-[13.5px]">{it.title}</span>
                      <span className="font-mono text-[11.5px] text-[#4A443A] whitespace-nowrap">
                        {it.meta}
                      </span>
                    </div>
                  ))}
                </div>
              ))}
            </div>

            {/* Sticky Readiness & Learners Rail */}
            <aside className="min-w-0 flex-[1_1_280px] max-w-[360px] flex flex-col gap-3.5 sticky top-4">
              <div className="cc-sub-card p-4">
                <div className="text-[13px] font-extrabold mb-1">Readiness</div>
                {active.checks.map((c) => {
                  const bg =
                    c.ok === 'ok' ? '#248046' : c.ok === 'warn' ? '#B86B00' : '#C43C29'
                  const mark = c.ok === 'ok' ? '✓' : c.ok === 'warn' ? '!' : '×'
                  return (
                    <div
                      key={c.title}
                      className="flex gap-2.5 border-b border-[#EFE8D9] py-2 text-[13px] leading-snug last:border-b-0"
                    >
                      <span
                        className="mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-[#FFFDF9]"
                        style={{ background: bg }}
                      >
                        {mark}
                      </span>
                      <div>
                        <b>{c.title}</b>
                        <div className="text-[12.5px] text-[#4A443A]">{c.detail}</div>
                      </div>
                    </div>
                  )
                })}
                <div className="mt-2 text-[12px] text-[#6B6356]">
                  This summary is informational. Check the source-bound editor before publishing.
                </div>
              </div>

              <div className="cc-sub-card p-4 flex flex-col gap-2.5">
                <div className="text-[13px] font-extrabold">Learners</div>
                <div className="text-[13px] leading-relaxed text-[#4A443A]">
                  {active.learnerLine}
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setSurface('advanced')}
                    className="cc-primary-btn"
                  >
                    Edit scheme &amp; papers
                  </button>
                  <Link to={active.previewHref} className="cc-outline-btn">
                    Preview as learner
                  </Link>
                </div>
                <div className="flex flex-wrap gap-3 text-xs pt-1">
                  <Link to={active.tagsHref} className="cc-link-inline">
                    Clean up tags
                  </Link>
                  <Link to={active.editHref} className="cc-link-inline">
                    Editorial scope
                  </Link>
                  <Link to="/admin/bank?tab=modules" className="cc-link-inline">
                    Comparisons
                  </Link>
                </div>
              </div>
            </aside>
          </>
        ) : (
          !loading && (
            <div className="cc-sub-card p-6 text-sm text-secondary">
              No modules or exam schemes loaded yet.{' '}
              <button
                type="button"
                onClick={() => setSurface('advanced')}
                className="cc-link-inline"
              >
                Open scheme editor →
              </button>
            </div>
          )
        )}
      </div>
    </section>
  )
}
