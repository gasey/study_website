// The reused question browser was styled by the old exam page's sheets.
import '../styles/exam-experience.css'
import '../styles/exam-overview.css'
import '../styles/legacy-udc-ldc.css'
import '../styles/legacy-combined-prelims.css'
import '../styles/legacy-learning-dashboard.css'
import '../styles/finna-exam.css'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  getCollection,
  getEssayCatalog,
  getExamBookmarks,
  getExamProgress,
  getExamStudyTopics,
  listMocks,
  removeExamBookmark,
  saveExamBookmark,
  setPrimaryExam,
  type CollectionDetail,
  type CollectionPaper,
  type EssayCatalog,
  type ExamProgressSummary,
  type ExamStudyTopics,
  type MockSummary,
} from '../lib/api'
import { addLocalTrackedExam, removeLocalTrackedExam } from '../lib/trackedExams'
import { groupMcsBooklets } from '../lib/mcsBooklets'
import { groupSourceBooklets, representativeBooklet, sourceBookletIdentity } from '../lib/sourceBooklets'
import { categoryLabel, examCard } from '../lib/examBoard'
import { cadreLabel, examCadre } from '../lib/examCadre'
import {
  extractTechnicalSections,
  isTechnicalBranchId,
  isTechnicalExam,
  readTrackPref,
  resolveModuleBranchKey,
  writeTrackPref,
} from '../lib/examTracks'
import {
  EXAM_TABS,
  MES_GUIDE_BRANCHES,
  RELATED_NOTE,
  RELATION_LABEL,
  WRITING_TAB,
  buildDynamicTechnicalSections,
  examConfig,
  examFamily,
  examRelations,
  isGroupBTechnicalBranchActive,
  normalizePaperNumber,
  paperTitle,
  readRevised,
  resolveSections,
  sectionPracticeHref,
  sectionPracticeParams,
  tabFromView,
  trackBranchToMesBranch,
  writeRevised,
  type ExamFamily,
  type ExamTab,
  type LegacyArchiveInfo,
  type ResolvedSection,
} from '../lib/examModule'
import ConceptBook from '../components/ConceptBook'
import ExamCountdownBanner from '../components/ExamCountdownBanner'
import ModuleEssayTrends from '../components/ModuleEssayTrends'
import { accountContext } from '../lib/accountContext'
import { readLatestExamBookmark } from '../lib/moduleBookmark'

const ExamPractice = lazy(() => import('./ExamPractice'))
const MesSyllabusPanel = lazy(() => import('../components/MesSyllabusPanel'))

/** Exam module v2 (design_handoff_finna_redesign → "Finna Exam Module v2").
 *  One page per exam: header, five tabs and a right rail. Practice reuses the
 *  existing question browser; mocks hand off to the existing MockRunner. */

const RAIL = [
  { to: '/daily-brief', img: '/images/discover/calendar.webp', kicker: 'Daily brief', tone: '#B45309', title: "Today's current affairs in five minutes", line: 'Short Mizoram and national updates.' },
  { to: '/garden', img: '/images/discover/guides.webp', kicker: 'Finna Garden', tone: '#0F7A57', title: 'Watch your sections grow', line: 'Each section is a plant. Revise to keep it from wilting.' },
  { to: '/chronicle', img: '/images/discover/chronicle.webp', kicker: 'Chronicle', tone: '#9D174D', title: 'Dates that keep coming back', line: 'A timeline of events and important days asked in MPSC papers.' },
  { to: '/atlas', img: '/images/discover/atlas.webp', kicker: 'Atlas', tone: '#0F7A57', title: 'See the places behind the questions', line: 'Maps for rivers, peaks, borders and districts.' },
  { to: '/stats', img: '/images/discover/stats.webp', kicker: 'Stats', tone: '#0369A1', title: "India's ranks, kept up to date", line: 'Indicators and indices from official sources.' },
  { to: '/calendar', img: '/images/discover/calendar.webp', kicker: 'Exam calendar', tone: '#1A3FBF', title: 'Never miss a notification', line: 'Dates, deadlines and admit cards in one place.' },
  { to: '/revise', img: '/images/discover/guides.webp', kicker: 'Revise', tone: '#5B21B6', title: 'Questions you got wrong come back', line: 'Spaced review of your mistakes and saved questions.' },
]

const DISMISS_KEY = 'finna_suggest_dismissed_v1'

