import { useEffect, useMemo, useState } from 'react'
import mesData from '../data/exam-guides/mes.json'
import type { ExamGuide, ExamScheme, SyllabusPaper } from '../lib/examGuides'
import { mesBranchToTrackBranch, trackBranchToMesBranch } from '../lib/examModule'

export { mesBranchToTrackBranch, trackBranchToMesBranch }

export const MES_CHECKLIST_STORAGE_KEY = 'finna.mes.checklist.v1'

const MES_GUIDE = mesData as ExamGuide

export interface MesPaperSelection {
  scheme: ExamScheme
  availableBranches: ExamGuide['branches']
  branch: ExamGuide['branches'][number]
  compulsoryPapers: SyllabusPaper[]
  technicalPapers: SyllabusPaper[]
  allPapers: SyllabusPaper[]
}

/** Pure selector returning scheme, active branch, compulsory papers, and branch technical papers from mes.json. */
export function getMesPapersForSelection(
  guide: ExamGuide,
  schemeId: string | null | undefined,
  mesBranchId: string | null | undefined,
): MesPaperSelection {
  const scheme = guide.schemes.find((s) => s.id === schemeId) || guide.schemes[0]
  const availableBranches = guide.branches.filter((b) => scheme.branchIds.includes(b.id))
  const fallbackBranch =
    availableBranches.find((b) => b.id === guide.defaultBranchId) ||
    availableBranches[0] ||
    guide.branches[0]
  const branch = availableBranches.find((b) => b.id === mesBranchId) || fallbackBranch
  const compulsoryPapers = guide.syllabus.filter(
    (p) => p.schemeId === scheme.id && p.branchId === null,
  )
  const technicalPapers = guide.syllabus.filter(
    (p) => p.schemeId === scheme.id && p.branchId === branch.id,
  )
  return {
    scheme,
    availableBranches,
    branch,
    compulsoryPapers,
    technicalPapers,
    allPapers: [...compulsoryPapers, ...technicalPapers],
  }
}

function readMesChecklist(): Record<string, true> {
  try {
    if (typeof localStorage === 'undefined') return {}
    const parsed = JSON.parse(localStorage.getItem(MES_CHECKLIST_STORAGE_KEY) || '{}')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, true> = {}
    for (const [k, v] of Object.entries(parsed)) {
      if (v === true) out[k] = true
    }
    return out
  } catch {
    return {}
  }
}

function writeMesChecklist(next: Record<string, true>) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(MES_CHECKLIST_STORAGE_KEY, JSON.stringify(next))
    }
  } catch {
    /* session-only when storage is unavailable */
  }
}

function checklistUnitKey(schemeId: string, branchId: string, paperId: string, unitId: string): string {
  return `${schemeId}:${branchId}:${paperId}:${unitId}`
}

function formatDuration(minutes: number | null): string {
  if (!minutes || minutes <= 0) return ''
  if (minutes % 60 === 0) {
    const hrs = minutes / 60
    return hrs === 1 ? '1 hour' : `${hrs} hours`
  }
  return `${minutes} min`
}

export interface MesSyllabusPanelProps {
  activeBranchKey: string | null
  urlBranchRaw?: string | null
  availableBranchKeys?: string[]
  officialPdfUrl?: string
  onSelectBranch: (trackBranchKey: string) => void
  onOpenPractice: (extra?: Record<string, string>) => void
  onOpenMocks: () => void
  onOpenPapers?: () => void
}