export default function ExamModule() {
  const { id = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  const tab = tabFromView(params.get('view'))

  const [c, setC] = useState<CollectionDetail | null>(null)
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const [topics, setTopics] = useState<ExamStudyTopics | null>(null)
  const [sectionTopics, setSectionTopics] = useState<Record<string, ExamStudyTopics | null>>({})
  const [signedIn, setSignedIn] = useState<boolean | null>(null)
  const [saved, setSaved] = useState<string[]>([])
  const [primary, setPrimary] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [progress, setProgress] = useState<ExamProgressSummary | null>(null)
  const [mocks, setMocks] = useState<MockSummary[]>([])
  const [writingCatalog, setWritingCatalog] = useState<EssayCatalog | null>(null)
  const [siblingTitles, setSiblingTitles] = useState<Record<string, string>>({})
  const [dismissed, setDismissed] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(DISMISS_KEY) || '[]')
    } catch {
      return []
    }
  })

  const rel = examRelations(id)

  const branchMeta = useMemo(
    () =>
      c
        ? extractTechnicalSections(c.section_list.filter((s) => s.questions > 0))
        : { commonPaths: [] as string[], commonLabel: 'Common papers', branchOptions: [] },
    [c],
  )
  const isCommonFirstModule = id === 'group-b-non-gazetted' || id === 'group-b-gazetted'
  const hasBranchPicker = branchMeta.branchOptions.length >= 2
  const urlBranchRaw = params.get('branch')
  const activeBranchKey = useMemo(() => {
    if (!hasBranchPicker) return null
    if (urlBranchRaw === 'all') return null
    if (urlBranchRaw === 'common') return 'common'
    if (urlBranchRaw) return resolveModuleBranchKey(urlBranchRaw, branchMeta.branchOptions)
    const pref = readTrackPref()
    if (isCommonFirstModule) {
      if (pref.track === 'technical' && pref.branch !== 'all') {
        return resolveModuleBranchKey(pref.branch, branchMeta.branchOptions) || 'common'
      }
      return 'common'
    }
    return resolveModuleBranchKey(pref.branch, branchMeta.branchOptions)
  }, [hasBranchPicker, isCommonFirstModule, urlBranchRaw, branchMeta.branchOptions])
  const includeCommon = params.get('common') !== '0'
  const activeSectionPaths = useMemo(() => {
    if (!hasBranchPicker || !activeBranchKey) return undefined
    if (activeBranchKey === 'common') return branchMeta.commonPaths
    const branchPath = `technical/${activeBranchKey}`
    return includeCommon ? [...branchMeta.commonPaths, branchPath] : [branchPath]
  }, [hasBranchPicker, activeBranchKey, includeCommon, branchMeta.commonPaths])
  const activeSectionPathsKey = (activeSectionPaths || []).join(',')

  const scopedCollection = useMemo<CollectionDetail | null>(() => {
    if (!c) return null
    const nonEmptySections = c.section_list.filter((s) => s.questions > 0)
    if (!activeSectionPaths?.length) {
      return nonEmptySections.length === c.section_list.length
        ? c
        : { ...c, section_list: nonEmptySections }
    }
    const allowed = new Set(activeSectionPaths)
    const paperList = c.paper_list.filter((p) => Boolean(p.section_path && allowed.has(p.section_path)))
    const sectionList = nonEmptySections.filter((s) => allowed.has(s.path))
    const questions = sectionList.reduce((acc, s) => acc + s.questions, 0)
    const scorable = sectionList.reduce((acc, s) => acc + s.scorable, 0)
    const practiceCount = paperList.reduce((acc, p) => acc + p.practice_count, 0)
    return {
      ...c,
      paper_list: paperList,
      section_list: sectionList,
      questions: questions || c.questions,
      scorable,
      practice_count: practiceCount,
    }
  }, [c, activeSectionPaths])

  const selectBranch = (branchKey: string | null) => {
    if (branchKey && isTechnicalBranchId(branchKey)) {
      writeTrackPref({ track: 'technical', branch: branchKey })
    }
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (branchKey) next.set('branch', branchKey)
        else next.set('branch', 'all')
        if (!branchKey) next.delete('common')
        for (const stale of ['section', 'secs', 'subject_id', 'topics', 'topic_id', 'subtopic_id', 'offset']) {
          next.delete(stale)
        }
        return next
      },
      { replace: true },
    )
  }

  const toggleIncludeCommon = () => {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (includeCommon) next.set('common', '0')
        else next.delete('common')
        for (const stale of ['section', 'secs', 'subject_id', 'topics', 'topic_id', 'subtopic_id', 'offset']) {
          next.delete(stale)
        }
        return next
      },
      { replace: true },
    )
  }

  useEffect(() => {
    let live = true
    setC(null)
    setFailed(false)
    setTopics(null)
    setSectionTopics({})
    getCollection(id)
      .then((v) => {
        if (!live) return
        setC(v)
        const cfgSections = examConfig(v).sections || []
        const paths = Array.from(new Set(cfgSections.map((s) => s.sectionPath).filter((p): p is string => Boolean(p))))
        if (paths.length > 0) {
          Promise.all(
            paths.map((sp) =>
              getExamStudyTopics(id, undefined, sp)
                .then((res) => [sp, res] as const)
                .catch(() => [sp, null] as const),
            ),
          ).then((entries) => {
            if (!live) return
            setSectionTopics(Object.fromEntries(entries))
          })
        }
      })
      .catch(() => live && setFailed(true))
    return () => {
      live = false
    }
  }, [id, retry])

  useEffect(() => {
    let live = true
    const paths = activeSectionPathsKey ? activeSectionPathsKey.split(',') : undefined
    getExamStudyTopics(id, undefined, undefined, paths)
      .then((v) => live && setTopics(v))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [id, retry, activeSectionPathsKey])

  const hasDescriptivePapers = Boolean(c?.paper_list.some((p) => p.descriptive > 0))
  useEffect(() => {
    if (!c || !hasDescriptivePapers) {
      setWritingCatalog(null)
      return
    }
    let live = true
    getEssayCatalog('essay', { collection_id: c.id })
      .then((res) => {
        if (live) setWritingCatalog(res)
      })
      .catch(() => {
        if (live) setWritingCatalog(null)
      })
    return () => {
      live = false
    }
  }, [c, hasDescriptivePapers, retry])

  // Titles for related exams come from their own collections, never a guess.
  useEffect(() => {
    let live = true
    const ids = rel.siblings.map((s) => s.id)
    Promise.all(ids.map((sid) => getCollection(sid).then((v) => [sid, v.title] as const).catch(() => null))).then((rows) => {
      if (!live) return
      const out: Record<string, string> = {}
      for (const r of rows) if (r) out[r[0]] = r[1]
      setSiblingTitles(out)
    })
    return () => {
      live = false
    }
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let live = true
    const load = () =>
      accountContext()
        .then(async (a) => {
          if (!live) return
          setSignedIn(a.authenticated)
          if (!a.authenticated) return
          const b = await getExamBookmarks()
          if (!live) return
          setSaved(b.collection_ids)
          setPrimary(b.primary_collection_id)
        })
        .catch(() => live && setSignedIn(false))
    void load()
    window.addEventListener('ism-auth-change', load)
    return () => {
      live = false
      window.removeEventListener('ism-auth-change', load)
    }
  }, [])

  useEffect(() => {
    if (!signedIn) return
    let live = true
    getExamProgress()
      .then((rows) => live && setProgress(rows.find((r) => r.collection_id === id) || null))
      .catch(() => {})
    listMocks()
      .then((rows) => live && setMocks(rows.filter((m) => m.collection_id === id && m.submitted_at)))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [signedIn, id])

  const setTab = (t: ExamTab, extra?: Record<string, string>) => {
    const next = new URLSearchParams()
    if (t !== 'overview') next.set('view', t)
    const curBranch = params.get('branch')
    const curCommon = params.get('common')
    if (curBranch) next.set('branch', curBranch)
    if (curCommon === '0') next.set('common', '0')
    for (const [k, v] of Object.entries(extra || {})) next.set(k, v)
    setParams(next)
    window.scrollTo({ top: 0 })
  }

  const requireSignIn = () => navigate('/login?next=' + encodeURIComponent(pathname + search))

  async function toggleSave(target: string) {
    if (!signedIn) return requireSignIn()
    setBusy(true)
    setActionError('')
    const on = saved.includes(target)
    try {
      if (on) {
        await removeExamBookmark(target)
        removeLocalTrackedExam(target)
        setSaved((s) => s.filter((x) => x !== target))
        if (primary === target) setPrimary(null)
      } else {
        await saveExamBookmark(target)
        addLocalTrackedExam(target)
        setSaved((s) => [...s, target])
      }
    } catch {
      setActionError('That did not save. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  async function makeMain() {
    setBusy(true)
    setActionError('')
    try {
      const r = await setPrimaryExam(id)
      setPrimary(r.primary_collection_id)
    } catch {
      setActionError('Could not set your main exam. Try again.')
    } finally {
      setBusy(false)
    }
  }

  if (failed) {
    return (
      <div className="fexam">
        <div className="fexam-wrap">
          <p className="fexam-empty">This exam could not load. <button type="button" onClick={() => setRetry((n) => n + 1)}>Try again</button></p>
        </div>
      </div>
    )
  }

  if (!c) {
    return (
      <div className="fexam" aria-busy="true">
        <div className="fexam-head"><div className="fexam-wrap"><div className="fexam-skel" style={{ height: 120 }} /></div></div>
        <div className="fexam-wrap"><div className="fexam-skel" style={{ height: 240, marginTop: 28 }} /></div>
      </div>
    )
  }

  const activeC = scopedCollection || c
  const card = examCard(activeC)
  const cfg = examConfig(activeC, {
    cadre: examCadre(activeC.id, activeC.title),
    technical: isTechnicalExam(activeC.id, activeC.title),
  })
  const family = examFamily(activeC.id)
  const isSaved = saved.includes(id)
  const isMain = primary === id
  const writingKinds = writingCatalog?.kinds || null
  const writingTotal = writingKinds
    ? writingKinds.essay + writingKinds.letter + writingKinds.precis + writingKinds.comprehension
    : 0
  const showWritingTab = writingTotal > 0 || tab === 'writing'
  const visibleTabs = showWritingTab
    ? [...EXAM_TABS.slice(0, 4), WRITING_TAB, ...EXAM_TABS.slice(4)]
    : EXAM_TABS
  const sameSibling = rel.siblings.find((s) => s.rel === 'same')
  const showSuggest = !!sameSibling && signedIn && isSaved && !saved.includes(sameSibling.id) && !dismissed.includes(id + '>' + sameSibling.id)
  const dismissSuggest = () => {
    if (!sameSibling) return
    const next = [...dismissed, id + '>' + sameSibling.id]
    setDismissed(next)
    try {
      localStorage.setItem(DISMISS_KEY, JSON.stringify(next))
    } catch {
      /* session-only */
    }
  }
  const leadTitle = rel.lead ? siblingTitles[rel.lead[1]] : undefined
  const activeBranchOpt =
    activeBranchKey && activeBranchKey !== 'common'
      ? branchMeta.branchOptions.find((b) => b.key === activeBranchKey) || null
      : null
  const activeBranchLabel = activeBranchOpt?.label || activeBranchOpt?.shortLabel
  const isGroupBTechBranch = isGroupBTechnicalBranchActive(activeC.id, activeBranchKey)
  const dynamicTechSections = isGroupBTechBranch
    ? buildDynamicTechnicalSections(
        topics,
        cfg,
        activeBranchKey,
        includeCommon,
        activeBranchLabel,
        sectionTopics,
      )
    : null
  const practiceDynamicSections =
    dynamicTechSections && dynamicTechSections.some((s) => s.group === 'technical')
      ? dynamicTechSections.filter(
          (s) => s.questions > 0 && Boolean(s.subjectId || s.subjectIds?.length || s.practiceParams),
        )
      : undefined
  const handleSelectMesBranch = (trackBranchKey: string) => {
    const exactMatch = branchMeta.branchOptions.find((b) => b.key === trackBranchKey)
    if (exactMatch) {
      selectBranch(exactMatch.key)
      return
    }
    if (trackBranchKey === 'agricultural') {
      const agriMatch = branchMeta.branchOptions.find((b) => b.key === 'agriculture-allied')
      if (agriMatch) {
        selectBranch(agriMatch.key)
        return
      }
    }
    if (isTechnicalBranchId(trackBranchKey)) {
      writeTrackPref({ track: 'technical', branch: trackBranchKey })
    }
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.set('branch', trackBranchKey)
        for (const stale of ['section', 'secs', 'subject_id', 'topics', 'topic_id', 'subtopic_id', 'offset']) {
          next.delete(stale)
        }
        return next
      },
      { replace: true },
    )
  }
  const commonQuestionsCount = c.section_list
    .filter((s) => s.path.startsWith('general/'))
    .reduce((acc, s) => acc + s.questions, 0)

  return (
    <div className="fexam">
      <div className="fexam-head">
        <div className="fexam-wrap fexam-head-in">
          <Link to={activeC.id.startsWith('ssc-') ? '/exams/ssc' : '/exams'} className="fexam-back">
            {activeC.id.startsWith('ssc-') ? '← SSC Guide & Tracks' : '← All exams'}
          </Link>
          <div className="fexam-id">
            <span className="fexam-stamp" style={{ background: `var(--subj-${card.slot}-bg)`, color: `var(--subj-${card.slot}-ink)` }}>{card.short}</span>
            <div className="fexam-titles">
              <span className="fexam-eyebrow">
                {activeC.id.startsWith('ssc-')
                  ? 'SSC · CENTRAL STAFF SELECTION COMMISSION · GENERAL AWARENESS PYQ BANK'
                  : (
                    <>
                      MPSC · {categoryLabel(card.category)} · {cadreLabel(examCadre(activeC.id, activeC.title))}
                      {activeBranchKey === 'common'
                        ? ' · Non-Technical & Common'
                        : activeBranchOpt
                          ? ` · ${activeBranchOpt.shortLabel}`
                          : ''}
                    </>
                  )}
              </span>
              <h1>{activeC.title}</h1>
              {rel.lead && leadTitle && (
                <span className="fexam-lead">
                  {rel.lead[0]}{' '}
                  <Link to={'/exams/' + rel.lead[1]}>{leadTitle}</Link>
                </span>
              )}
              {family && (
                <span className="fexam-muted" style={{ fontSize: 13 }}>
                  {family.note}
                </span>
              )}
            </div>
            <div className="fexam-actions">
              {isMain && <span className="fexam-main" title="Your main exam sets the defaults for Home, search and practice.">● Main exam</span>}
              {isSaved && !isMain && (
                <button type="button" className="fexam-make-main" onClick={() => void makeMain()} disabled={busy}>Make it my main exam</button>
              )}
              <button type="button" className={'fexam-save' + (isSaved ? ' is-on' : '')} aria-pressed={isSaved} onClick={() => void toggleSave(id)} disabled={busy}>
                {isSaved ? '★ Saved' : 'Save exam'}
              </button>
            </div>
          </div>
          <ExamCountdownBanner
            variant="exam"
            examId={c.id}
            examTitle={c.title}
            signedIn={Boolean(signedIn)}
          />
          {actionError && <p role="alert" className="fexam-alert">{actionError}</p>}
          {showSuggest && sameSibling && (
            <div className="fexam-suggest">
              <span>
                {siblingTitles[sameSibling.id] || sameSibling.id} has the same syllabus. Save it too and your practice counts for both.
              </span>
              <button type="button" className="fexam-btn" onClick={() => void toggleSave(sameSibling.id)} disabled={busy}>Save {siblingTitles[sameSibling.id] ? examCard({ ...activeC, id: sameSibling.id, title: siblingTitles[sameSibling.id] }).short : 'it'}</button>
              <button type="button" className="fexam-link-btn" onClick={dismissSuggest}>Not now</button>
            </div>
          )}
          {hasBranchPicker && (
            <div
              className="fexam-chips"
              role="group"
              aria-label={
                activeC.id === 'mcs-main'
                  ? 'Filter exam by optional subject'
                  : activeC.id === 'mizoram-health-service'
                    ? 'Filter exam by medical sub-cadre'
                    : 'Filter exam by technical branch'
              }
              style={{ paddingTop: 4, paddingBottom: 4 }}
            >
              <span className="fexam-code" style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                {isCommonFirstModule
                  ? 'Papers:'
                  : activeC.id === 'mcs-main' || activeC.id === 'acf' || activeC.id === 'inspector-of-statistics-under-pl'
                    ? 'Optional:'
                    : activeC.id === 'mizoram-health-service'
                      ? 'Sub-cadre:'
                      : activeC.id === 'cdpo-under-social-welfare-deptt'
                        ? 'Subject:'
                        : activeC.id === 'cdpo-seo-lde'
                          ? 'Post:'
                          : activeC.id === 'assistant-leso-april-2026'
                            ? 'Stream:'
                            : 'Branch:'}
              </span>
              {branchMeta.branchOptions.length > 8 ? (
                <select
                  aria-label={
                    activeC.id === 'mcs-main' || activeC.id === 'acf'
                      ? 'Choose optional subject'
                      : 'Choose branch'
                  }
                  value={activeBranchKey || ''}
                  onChange={(e) => selectBranch(e.target.value || null)}
                  className="fexam-chip"
                  style={{ height: 34, fontSize: 13.5, padding: '0 12px', maxWidth: '100%' }}
                >
                  <option value="">
                    {activeC.id === 'mcs-main' || activeC.id === 'acf'
                      ? 'All subjects (Compulsory + all optionals)'
                      : 'All branches'}
                  </option>
                  {branchMeta.branchOptions.map((b) => (
                    <option key={b.key} value={b.key}>
                      {b.label} ({b.questions.toLocaleString('en-IN')} Qs)
                    </option>
                  ))}
                </select>
              ) : (
                <>
                  {isCommonFirstModule && branchMeta.commonPaths.length > 0 && (
                    <button
                      type="button"
                      aria-pressed={activeBranchKey === 'common'}
                      className={'fexam-chip' + (activeBranchKey === 'common' ? ' is-on' : '')}
                      style={{ height: 32, fontSize: 13, padding: '0 12px' }}
                      onClick={() => selectBranch('common')}
                    >
                      <span>Non-Technical &amp; Common</span>
                      {commonQuestionsCount > 0 && (
                        <span className="fexam-code" style={{ fontSize: 11.5, opacity: 0.8 }}>
                          {commonQuestionsCount.toLocaleString('en-IN')}
                        </span>
                      )}
                    </button>
                  )}
                  {!isCommonFirstModule && (
                    <button
                      type="button"
                      aria-pressed={!activeBranchKey}
                      className={'fexam-chip' + (!activeBranchKey ? ' is-on' : '')}
                      style={{ height: 32, fontSize: 13, padding: '0 12px' }}
                      onClick={() => selectBranch(null)}
                    >
                      {activeC.id === 'mizoram-health-service' ? 'All sub-cadres' : 'All branches'}
                    </button>
                  )}
                  {branchMeta.branchOptions.map((b) => {
                    const on = activeBranchKey === b.key
                    return (
                      <button
                        key={b.key}
                        type="button"
                        aria-pressed={on}
                        className={'fexam-chip' + (on ? ' is-on' : '')}
                        style={{ height: 32, fontSize: 13, padding: '0 12px' }}
                        onClick={() => selectBranch(b.key)}
                      >
                        <span>{isCommonFirstModule ? `+ ${b.shortLabel}` : b.shortLabel}</span>
                        {b.questions > 0 && (
                          <span className="fexam-code" style={{ fontSize: 11.5, opacity: 0.8 }}>
                            {b.questions.toLocaleString('en-IN')}
                          </span>
                        )}
                      </button>
                    )
                  })}
                  {isCommonFirstModule && (
                    <button
                      type="button"
                      aria-pressed={!activeBranchKey}
                      className={'fexam-chip' + (!activeBranchKey ? ' is-on' : '')}
                      style={{ height: 32, fontSize: 13, padding: '0 12px' }}
                      onClick={() => selectBranch(null)}
                    >
                      All papers
                    </button>
                  )}
                </>
              )}
              {activeBranchKey && activeBranchKey !== 'common' && branchMeta.commonPaths.length > 0 && (
                <>
                  <span className="fexam-divider" aria-hidden="true" />
                  <button
                    type="button"
                    aria-pressed={includeCommon}
                    className={'fexam-chip is-check' + (includeCommon ? ' is-on' : '')}
                    style={{ height: 32, fontSize: 13, padding: '0 12px' }}
                    onClick={toggleIncludeCommon}
                  >
                    <span className="fexam-box">{includeCommon ? '✓' : ''}</span>
                    Include {isCommonFirstModule ? 'Common papers' : branchMeta.commonLabel}
                  </button>
                </>
              )}
            </div>
          )}
          <nav role="tablist" aria-label="Exam sections" className="fexam-tabs">
            {visibleTabs.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'is-on' : ''} onClick={() => setTab(t.id)}>
                <span>{t.label}</span>
                {t.id === 'writing' && writingTotal > 0 && (
                  <span className="fexam-tab-count">{writingTotal}</span>
                )}
              </button>
            ))}
          </nav>
        </div>
      </div>

      <div className={'fexam-wrap fexam-body' + (tab === 'practice' ? ' is-wide' : '')}>
        <div className="fexam-main-col">
          {tab === 'overview' && (
            <Overview
              c={activeC}
              cfg={cfg}
              topics={topics}
              sectionTopics={sectionTopics}
              dynamicSections={dynamicTechSections}
              activeBranchKey={activeBranchKey}
              urlBranchRaw={urlBranchRaw}
              activeBranchLabel={activeBranchLabel}
              includeCommon={includeCommon}
              onSelectMesBranch={handleSelectMesBranch}
              progress={progress}
              mocks={mocks}
              signedIn={!!signedIn}
              saved={saved}
              busy={busy}
              siblingTitles={siblingTitles}
              writingKinds={writingKinds}
              onSave={(sid) => void toggleSave(sid)}
              setTab={setTab}
            />
          )}
          {tab === 'syllabus' &&
            (activeC.id === 'mes' ? (
              <Suspense fallback={<div className="fexam-skel" style={{ height: 340 }} />}>
                <MesSyllabusPanel
                  activeBranchKey={activeBranchKey}
                  urlBranchRaw={urlBranchRaw}
                  availableBranchKeys={branchMeta.branchOptions.map((b) => b.key)}
                  officialPdfUrl={cfg.officialSyllabus?.pdfUrl}
                  onSelectBranch={handleSelectMesBranch}
                  onOpenPractice={(extra) => setTab('practice', extra)}
                  onOpenMocks={() => setTab('mocks')}
                  onOpenPapers={() => setTab('papers')}
                />
              </Suspense>
            ) : (
              <Syllabus
                c={activeC}
                cfg={cfg}
                topics={topics}
                sectionTopics={sectionTopics}
                dynamicSections={dynamicTechSections}
                activeBranchLabel={activeBranchLabel}
                includeCommon={includeCommon}
                onToggleIncludeCommon={branchMeta.commonPaths.length > 0 ? toggleIncludeCommon : undefined}
                initialPaper={params.get('paper')}
                setTab={setTab}
              />
            ))}
          {tab === 'papers' && (
            <Papers
              c={activeC}
              family={family}
              sameId={sameSibling?.id}
              sameTitle={sameSibling ? siblingTitles[sameSibling.id] : undefined}
              currentPatternFromYear={cfg.currentPatternFromYear}
              legacyArchive={cfg.legacyArchive}
              initialPaper={params.get('paper')}
            />
          )}
          {tab === 'practice' && (
            <Suspense fallback={<div className="fexam-skel" style={{ height: 300 }} />}>
              <ExamPractice
                key={id + ':practice:' + (activeBranchKey || 'all') + ':' + (includeCommon ? '1' : '0')}
                collectionId={activeC.id}
                sections={activeC.section_list.filter((s) => s.questions > 0)}
                title={activeBranchOpt ? `${card.short} · ${activeBranchOpt.shortLabel}` : card.short}
                hasWritten={activeC.paper_list.some((p) => p.descriptive > 0)}
                writingTotal={writingTotal}
                onOpenWritingTab={() => setTab('writing')}
                syllabusSections={
                  activeC.id === 'combined-prelims'
                    ? resolveSections(cfg, topics, sectionTopics)
                    : practiceDynamicSections
                }
                forcedSectionPaths={activeSectionPaths}
              />
            </Suspense>
          )}
          {tab === 'writing' && (
            <ModuleEssayTrends collectionId={activeC.id} examTitle={activeC.title} standalone />
          )}
          {tab === 'mocks' && (
            <Mocks
              c={activeC}
              intro={cfg.mockIntro}
              mocks={mocks}
              signedIn={!!signedIn}
              activeSectionPaths={activeSectionPaths}
            />
          )}
        </div>
        {tab !== 'practice' && (
          <aside className="fexam-rail">
            <Carousel />
            <section className="fexam-card fexam-prog">
              <span className="fexam-kicker">Your {card.short} progress</span>
              {signedIn ? (
                <>
                  <Row l="Practice answered" v={progress ? progress.answered.toLocaleString('en-IN') + ' · ' + progress.correct.toLocaleString('en-IN') + ' right' : '0'} />
                  <RevisedRow c={activeC} topics={topics} sectionTopics={sectionTopics} sectionsOverride={dynamicTechSections} />
                  <Row l="Last mock" v={mocks[0] ? mockScore(mocks[0]) : '—'} />
                </>
              ) : (
                <p className="fexam-muted">
                  <Link to={'/login?next=' + encodeURIComponent(pathname + search)}>Sign in</Link> to keep your practice, revision and mock scores.
                </p>
              )}
            </section>
          </aside>
        )}
      </div>
    </div>
  )
}

function Row({ l, v }: { l: string; v: string }) {
  return (
    <div className="fexam-row"><span>{l}</span><strong>{v}</strong></div>
  )
}

function mockScore(m: MockSummary) {
  if (m.n_correct == null) return 'Submitted'
  return m.n_correct + ' / ' + m.total + ' right'
}

function useRevised() {
  const [revised, setRevised] = useState(readRevised)
  useEffect(() => {
    const on = (e: StorageEvent) => {
      if (e.key === null || e.key.startsWith('finna_revised')) setRevised(readRevised())
    }
    window.addEventListener('storage', on)
    return () => window.removeEventListener('storage', on)
  }, [])
  const toggle = (key: string) => {
    const next = { ...revised }
    if (next[key]) delete next[key]
    else next[key] = true
    writeRevised(next)
    setRevised(next)
  }
  return [revised, toggle] as const
}

const revisedKey = (examId: string, s: ResolvedSection, topicId: string) => examId + '|' + s.code + '|' + topicId

function visibleResolvedSections(
  cfg: ReturnType<typeof examConfig>,
  topics: ExamStudyTopics | null,
  sectionTopics: Record<string, ExamStudyTopics | null>,
): ResolvedSection[] {
  const resolved = resolveSections(cfg, topics, sectionTopics)
  if (!topics) return resolved
  return resolved.filter((s) => s.questions > 0 || (s.staticTopics && s.staticTopics.length > 0))
}