export default function MesSyllabusPanel({
  activeBranchKey,
  urlBranchRaw,
  availableBranchKeys,
  officialPdfUrl,
  onSelectBranch,
  onOpenPractice,
  onOpenMocks,
  onOpenPapers,
}: MesSyllabusPanelProps) {
  const [schemeId, setSchemeId] = useState<string>(MES_GUIDE.defaultSchemeId)
  const [selectedMesBranch, setSelectedMesBranch] = useState<string>(() =>
    trackBranchToMesBranch(activeBranchKey || urlBranchRaw),
  )
  const [checklist, setChecklist] = useState<Record<string, true>>(readMesChecklist)
  const [expandedUnits, setExpandedUnits] = useState<Record<string, boolean>>({})
  const [sourcesOpen, setSourcesOpen] = useState(false)

  // Keep local MES branch synchronized when the learner switches branch in the ExamModule header.
  useEffect(() => {
    if (activeBranchKey && activeBranchKey !== 'all' && activeBranchKey !== 'common') {
      setSelectedMesBranch(trackBranchToMesBranch(activeBranchKey))
    } else if (urlBranchRaw && urlBranchRaw !== 'all' && urlBranchRaw !== 'common') {
      setSelectedMesBranch(trackBranchToMesBranch(urlBranchRaw))
    }
  }, [activeBranchKey, urlBranchRaw])

  const selection = useMemo(
    () => getMesPapersForSelection(MES_GUIDE, schemeId, selectedMesBranch),
    [schemeId, selectedMesBranch],
  )

  const totalWrittenMarks = useMemo(
    () => selection.allPapers.reduce((acc, p) => acc + (p.marks || 0), 0),
    [selection.allPapers],
  )

  const unitKeys = useMemo(() => {
    const keys: string[] = []
    for (const p of selection.allPapers) {
      for (const u of p.units) {
        keys.push(checklistUnitKey(selection.scheme.id, selection.branch.id, p.id, u.id))
      }
    }
    return keys
  }, [selection])

  const coveredCount = useMemo(
    () => unitKeys.filter((k) => checklist[k]).length,
    [unitKeys, checklist],
  )
  const progressPct = unitKeys.length > 0 ? Math.round((coveredCount / unitKeys.length) * 100) : 0

  const allExpanded = useMemo(() => {
    if (unitKeys.length === 0) return false
    return unitKeys.every((k) => expandedUnits[k])
  }, [unitKeys, expandedUnits])

  const handleToggleUnit = (key: string) => {
    setChecklist((prev) => {
      const next = { ...prev }
      if (next[key]) delete next[key]
      else next[key] = true
      writeMesChecklist(next)
      return next
    })
  }

  const handleToggleExpand = (key: string) => {
    setExpandedUnits((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  const handleExpandAll = () => {
    if (allExpanded) {
      setExpandedUnits({})
      return
    }
    const next: Record<string, boolean> = {}
    for (const k of unitKeys) next[k] = true
    setExpandedUnits(next)
  }

  const handlePickBranch = (mesBranchId: string) => {
    setSelectedMesBranch(mesBranchId)
    onSelectBranch(mesBranchToTrackBranch(mesBranchId))
  }

  const branchHasBankPapers = useMemo(() => {
    if (!availableBranchKeys || availableBranchKeys.length === 0) return true
    const trackKey = mesBranchToTrackBranch(selection.branch.id)
    return (
      availableBranchKeys.includes(trackKey) ||
      (trackKey === 'agricultural' && availableBranchKeys.includes('agriculture-allied'))
    )
  }, [availableBranchKeys, selection.branch.id])

  const sourceById = useMemo(() => {
    const map = new Map<string, ExamGuide['sources'][number]>()
    for (const s of MES_GUIDE.sources) map.set(s.id, s)
    return map
  }, [])

  const renderPaperCard = (paper: SyllabusPaper, badge: string) => {
    const paperKeys = paper.units.map((u) =>
      checklistUnitKey(selection.scheme.id, selection.branch.id, paper.id, u.id),
    )
    const paperDone = paperKeys.filter((k) => checklist[k]).length
    const dur = formatDuration(paper.durationMinutes)
    const src = sourceById.get(paper.sourceId)

    return (
      <section key={paper.id} className="fexam-card fmes-paper-card">
        <div className="fmes-paper-head">
          <div className="fmes-paper-title-wrap">
            <span className="fmes-paper-badge">{badge}</span>
            <h3>{paper.title}</h3>
          </div>
          <div className="fmes-paper-meta">
            {paper.marks != null && <span className="fexam-code">{paper.marks} marks</span>}
            {dur && <span className="fexam-code">{dur}</span>}
            {paper.units.length > 0 && (
              <span className="fmes-paper-done">
                {paperDone}/{paper.units.length}
              </span>
            )}
          </div>
        </div>
        <div className="fmes-paper-sub">
          <span>{paper.format}</span>
          {paper.sourcePage != null && (
            <span className="fexam-code">Gazette p. {paper.sourcePage}</span>
          )}
          {src && src.url.startsWith('https://') && (
            <a
              href={src.url}
              target="_blank"
              rel="noreferrer"
              className="fmes-src-inline"
            >
              Source ↗
            </a>
          )}
        </div>

        {paper.units.length === 0 ? (
          <p className="fexam-muted fmes-empty-units">
            Cover-verified archived sitting — no separate unit-by-unit breakdown was published for this paper.
            {onOpenPapers ? ' Open Past papers to inspect original booklets.' : ''}
          </p>
        ) : (
          <div className="fmes-units">
            {paper.units.map((u, idx) => {
              const key = checklistUnitKey(selection.scheme.id, selection.branch.id, paper.id, u.id)
              const done = Boolean(checklist[key])
              const open = Boolean(expandedUnits[key])
              return (
                <div key={u.id} className={'fmes-unit' + (done ? ' is-done' : '') + (open ? ' is-open' : '')}>
                  <div className="fmes-unit-row">
                    <button
                      type="button"
                      className="fexam-check"
                      aria-pressed={done}
                      aria-label={(done ? 'Unmark ' : 'Mark ') + u.title + ' covered'}
                      onClick={() => handleToggleUnit(key)}
                    >
                      {done ? '✓' : ''}
                    </button>
                    <button
                      type="button"
                      className="fmes-unit-toggle"
                      aria-expanded={open}
                      onClick={() => handleToggleExpand(key)}
                    >
                      <span className="fmes-unit-idx">U{idx + 1}</span>
                      <span className="fmes-unit-title">{u.title}</span>
                      <span className="fmes-unit-chev" aria-hidden="true">
                        {open ? '▾' : '▸'}
                      </span>
                    </button>
                  </div>
                  {open && <p className="fmes-unit-desc">{u.description}</p>}
                </div>
              )
            })}
          </div>
        )}
      </section>
    )
  }

  return (
    <div className="fexam-stack is-tight fmes-panel">
      {/* Official Scheme & PDF Header */}
      <section className="fexam-card fmes-hero">
        <div className="fmes-hero-top">
          <div className="fmes-hero-copy">
            <span className="fexam-kicker is-link">{MES_GUIDE.eyebrow} · Official Syllabus Guide</span>
            <h2>Mizoram Engineering Service · 7-Branch Official Guide</h2>
          </div>
          {officialPdfUrl && (
            <a
              href={officialPdfUrl}
              target="_blank"
              rel="noreferrer"
              className="fexam-btn is-ghost"
              style={{ textDecoration: 'none' }}
            >
              2013 Regulations PDF ↗
            </a>
          )}
        </div>

        {/* Official Scheme Switcher */}
        <div className="fmes-scheme-bar">
          <div className="fexam-seg" role="group" aria-label="Official MES examination scheme">
            {MES_GUIDE.schemes.map((s) => {
              const on = s.id === selection.scheme.id
              const label = s.id === 'regulations-2013' ? 'Regulations 2013 (Current)' : 'Legacy 2012'
              return (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={on}
                  className={on ? 'is-on' : ''}
                  onClick={() => setSchemeId(s.id)}
                >
                  {label}
                </button>
              )
            })}
          </div>
          <span className={'fmes-status-pill' + (selection.scheme.status === 'verified' ? ' is-verified' : ' is-archive')}>
            {selection.scheme.status === 'verified' ? 'Current scheme' : 'Archived sitting'}
          </span>
        </div>

        <p className="fexam-muted fmes-scheme-desc">{selection.scheme.description}</p>

        <div className="fmes-scheme-stats">
          <span className="fmes-stat-chip">
            <strong>{selection.allPapers.length}</strong> papers listed
          </span>
          {totalWrittenMarks > 0 && (
            <span className="fmes-stat-chip">
              <strong>{totalWrittenMarks}</strong> written marks
              {selection.scheme.interviewMarks ? ` + ${selection.scheme.interviewMarks} interview` : ''}
            </span>
          )}
          <span className="fmes-stat-chip">
            <strong>{selection.availableBranches.length}</strong>{' '}
            {selection.availableBranches.length === 1 ? 'branch' : 'branches'} in scheme
          </span>
        </div>
      </section>

      {/* 7-Branch Pill Bar */}
      <section className="fexam-card fmes-branch-card" aria-label="MES Engineering Branches">
        <div className="fmes-branch-head">
          <span className="fexam-kicker">Select engineering branch</span>
          <span className="fexam-muted">{selection.branch.title}</span>
        </div>
        <div className="fmes-branch-pills" role="group" aria-label="Choose MES branch syllabus">
          {selection.availableBranches.map((b) => {
            const on = b.id === selection.branch.id
            return (
              <button
                key={b.id}
                type="button"
                aria-pressed={on}
                className={'fexam-chip fmes-branch-pill' + (on ? ' is-on' : '')}
                onClick={() => handlePickBranch(b.id)}
              >
                {b.short}
              </button>
            )
          })}
        </div>
      </section>

      {/* Progress Bar & 1-Click Study Actions */}
      <section className="fexam-card fmes-progress-card">
        <div className="fmes-progress-top">
          <div className="fmes-progress-copy">
            <strong>
              {selection.branch.title} · {coveredCount} / {unitKeys.length} units covered
            </strong>
            <span className="fexam-muted">
              {unitKeys.length > 0
                ? `${progressPct}% complete · Saved privately on this device`
                : 'Checklist applies to Regulations 2013 unit-by-unit syllabi.'}
            </span>
          </div>
          {unitKeys.length > 0 && (
            <button type="button" className="fexam-link-btn" onClick={handleExpandAll}>
              {allExpanded ? 'Collapse all topics' : 'Expand all topics'}
            </button>
          )}
        </div>
        {unitKeys.length > 0 && (
          <div
            className="fmes-progress-track"
            role="progressbar"
            aria-valuenow={progressPct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`${coveredCount} of ${unitKeys.length} syllabus units covered`}
          >
            <span className="fmes-progress-fill" style={{ width: `${progressPct}%` }} />
          </div>
        )}
        <div className="fmes-actions">
          <button
            type="button"
            className="fexam-btn"
            onClick={() => onOpenPractice()}
          >
            Practise {selection.branch.short} →
          </button>
          <button
            type="button"
            className="fexam-btn is-soft"
            onClick={onOpenMocks}
          >
            Start branch mock →
          </button>
          {onOpenPapers && (
            <button
              type="button"
              className="fexam-btn is-ghost"
              onClick={onOpenPapers}
            >
              Past papers
            </button>
          )}
        </div>
        {!branchHasBankPapers && (
          <p className="fexam-muted fmes-bank-note">
            Official syllabus &amp; checklist for {selection.branch.title} are ready above. Past-paper practice will use shared MES Compulsory papers until branch booklets are published.
          </p>
        )}
      </section>

      {/* Compulsory Papers */}
      {selection.compulsoryPapers.length > 0 && (
        <div className="fmes-group">
          <div className="fexam-syllabus-group-head">
            <span className="fexam-kicker">Compulsory Papers · All Branches</span>
            <span className="fexam-muted">
              {selection.compulsoryPapers.length}{' '}
              {selection.compulsoryPapers.length === 1 ? 'paper' : 'papers'}
            </span>
          </div>
          {selection.compulsoryPapers.map((p) => renderPaperCard(p, 'Compulsory'))}
        </div>
      )}

      {/* Selected Branch Technical Papers */}
      {selection.technicalPapers.length > 0 ? (
        <div className="fmes-group">
          <div className="fexam-syllabus-group-head">
            <span className="fexam-kicker is-link">
              {selection.branch.title} · Technical Papers
            </span>
            <span className="fexam-muted">
              {selection.technicalPapers.length}{' '}
              {selection.technicalPapers.length === 1 ? 'paper' : 'papers'}
            </span>
          </div>
          {selection.technicalPapers.map((p, idx) =>
            renderPaperCard(p, `Technical Paper ${idx === 0 ? 'I' : idx === 1 ? 'II' : 'III'}`),
          )}
        </div>
      ) : (
        <div className="fexam-card fmes-legacy-note">
          <strong>Legacy January 2012 Technical Booklets</strong>
          <p className="fexam-muted">
            MPSC archived 2012 P&amp;E technical papers for Mechanical, Electrical and Electronics without a consolidated unit syllabus. Switch to{' '}
            <button
              type="button"
              className="fexam-link-btn is-strong"
              onClick={() => setSchemeId('regulations-2013')}
              style={{ minHeight: 'auto', display: 'inline' }}
            >
              Regulations 2013 (Current)
            </button>{' '}
            for the full 7-branch official unit syllabus.
          </p>
        </div>
      )}

      {/* Collapsible Official MPSC Gazette Sources */}
      <section className="fexam-card fmes-sources">
        <button
          type="button"
          className="fmes-sources-toggle"
          aria-expanded={sourcesOpen}
          onClick={() => setSourcesOpen((v) => !v)}
        >
          <span>
            <strong>Official MPSC Gazette &amp; Archive Sources</strong>
            <span className="fexam-code" style={{ marginLeft: 8 }}>
              {MES_GUIDE.sources.length} citations
            </span>
          </span>
          <span aria-hidden="true">{sourcesOpen ? '▾' : '▸'}</span>
        </button>
        {sourcesOpen && (
          <ul className="fmes-sources-list">
            {MES_GUIDE.sources.map((src) => {
              const isSafeExternal = src.url.startsWith('https://')
              return (
                <li key={src.id} className="fmes-source-item">
                  {isSafeExternal ? (
                    <a href={src.url} target="_blank" rel="noreferrer">
                      {src.title} ↗
                    </a>
                  ) : (
                    <span>{src.title}</span>
                  )}
                  <span className="fexam-code">Checked {src.checkedOn}</span>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