function RevisedRow({
  c,
  topics,
  sectionTopics,
  sectionsOverride,
}: {
  c: CollectionDetail
  topics: ExamStudyTopics | null
  sectionTopics: Record<string, ExamStudyTopics | null>
  sectionsOverride?: ResolvedSection[] | null
}) {
  const [revised] = useRevised()
  const sections =
    sectionsOverride ??
    visibleResolvedSections(
      examConfig(c, { cadre: examCadre(c.id, c.title), technical: isTechnicalExam(c.id, c.title) }),
      topics,
      sectionTopics,
    )
  const all = sections.flatMap((s) => s.topics.map((t) => revisedKey(c.id, s, t.id)))
  return <Row l="Topics revised" v={all.filter((k) => revised[k]).length + ' / ' + all.length} />
}

function LegacySchemeNotice({ info }: { info?: LegacyArchiveInfo }) {
  if (!info) return null
  return (
    <div
      className="fexam-card"
      role="note"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
        padding: '13px 16px',
        background: 'rgba(180, 120, 24, 0.06)',
        borderColor: 'rgba(180, 120, 24, 0.25)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span className="fexam-rel" style={{ margin: 0 }}>Earlier scheme · {info.yearsSpan}</span>
        <strong style={{ fontSize: 13.5 }}>All past questions &amp; answers preserved for practice</strong>
      </div>
      <p className="fexam-muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>
        {info.note}
      </p>
    </div>
  )
}

/* ---------------- Overview ---------------- */

function Overview({
  c,
  cfg,
  topics,
  sectionTopics,
  dynamicSections,
  activeBranchKey,
  urlBranchRaw,
  activeBranchLabel,
  includeCommon,
  onSelectMesBranch,
  progress,
  mocks,
  signedIn,
  saved,
  busy,
  siblingTitles,
  writingKinds,
  onSave,
  setTab,
}: {
  c: CollectionDetail
  cfg: ReturnType<typeof examConfig>
  topics: ExamStudyTopics | null
  sectionTopics: Record<string, ExamStudyTopics | null>
  dynamicSections?: ResolvedSection[] | null
  activeBranchKey?: string | null
  urlBranchRaw?: string | null
  activeBranchLabel?: string
  includeCommon?: boolean
  onSelectMesBranch?: (trackBranchKey: string) => void
  progress: ExamProgressSummary | null
  mocks: MockSummary[]
  signedIn: boolean
  saved: string[]
  busy: boolean
  siblingTitles: Record<string, string>
  writingKinds: EssayCatalog['kinds'] | null
  onSave: (id: string) => void
  setTab: (t: ExamTab, extra?: Record<string, string>) => void
}) {
  const isDynamicTech = Boolean(dynamicSections)
  const sections = dynamicSections ?? visibleResolvedSections(cfg, topics, sectionTopics)
  const rel = examRelations(c.id)
  const gateMock = cfg.gate ? mocks.find((m) => m.section_path && /aptitude|ii/i.test(m.section_path) && m.n_correct != null) : undefined
  // Paper II: 100 questions × 2 marks = 200 marks; one-third lost for a wrong answer.
  const gatePct = gateMock && gateMock.total ? Math.max(0, ((gateMock.n_correct || 0) - (gateMock.n_wrong || 0) / 3) / gateMock.total) : null
  const hasBooks = sections.some((s) => s.subjectId || s.subjectIds?.length)
  const shelfPapers = Array.from(new Set(sections.map((s) => s.paper)))
  const hasPaperShelfTabs = !isDynamicTech && sections.length > 6 && shelfPapers.length > 1
  const [shelfPaper, setShelfPaper] = useState<'I' | 'II' | 'all'>('I')
  const shelfSections = hasPaperShelfTabs && shelfPaper !== 'all' ? sections.filter((s) => s.paper === shelfPaper) : sections
  const localBookmark = useMemo(() => readLatestExamBookmark(c.id), [c.id])
  const selectedMesGuideId = trackBranchToMesBranch(activeBranchKey || urlBranchRaw)
  const selectedMesMeta =
    MES_GUIDE_BRANCHES.find((b) => b.guideId === selectedMesGuideId) || MES_GUIDE_BRANCHES[0]
  const bookHref = (s: ResolvedSection) => {
    const baseHref = sectionPracticeHref(c.id, s)
    if (!activeBranchKey || !baseHref.includes('view=practice')) return baseHref
    const [pathAndQs, hash] = baseHref.split('#')
    const [pathPart, qsPart] = pathAndQs.split('?')
    const nextQs = new URLSearchParams(qsPart || '')
    nextQs.set('branch', activeBranchKey)
    if (includeCommon === false) nextQs.set('common', '0')
    return `${pathPart}?${nextQs.toString()}${hash ? '#' + hash : ''}`
  }

  return (
    <div className="fexam-stack">
      {((signedIn && progress && progress.answered > 0) || localBookmark) && (
        <div className="fexam-card fexam-continue">
          <span className="fexam-continue-text">
            <span className="fexam-kicker is-link">Continue</span>
            <strong>
              {localBookmark
                ? `Left off at #${(localBookmark.index + 1).toLocaleString('en-IN')}` +
                  (signedIn && progress && progress.answered > 0
                    ? ` · ${progress.answered.toLocaleString('en-IN')} answered`
                    : '')
                : `${progress!.answered.toLocaleString('en-IN')} answered · ${Math.round((progress!.correct / Math.max(1, progress!.answered)) * 100)}% right`}
            </strong>
          </span>
          <button type="button" className="fexam-btn" onClick={() => setTab('practice')}>
            {localBookmark
              ? `Resume at #${(localBookmark.index + 1).toLocaleString('en-IN')} →`
              : 'Keep practising →'}
          </button>
        </div>
      )}

      <LegacySchemeNotice info={cfg.legacyArchive} />

      <div className="fexam-facts">
        {cfg.facts.map((f) => (
          <div key={f.l}>
            <strong>{f.v}</strong>
            <span>{f.l}</span>
          </div>
        ))}
      </div>

      {cfg.paperCards.length > 0 && (
        <section className="fexam-papercards">
          {cfg.paperCards.map((p) => (
            <div key={p.kicker} className="fexam-card fexam-papercard">
              <span className={'fexam-kicker' + (p.gate ? ' is-warn' : ' is-link')}>{p.kicker}</span>
              <h3>{p.h}</h3>
              <p>{p.text}</p>
              {p.gate && c.id === 'combined-prelims' && (
                <>
                  <div className="fexam-gate" role="img" aria-label={gatePct == null ? 'Pass mark at 33%' : 'Last Paper II mock ' + Math.round(gatePct * 100) + '%; pass mark 33%'}>
                    {gatePct != null && <span className={gatePct >= 0.33 ? 'is-pass' : 'is-fail'} style={{ width: Math.min(100, gatePct * 100) + '%' }} />}
                    <i style={{ left: '33%' }} />
                  </div>
                  <span className="fexam-muted">
                    {gatePct == null
                      ? 'Pass mark: 66 of 200 (33%). Take a Paper II mock to see where you stand.'
                      : 'Your last Paper II mock: about ' + Math.round(gatePct * 200) + ' of 200. ' + (gatePct >= 0.33 ? 'Above the pass mark.' : 'Below the 66 pass mark.')}
                  </span>
                </>
              )}
              {p.gate && c.id === 'ldc' && (
                <span className="fexam-muted">
                  Pass mark: 50% in Basic Computer Knowledge. Take a practice set or mock to check readiness.
                </span>
              )}
              <div className="fexam-papercard-actions">
                {p.sectionPath && (
                  <button type="button" className="fexam-link-btn is-strong" onClick={() => setTab('practice', { section: p.sectionPath! })}>
                    Practise Paper {p.paper} →
                  </button>
                )}
                <button type="button" className="fexam-link-btn" onClick={() => setTab('syllabus', { paper: p.paper })}>
                  Syllabus
                </button>
                <button type="button" className="fexam-link-btn" onClick={() => setTab('papers', { paper: p.paper })}>
                  {p.paper === 'II' ? 'Paper II papers' : 'Paper I papers'}
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {c.id === 'mes' && (
        <section className="fexam-card fmes-overview-card" aria-label="MES 7-Branch Official Guide">
          <div className="fmes-overview-head">
            <div className="fmes-overview-copy">
              <span className="fexam-kicker is-link">Official 7-Branch MES Guide · Regulations 2013</span>
              <h3>{selectedMesMeta.title} · Official Syllabus &amp; Checklist</h3>
              <p className="fexam-muted">
                Compulsory General English (100) + General Studies (100) + {selectedMesMeta.short} Technical Papers I, II &amp; III (200 each) + Personal Interview (100). Legacy January 2012 scheme also included.
              </p>
            </div>
            <div className="fmes-overview-actions">
              <button type="button" className="fexam-btn" onClick={() => setTab('syllabus')}>
                Open Official Syllabus &amp; Checklist →
              </button>
              {cfg.officialSyllabus?.pdfUrl && (
                <a
                  href={cfg.officialSyllabus.pdfUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="fexam-link-btn"
                >
                  2013 Regulations PDF ↗
                </a>
              )}
            </div>
          </div>
          {onSelectMesBranch && (
            <div className="fmes-branch-pills" role="group" aria-label="Quick switch MES branch">
              {MES_GUIDE_BRANCHES.map((b) => {
                const on = b.guideId === selectedMesMeta.guideId
                return (
                  <button
                    key={b.guideId}
                    type="button"
                    aria-pressed={on}
                    className={'fexam-chip fmes-branch-pill' + (on ? ' is-on' : '')}
                    onClick={() => onSelectMesBranch(b.trackKey)}
                  >
                    {b.short}
                  </button>
                )
              })}
            </div>
          )}
        </section>
      )}

      {rel.siblings.length > 0 && (
        <section className="fexam-section" id="shared">
          <div>
            <h2>Related exams</h2>
            <p className="fexam-muted">{RELATED_NOTE}</p>
          </div>
          <div className="fexam-card fexam-list">
            {rel.siblings.map((s) => {
              const title = siblingTitles[s.id]
              if (!title) return null
              const sc = examCard({ ...c, id: s.id, title })
              const on = saved.includes(s.id)
              return (
                <div key={s.id} className="fexam-sib">
                  <span className="fexam-stamp is-sm" style={{ background: `var(--subj-${sc.slot}-bg)`, color: `var(--subj-${sc.slot}-ink)` }}>{sc.short}</span>
                  <span className="fexam-sib-text">
                    <span>
                      <Link to={'/exams/' + s.id}>{title}</Link>
                      <span className={'fexam-rel is-' + s.rel}>{RELATION_LABEL[s.rel]}</span>
                    </span>
                    <span className="fexam-muted">{s.note}</span>
                  </span>
                  <button type="button" className={'fexam-save is-sm' + (on ? ' is-on' : '')} aria-pressed={on} disabled={busy} onClick={() => onSave(s.id)}>
                    {on ? '★ Saved' : 'Save'}
                  </button>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {hasBooks && (
        <section className="bk-shelf-wrap fexam-shelf">
          <div className="bk-shelf-head">
            <div>
              <span className="fexam-kicker">
                {isDynamicTech
                  ? `${activeBranchLabel || 'Technical'} · Technical syllabus`
                  : cfg.sections
                    ? 'Official syllabus'
                    : 'Subjects'}
              </span>
              <h2>
                {isDynamicTech
                  ? includeCommon
                    ? 'Technical & common units'
                    : 'Technical branch units & practice'
                  : cfg.sections?.some((s) => s.marks)
                    ? 'Marks by section'
                    : 'Syllabus units & practice'}
              </h2>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              {hasPaperShelfTabs && (
                <div className="fexam-seg" role="group" aria-label="Filter syllabus shelf by paper">
                  <button type="button" aria-pressed={shelfPaper === 'I'} className={shelfPaper === 'I' ? 'is-on' : ''} onClick={() => setShelfPaper('I')}>
                    Paper I ({sections.filter((s) => s.paper === 'I').length})
                  </button>
                  <button type="button" aria-pressed={shelfPaper === 'II'} className={shelfPaper === 'II' ? 'is-on' : ''} onClick={() => setShelfPaper('II')}>
                    Paper II ({sections.filter((s) => s.paper === 'II').length})
                  </button>
                  <button type="button" aria-pressed={shelfPaper === 'all'} className={shelfPaper === 'all' ? 'is-on' : ''} onClick={() => setShelfPaper('all')}>
                    All
                  </button>
                </div>
              )}
              <button type="button" className="fexam-link-btn is-strong" onClick={() => setTab('syllabus')}>Full syllabus →</button>
            </div>
          </div>
          <div className="bk-shelf-grid">
            {shelfSections.map((s) => {
              const practisable = Boolean(s.subjectId || s.subjectIds?.length || s.practiceParams)
              return (
                <ConceptBook
                  key={s.code}
                  to={bookHref(s)}
                  title={s.name}
                  eyebrow={s.code}
                  subtitle={s.detail}
                  meta={[s.marks ? s.marks + ' marks' : '', s.questions ? s.questions.toLocaleString('en-IN') + ' Qs' : practisable ? '' : 'Written'].filter(Boolean).join(' · ')}
                  peekTitle={practisable ? 'Practise' : 'Written'}
                  peekNote={s.topics.slice(0, 3).map((t) => t.title).join(' · ') || s.detail}
                />
              )
            })}
          </div>
          <div className="bk-shelf-ledge" aria-hidden="true" />
        </section>
      )}
      {writingKinds &&
        writingKinds.essay + writingKinds.letter + writingKinds.precis + writingKinds.comprehension > 0 && (
          <section className="fexam-card fexam-writing-callout" aria-label="Essays and writing papers">
            <div className="fexam-writing-callout-copy">
              <span className="fexam-kicker fexam-kicker--violet">Essays &amp; Writing</span>
              <strong>Past writing prompts &amp; recurring themes by year</strong>
              <span className="fexam-muted">
                {[
                  writingKinds.essay > 0 ? `${writingKinds.essay} ${writingKinds.essay === 1 ? 'essay' : 'essays'}` : null,
                  writingKinds.letter > 0 ? `${writingKinds.letter} ${writingKinds.letter === 1 ? 'letter' : 'letters'}` : null,
                  writingKinds.precis > 0 ? `${writingKinds.precis} précis` : null,
                  writingKinds.comprehension > 0
                    ? `${writingKinds.comprehension} ${writingKinds.comprehension === 1 ? 'passage' : 'passages'}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </div>
            <button
              type="button"
              className="fexam-btn fexam-btn--violet"
              onClick={() => setTab('writing')}
            >
              Open Essays &amp; Writing →
            </button>
          </section>
        )}
    </div>
  )
}

/* ---------------- Syllabus ---------------- */

function Syllabus({
  c,
  cfg,
  topics,
  sectionTopics,
  dynamicSections,
  activeBranchLabel,
  includeCommon,
  onToggleIncludeCommon,
  initialPaper,
  setTab,
}: {
  c: CollectionDetail
  cfg: ReturnType<typeof examConfig>
  topics: ExamStudyTopics | null
  sectionTopics: Record<string, ExamStudyTopics | null>
  dynamicSections?: ResolvedSection[] | null
  activeBranchLabel?: string
  includeCommon?: boolean
  onToggleIncludeCommon?: () => void
  initialPaper?: string | null
  setTab: (t: ExamTab, extra?: Record<string, string>) => void
}) {
  const [revised, toggle] = useRevised()
  const isDynamicTech = Boolean(dynamicSections)
  const sections = dynamicSections ?? visibleResolvedSections(cfg, topics, sectionTopics)
  const papers = Array.from(new Set(sections.map((s) => s.paper)))
  const [paper, setPaper] = useState<'all' | 'I' | 'II'>(() =>
    initialPaper === 'I' || initialPaper === 'II' ? initialPaper : 'all',
  )
  useEffect(() => {
    if (initialPaper === 'I' || initialPaper === 'II') setPaper(initialPaper)
  }, [initialPaper])
  const shown = isDynamicTech ? sections : sections.filter((s) => paper === 'all' || s.paper === paper)
  const techSections = isDynamicTech ? shown.filter((s) => s.group === 'technical') : []
  const commonSections = isDynamicTech ? shown.filter((s) => s.group === 'common') : []
  const all = sections.flatMap((s) => s.topics.map((t) => revisedKey(c.id, s, t.id)))
  const done = all.filter((k) => revised[k]).length

  if (!topics && (!cfg.sections || isDynamicTech)) return <div className="fexam-skel" style={{ height: 300 }} />

  const renderSectionCard = (s: ResolvedSection) => {
    const unitPractice = sectionPracticeParams(s)
    return (
      <section key={s.code} className="fexam-card fexam-syl">
        <div className="fexam-syl-head">
          <span className="fexam-code">{s.code}</span>
          <h3>{s.name}</h3>
          {s.questions > 0 && <span className="fexam-code">{s.questions.toLocaleString('en-IN')} Qs</span>}
          {unitPractice && s.questions > 0 && (
            <button type="button" className="fexam-link-btn is-strong" onClick={() => setTab('practice', unitPractice)}>
              Practise unit →
            </button>
          )}
        </div>
        {s.syllabusSummary ? (
          <p className="fexam-syl-summary">{s.syllabusSummary}</p>
        ) : (
          <span className="fexam-muted">{s.detail}</span>
        )}
        {s.topics.length === 0 && <p className="fexam-muted">No topics are mapped for this section yet.</p>}
        {s.topics.map((t) => {
          const key = revisedKey(c.id, s, t.id)
          const on = !!revised[key]
          const topicPractice = (() => {
            if (t.questions <= 0) return null
            const targetSubject = t.subjectId || s.subjectId
            if (!targetSubject) return unitPractice
            const out: Record<string, string> = {}
            if (t.sectionPath || s.sectionPath) out.section = (t.sectionPath || s.sectionPath)!
            out.subject_id = targetSubject
            if (!t.wholeSubject && !t.id.startsWith('unit:') && !t.id.startsWith('static:')) out.topic_id = t.id
            return out
          })()
          return (
            <div key={t.id} className={'fexam-topic' + (on ? ' is-done' : '')}>
              <button type="button" className="fexam-check" aria-pressed={on} aria-label={(on ? 'Unmark ' : 'Mark ') + t.title + ' revised'} onClick={() => toggle(key)}>
                {on ? '✓' : ''}
              </button>
              <span className="fexam-topic-name">{t.title}</span>
              {t.questions > 0 && <span className="fexam-code">{t.questions.toLocaleString('en-IN')}</span>}
              {topicPractice && (
                <button type="button" className="fexam-link-btn is-strong" onClick={() => setTab('practice', topicPractice)}>
                  Practise →
                </button>
              )}
            </div>
          )
        })}
      </section>
    )
  }

  return (
    <div className="fexam-stack is-tight">
      <LegacySchemeNotice info={cfg.legacyArchive} />
      {isDynamicTech && (
        <div className="fexam-card fexam-tech-syllabus-banner" role="region" aria-label="Technical branch syllabus summary">
          <div className="fexam-tech-syllabus-banner-copy">
            <span className="fexam-kicker is-link">Technical branch syllabus</span>
            <strong>{activeBranchLabel || 'Technical Branch'} syllabus units</strong>
            <p className="fexam-muted">
              Derived from MPSC {c.id === 'group-b-gazetted' ? 'Group B Gazetted' : 'Group B Non-Gazetted'} technical papers. Select any unit to practise questions for that discipline.
            </p>
          </div>
          {onToggleIncludeCommon && (
            <button
              type="button"
              className={'fexam-chip is-check' + (includeCommon ? ' is-on' : '')}
              aria-pressed={Boolean(includeCommon)}
              onClick={onToggleIncludeCommon}
            >
              <span className="fexam-box">{includeCommon ? '✓' : ''}</span>
              Include Common Papers
            </button>
          )}
        </div>
      )}
      {cfg.officialSyllabus && (
        <div className="fexam-card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', padding: '14px 18px' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <strong style={{ fontSize: 14.5 }}>{cfg.officialSyllabus.label}</strong>
            <span className="fexam-muted" style={{ fontSize: 12.5 }}>
              Published by MPSC Mizoram{cfg.officialSyllabus.checkedOn ? ` · Checked ${cfg.officialSyllabus.checkedOn}` : ''}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <a href={cfg.officialSyllabus.pdfUrl} target="_blank" rel="noreferrer" className="fexam-btn is-primary" style={{ textDecoration: 'none' }}>
              Open Syllabus PDF ↗
            </a>
            {cfg.officialSyllabus.noticeUrl && (
              <a href={cfg.officialSyllabus.noticeUrl} target="_blank" rel="noreferrer" className="fexam-link-btn">
                MPSC Notice ↗
              </a>
            )}
          </div>
        </div>
      )}
      {cfg.syllabusNote && <p className="fexam-muted" style={{ margin: 0 }}>{cfg.syllabusNote}</p>}
      <div className="fexam-toolbar">
        {!isDynamicTech && papers.length > 1 && cfg.sections ? (
          <div className="fexam-seg" role="group" aria-label="Paper">
            {(['all', ...papers] as const).map((p) => {
              const count = p === 'all' ? sections.length : sections.filter((s) => s.paper === p).length
              return (
                <button key={p} type="button" aria-pressed={paper === p} className={paper === p ? 'is-on' : ''} onClick={() => setPaper(p as 'all' | 'I' | 'II')}>
                  {p === 'all' ? `Both papers (${count})` : `Paper ${p} (${count})`}
                </button>
              )
            })}
          </div>
        ) : (
          <span />
        )}
        <span className="fexam-muted">{done} of {all.length} topics revised</span>
      </div>
      {isDynamicTech ? (
        <>
          <div className="fexam-syllabus-group-head">
            <span className="fexam-kicker is-link">
              {activeBranchLabel || 'Technical Branch'} · Technical Branch Units
            </span>
            <span className="fexam-muted">
              {techSections.length} {techSections.length === 1 ? 'unit' : 'units'}
            </span>
          </div>
          {techSections.length > 0 ? (
            techSections.map(renderSectionCard)
          ) : (
            <div className="fexam-card fexam-empty">
              No branch-specific technical units are tagged for this filter yet.
            </div>
          )}
          {includeCommon && commonSections.length > 0 && (
            <>
              <div className="fexam-syllabus-group-head is-spaced">
                <span className="fexam-kicker">
                  Common Papers (English, GK, Aptitude, Mizo)
                </span>
                <span className="fexam-muted">
                  Included · {commonSections.length} {commonSections.length === 1 ? 'unit' : 'units'}
                </span>
              </div>
              {commonSections.map(renderSectionCard)}
            </>
          )}
        </>
      ) : (
        shown.map(renderSectionCard)
      )}
      {c.id === 'combined-prelims' && (
        <div className="fexam-card" style={{ padding: '14px 18px', fontSize: 13.5, lineHeight: 1.55, color: 'var(--text-secondary)' }}>
          <strong style={{ color: 'var(--text-primary)' }}>Official Evaluation Rules (MCS CCE 2025):</strong>{' '}
          <strong>Note 1:</strong> MPSC fixes the Paper I qualifying cutoff at its discretion.{' '}
          <strong>Note 2:</strong> Paper II is qualifying with a minimum of 33% (66 / 200 marks).{' '}
          <strong>Note 3:</strong> Appearing in both Paper I and Paper II is mandatory for evaluation.
        </div>
      )}
      <p className="fexam-muted fexam-note">
        Ticks are your own revision checklist and stay on this device. Question counts are past-paper questions in the bank, including booklet copies; they do not
        confirm full syllabus coverage.
      </p>
    </div>
  )
}

/* ---------------- Past papers ---------------- */

interface PaperRow {
  key: string
  paper: CollectionPaper
  examId: string
  year: number | null
  paperNum: 'I' | 'II' | null
  series: number
  from?: string
}

function paperRows(c: CollectionDetail, from?: string): PaperRow[] {
  const usable = c.paper_list.filter((p) => p.questions > 0 || p.descriptive > 0)
  const groups = c.id === 'combined-prelims' ? groupMcsBooklets(usable) : groupSourceBooklets(usable)
  return groups.map((g) => {
    const p = representativeBooklet(g)
    const normNum = normalizePaperNumber(p.paper_number)
    const paperNum: 'I' | 'II' | null =
      normNum === 'II' || p.section_path === 'aptitude'
        ? 'II'
        : normNum === 'I' || p.section_path === 'gs'
          ? 'I'
          : null
    const seriesCount = c.id === 'combined-prelims' ? g.papers.length : g.papers.filter((x) => sourceBookletIdentity(x)).length
    return { key: c.id + ':' + g.id, paper: p, examId: c.id, year: p.year, paperNum, series: seriesCount, from }
  })
}

function disambiguatePaperTitles(rows: PaperRow[]): Map<string, { title: string; detail: string }> {
  const base = new Map<string, { title: string; detail: string }>()
  const counts = new Map<string, PaperRow[]>()
  for (const r of rows) {
    const t = paperTitle(r.paper, r.examId)
    base.set(r.key, t)
    const sig = `${r.examId}|${r.year ?? ''}|${t.title.toLowerCase()}`
    const bucket = counts.get(sig)
    if (bucket) bucket.push(r)
    else counts.set(sig, [r])
  }
  for (const bucket of counts.values()) {
    if (bucket.length <= 1) continue
    const qSet = new Set(bucket.map((r) => r.paper.questions))
    const labelSet = new Set(bucket.map((r) => (r.paper.paper_label || r.paper.paper_number || '').trim()).filter(Boolean))
    bucket.forEach((r, idx) => {
      const cur = base.get(r.key)!
      const paperTag = normalizePaperNumber(r.paper.paper_number)
      let suffix = ''
      if (qSet.size > 1 && r.paper.questions > 0) {
        suffix = `${r.paper.questions} Qs`
      } else if (labelSet.size > 1 && r.paper.paper_label) {
        suffix = r.paper.paper_label.trim()
      } else if (paperTag) {
        suffix = `Paper ${paperTag}`
      } else {
        suffix = `Set ${idx + 1}`
      }
      base.set(r.key, { ...cur, title: `${cur.title} (${suffix})` })
    })
  }
  return base
}

function Papers({
  c,
  family,
  sameId,
  sameTitle,
  currentPatternFromYear,
  legacyArchive,
  initialPaper,
}: {
  c: CollectionDetail
  family?: ExamFamily | null
  sameId?: string
  sameTitle?: string
  currentPatternFromYear?: number
  legacyArchive?: LegacyArchiveInfo
  initialPaper?: string | null
}) {
  const [year, setYear] = useState<number | 'all'>('all')
  const [schemeFilter, setSchemeFilter] = useState<'all' | 'current' | 'earlier'>('all')
  const [paperFilter, setPaperFilter] = useState<'all' | 'I' | 'II'>(() =>
    initialPaper === 'I' || initialPaper === 'II' ? initialPaper : 'all',
  )
  const [includeShared, setIncludeShared] = useState(Boolean(family))
  const [sharedCols, setSharedCols] = useState<CollectionDetail[]>([])
  const [loadingShared, setLoadingShared] = useState(false)

  useEffect(() => {
    if (initialPaper === 'I' || initialPaper === 'II') setPaperFilter(initialPaper)
  }, [initialPaper])

  const companionIds = useMemo(
    () => (family ? family.companionPaperIds : sameId ? [sameId] : []),
    [family, sameId],
  )

  useEffect(() => {
    setIncludeShared(Boolean(family))
    setSharedCols([])
    setSchemeFilter('all')
    setYear('all')
  }, [c.id, family])

  useEffect(() => {
    if (!includeShared || companionIds.length === 0 || sharedCols.length > 0) return
    let live = true
    setLoadingShared(true)
    Promise.all(companionIds.map((cid) => getCollection(cid).catch(() => null)))
      .then((res) => {
        if (live) setSharedCols(res.filter((x): x is CollectionDetail => x != null))
      })
      .finally(() => {
        if (live) setLoadingShared(false)
      })
    return () => {
      live = false
    }
  }, [includeShared, companionIds, sharedCols.length])

  const own = useMemo(() => paperRows(c), [c])
  const extra = useMemo(() => {
    if (!includeShared || sharedCols.length === 0) return []
    const seenIds = new Set(c.paper_list.map((p) => p.id))
    const out: PaperRow[] = []
    for (const sc of sharedCols) {
      const unique = sc.paper_list.filter((p) => {
        if (seenIds.has(p.id)) return false
        seenIds.add(p.id)
        return true
      })
      if (!unique.length) continue
      const label =
        family?.sourceLabels[sc.id] ||
        (sameTitle && sc.id === sameId ? examCard(sc).short : examCard(sc).short)
      out.push(...paperRows({ ...sc, paper_list: unique }, label))
    }
    return out
  }, [includeShared, sharedCols, c, family, sameId, sameTitle])

  const rows = [...own, ...extra].sort(
    (a, b) => (b.year || 0) - (a.year || 0) || (a.paper.paper_number || '').localeCompare(b.paper.paper_number || '') || a.key.localeCompare(b.key),
  )
  const years = Array.from(new Set(rows.map((r) => r.year).filter((y): y is number => y != null))).sort((a, b) => b - a)
  const hasPaperI = rows.some((r) => r.paperNum === 'I')
  const hasPaperII = rows.some((r) => r.paperNum === 'II')
  const showPaperFilter = hasPaperI && hasPaperII
  const isEarlierRow = (r: PaperRow) => Boolean(currentPatternFromYear && (r.year == null || r.year < currentPatternFromYear))
  const currentSchemeCount = currentPatternFromYear ? rows.filter((r) => !isEarlierRow(r)).length : 0
  const earlierSchemeCount = currentPatternFromYear ? rows.filter((r) => isEarlierRow(r)).length : 0
  const showSchemeFilter = Boolean(currentPatternFromYear && currentSchemeCount > 0 && earlierSchemeCount > 0)
  const shown = rows.filter(
    (r) =>
      (year === 'all' || r.year === year) &&
      (paperFilter === 'all' || r.paperNum === paperFilter) &&
      (!showSchemeFilter ||
        schemeFilter === 'all' ||
        (schemeFilter === 'current' ? !isEarlierRow(r) : isEarlierRow(r))),
  )
  const shownTitles = useMemo(() => disambiguatePaperTitles(shown), [shown])
  const paperMockExtra = c.id === 'combined-prelims' ? '&minutes=120' : ''

  return (
    <div className="fexam-stack is-tight">
      <LegacySchemeNotice info={legacyArchive} />
      {(showPaperFilter || showSchemeFilter) && (
        <div className="fexam-toolbar" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            {showPaperFilter && (
              <div className="fexam-seg" role="group" aria-label="Filter past papers by paper">
                <button type="button" aria-pressed={paperFilter === 'all'} className={paperFilter === 'all' ? 'is-on' : ''} onClick={() => setPaperFilter('all')}>
                  Both papers
                </button>
                <button type="button" aria-pressed={paperFilter === 'I'} className={paperFilter === 'I' ? 'is-on' : ''} onClick={() => setPaperFilter('I')}>
                  {c.id === 'combined-prelims' ? 'Paper I · GS' : 'Paper I'}
                </button>
                <button type="button" aria-pressed={paperFilter === 'II'} className={paperFilter === 'II' ? 'is-on' : ''} onClick={() => setPaperFilter('II')}>
                  {c.id === 'combined-prelims' ? 'Paper II · Aptitude' : 'Paper II'}
                </button>
              </div>
            )}
            {showSchemeFilter && currentPatternFromYear && (
              <div className="fexam-seg" role="group" aria-label="Filter past papers by syllabus scheme">
                <button
                  type="button"
                  aria-pressed={schemeFilter === 'all'}
                  className={schemeFilter === 'all' ? 'is-on' : ''}
                  onClick={() => {
                    setSchemeFilter('all')
                    setYear('all')
                  }}
                >
                  All schemes ({rows.length})
                </button>
                <button
                  type="button"
                  aria-pressed={schemeFilter === 'current'}
                  className={schemeFilter === 'current' ? 'is-on' : ''}
                  onClick={() => {
                    setSchemeFilter('current')
                    setYear('all')
                  }}
                >
                  Current ({currentPatternFromYear}+ · {currentSchemeCount})
                </button>
                <button
                  type="button"
                  aria-pressed={schemeFilter === 'earlier'}
                  className={schemeFilter === 'earlier' ? 'is-on' : ''}
                  onClick={() => {
                    setSchemeFilter('earlier')
                    setYear('all')
                  }}
                >
                  Earlier scheme ({earlierSchemeCount})
                </button>
              </div>
            )}
          </div>
          <span className="fexam-muted">{shown.length} {shown.length === 1 ? 'paper' : 'papers'}</span>
        </div>
      )}
      {showSchemeFilter && schemeFilter === 'earlier' && currentPatternFromYear && (
        <p className="fexam-muted" style={{ margin: 0, fontSize: 13 }}>
          Earlier-scheme past papers (before {currentPatternFromYear}). All questions and checked answers are kept here for shared-topic practice.
        </p>
      )}
      <div className="fexam-chips">
        {(['all', ...years.slice(0, 8)] as const).map((y) => (
          <button key={y} type="button" aria-pressed={year === y} className={'fexam-chip' + (year === y ? ' is-on' : '')} onClick={() => setYear(y)}>
            {y === 'all' ? 'All years' : y}
          </button>
        ))}
        {companionIds.length > 0 && (
          <>
            <span className="fexam-divider" aria-hidden="true" />
            <button type="button" aria-pressed={includeShared} className={'fexam-chip is-check' + (includeShared ? ' is-on' : '')} onClick={() => setIncludeShared((v) => !v)}>
              <span className="fexam-box">{includeShared ? '✓' : ''}</span>
              {family ? family.toggleLabel : `Include ${sameTitle ? examCard({ ...c, id: sameId || '', title: sameTitle }).short : 'shared'} papers`}
            </button>
          </>
        )}
      </div>
      {includeShared && loadingShared && <p className="fexam-muted" role="status">Loading shared papers…</p>}
      <div className="fexam-card fexam-list">
        {shown.length === 0 && <p className="fexam-empty">No papers match those filters.</p>}
        {shown.map((r) => {
          const t = shownTitles.get(r.key) || paperTitle(r.paper, r.examId)
          const base = '/exams/' + encodeURIComponent(r.examId)
          const pid = encodeURIComponent(r.paper.id)
          const canMock = r.paper.questions > 0 && (r.paper.scorable > 0 || r.paper.practice_count > 0)
          return (
            <div key={r.key} className="fexam-paper">
              <span className="fexam-year">{r.year ?? '—'}</span>
              <span className="fexam-paper-text">
                <span>
                  <strong>{t.title}</strong>
                  {r.from && <span className="fexam-rel is-overlap">From {r.from}</span>}
                  {currentPatternFromYear && isEarlierRow(r) && (
                    <span className="fexam-rel">Earlier scheme</span>
                  )}
                </span>
                <span className="fexam-muted">
                  {t.detail}
                  {r.series > 1 ? ' · ' + r.series + ' booklet series' : ''}
                </span>
              </span>
              <Link
                to={`${base}/paper?paper=${pid}${r.paper.questions === 0 && r.paper.source_pdf_url ? '&view=source' : ''}`}
                className="fexam-btn is-ghost"
              >
                {r.paper.questions === 0 && r.paper.source_pdf_url ? 'Open paper PDF' : 'Read & answer'}
              </Link>
              {canMock && (
                <Link to={`${base}/mock?paper=${pid}${paperMockExtra}`} className="fexam-link-btn is-strong">
                  Take timed mock →
                </Link>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

/* ---------------- Mock tests ---------------- */

const NEG_MARKING_EXAMS = new Set([
  'udc',
  'ldc',
  'assistant',
  'combined-prelims',
  'group-b-non-gazetted',
  'group-b-gazetted',
  'aao-t-w-aaao-field-facilitator-2',
  'cooperative-audit-officer',
  'junior-accounts-officer',
  'mes',
])

function Mocks({
  c,
  intro,
  mocks,
  signedIn,
  activeSectionPaths,
}: {
  c: CollectionDetail
  intro: string
  mocks: MockSummary[]
  signedIn: boolean
  activeSectionPaths?: string[]
}) {
  const isPrelims = c.id === 'combined-prelims'
  const hasNeg = NEG_MARKING_EXAMS.has(c.id)
  const neg = hasNeg ? '&neg=0.33' : ''
  const base = '/exams/' + encodeURIComponent(c.id)
  const quickMins = isPrelims ? 24 : 20
  const scopedSection = activeSectionPaths?.length === 1 ? activeSectionPaths[0] : null
  const scopedSectionParam = scopedSection ? `&section=${encodeURIComponent(scopedSection)}` : ''
  const cards: { t: string; d: string; to: string; primary?: boolean }[] = []

  const sections = c.section_list.filter((s) => s.questions > 0 && s.scorable >= 10)
  if (scopedSection) {
    const matchedSection = sections.find((s) => s.path === scopedSection) || c.section_list.find((s) => s.path === scopedSection)
    if (matchedSection && (matchedSection.scorable > 0 || matchedSection.questions > 0)) {
      cards.push({
        t: matchedSection.title.replace(/^Paper\s+(I+)\s*·\s*/, 'Paper $1 · ') + ' · quick mock',
        d: `20 questions · ${quickMins} minutes` + (hasNeg ? ' · −⅓ negative' : ''),
        to: `${base}/mock?section=${encodeURIComponent(scopedSection)}&count=20&minutes=${quickMins}${neg}`,
        primary: true,
      })
    }
  } else if (sections.length >= 2) {
    for (const s of sections.slice(0, 6)) {
      cards.push({
        t: s.title.replace(/^Paper\s+(I+)\s*·\s*/, 'Paper $1 · ') + ' · quick mock',
        d:
          `20 questions · ${quickMins} minutes` +
          (hasNeg ? ' · −⅓ negative' : '') +
          (isPrelims && /aptitude/i.test(s.path) ? ' · 33% qualifying gate' : ''),
        to: `${base}/mock?section=${encodeURIComponent(s.path)}&count=20&minutes=${quickMins}${neg}`,
        primary: true,
      })
    }
  } else if (sections.length === 1) {
    const s = sections[0]
    cards.push({
      t: s.title.replace(/^Paper\s+(I+)\s*·\s*/, 'Paper $1 · ') + ' · quick mock',
      d: `20 questions · ${quickMins} minutes` + (hasNeg ? ' · −⅓ negative' : ''),
      to: `${base}/mock?section=${encodeURIComponent(s.path)}&count=20&minutes=${quickMins}${neg}`,
      primary: true,
    })
  } else if (c.scorable >= 10 || c.practice_count >= 10) {
    cards.push({
      t: 'Quick mock',
      d: 'Mixed questions from past papers, timed' + (hasNeg ? ' · −⅓ negative' : ''),
      to: `/practice?mode=mock&exam=${encodeURIComponent(c.id)}${neg}`,
      primary: true,
    })
  }

  const scorablePaperRows = useMemo(() => {
    const allRows = paperRows(c).filter(
      (r) => r.paper.questions > 0 && (r.paper.scorable > 0 || r.paper.practice_count > 0),
    )
    return allRows.sort(
      (a, b) =>
        (b.year || 0) - (a.year || 0) ||
        (normalizePaperNumber(a.paper.paper_number) || '').localeCompare(normalizePaperNumber(b.paper.paper_number) || '') ||
        a.key.localeCompare(b.key),
    )
  }, [c])

  const mockPaperTitles = useMemo(() => disambiguatePaperTitles(scorablePaperRows), [scorablePaperRows])
  const fullExtra = isPrelims ? '&minutes=120' : ''
  const randomBuilderHref = `/practice?mode=mock&exam=${encodeURIComponent(c.id)}&builder=random${neg}${scopedSectionParam}`

  return (
    <div className="fexam-stack">
      <p className="fexam-intro">{intro}</p>

      <div className="fexam-card fexam-random-builder">
        <div className="fexam-random-builder-copy">
          <span className="fexam-kicker is-link">Custom Mixed Mock</span>
          <strong>Build a random subject-mix mock paper</strong>
          <span className="fexam-muted">
            Pick your own question count, timer, and subject mix from {c.title} past papers{hasNeg ? ' with −⅓ negative marking' : ''}.
          </span>
        </div>
        <Link to={randomBuilderHref} className="fexam-btn">
          Generate Random Mixed Paper →
        </Link>
      </div>

      {cards.length > 0 && (
        <section className="fexam-section">
          <h2 className="is-sm">Quick section mocks</h2>
          <div className="fexam-mocks">
            {cards.map((m) => (
              <div key={m.to} className="fexam-card fexam-mock">
                <strong>{m.t}</strong>
                <span className="fexam-muted">{m.d}</span>
                <Link to={m.to} className={'fexam-btn' + (m.primary ? '' : ' is-soft')}>Start</Link>
              </div>
            ))}
          </div>
        </section>
      )}

      {scorablePaperRows.length > 0 ? (
        <section className="fexam-section">
          <h2 className="is-sm">Full past-paper timed mocks ({scorablePaperRows.length})</h2>
          <div className="fexam-card fexam-list">
            {scorablePaperRows.map((r) => {
              const t = mockPaperTitles.get(r.key) || paperTitle(r.paper, r.examId)
              const pid = encodeURIComponent(r.paper.id)
              return (
                <div key={r.key} className="fexam-paper">
                  <span className="fexam-year">{r.year ?? '—'}</span>
                  <span className="fexam-paper-text">
                    <strong>{t.title}</strong>
                    <span className="fexam-muted">
                      {t.detail}
                      {r.series > 1 ? ' · ' + r.series + ' booklet series' : ''}
                    </span>
                  </span>
                  <Link to={`${base}/mock?paper=${pid}${fullExtra}`} className="fexam-btn is-soft">
                    Take timed mock →
                  </Link>
                </div>
              )
            })}
          </div>
        </section>
      ) : (
        !cards.length && (
          <p className="fexam-empty">This exam does not have enough checked answers for a scored mock yet. Past papers can still be read and answered.</p>
        )
      )}

      {signedIn && mocks.length > 0 && (
        <section className="fexam-section">
          <h2 className="is-sm">Your attempts</h2>
          <div className="fexam-card fexam-list">
            {mocks.slice(0, 5).map((m) => (
              <Link key={m.id} to={'/results/' + encodeURIComponent(m.id)} className="fexam-attempt">
                <span>
                  <strong>{m.section_path ? (c.section_list.find((s) => s.path === m.section_path)?.title || 'Section mock') : 'Mock test'}</strong>
                  <span className="fexam-muted">{new Date(m.submitted_at || m.started_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                </span>
                <span className="fexam-code">{mockScore(m)}</span>
                <span className="fexam-link-btn is-strong">Review →</span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

/* ---------------- Rail carousel ---------------- */

function Carousel() {
  const [idx, setIdx] = useState(0)
  const hold = useRef(false)
  const [reduced] = useState(() => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    if (reduced) return
    const t = window.setInterval(() => {
      if (!hold.current && document.visibilityState === 'visible') setIdx((i) => (i + 1) % RAIL.length)
    }, 5000)
    return () => window.clearInterval(t)
  }, [reduced])
  const pause = () => {
    hold.current = true
  }
  const resume = () => {
    hold.current = false
  }
  return (
    <section className="fexam-card fexam-carousel" aria-roledescription="carousel" aria-label="Explore Finna" onMouseEnter={pause} onMouseLeave={resume} onFocus={pause} onBlur={resume}>
      <div className="fexam-carousel-view">
        <div className="fexam-carousel-track" style={{ transform: `translateX(-${idx * 100}%)` }}>
          {RAIL.map((r, i) => (
            <Link key={r.to} to={r.to} className="fexam-slide" aria-hidden={i !== idx} tabIndex={i === idx ? 0 : -1}>
              <span className="fexam-slide-img" style={{ backgroundImage: `url('${r.img}')` }} />
              <span className="fexam-slide-text">
                <span className="fexam-kicker" style={{ color: r.tone }}>{r.kicker}</span>
                <strong>{r.title}</strong>
                <span className="fexam-muted">{r.line}</span>
                <span className="fexam-slide-cta">Open {r.kicker} →</span>
              </span>
            </Link>
          ))}
        </div>
      </div>
      <div className="fexam-carousel-ctl">
        {RAIL.map((r, i) => (
          <button key={r.to} type="button" aria-label={r.kicker} aria-current={i === idx} className={'fexam-dot' + (i === idx ? ' is-on' : '')} onClick={() => setIdx(i)} />
        ))}
        <span style={{ flex: 1 }} />
        <button type="button" aria-label="Previous" className="fexam-arrow" onClick={() => setIdx((i) => (i + RAIL.length - 1) % RAIL.length)}>‹</button>
        <button type="button" aria-label="Next" className="fexam-arrow" onClick={() => setIdx((i) => (i + 1) % RAIL.length)}>›</button>
      </div>
    </section>
  )
}
