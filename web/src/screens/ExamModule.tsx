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
  getExamBookmarks,
  getExamProgress,
  getExamStudyTopics,
  listMocks,
  removeExamBookmark,
  saveExamBookmark,
  setPrimaryExam,
  type CollectionDetail,
  type CollectionPaper,
  type ExamProgressSummary,
  type ExamStudyTopics,
  type MockSummary,
} from '../lib/api'
import { addLocalTrackedExam, removeLocalTrackedExam } from '../lib/trackedExams'
import { groupSourceBooklets, representativeBooklet, sourceBookletIdentity } from '../lib/sourceBooklets'
import { categoryLabel, examCard } from '../lib/examBoard'
import { cadreLabel, examCadre } from '../lib/examCadre'
import {
  EXAM_TABS,
  RELATED_NOTE,
  RELATION_LABEL,
  examConfig,
  examFamily,
  examRelations,
  paperTitle,
  readRevised,
  resolveSections,
  tabFromView,
  writeRevised,
  type ExamFamily,
  type ExamTab,
  type ResolvedSection,
} from '../lib/examModule'
import ConceptBook from '../components/ConceptBook'
import OfflineBanner from '../components/OfflineBanner'
import { accountContext } from '../lib/accountContext'
import { readLatestExamBookmark } from '../lib/moduleBookmark'

const ExamPractice = lazy(() => import('./ExamPractice'))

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
  const [signedIn, setSignedIn] = useState<boolean | null>(null)
  const [saved, setSaved] = useState<string[]>([])
  const [primary, setPrimary] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [progress, setProgress] = useState<ExamProgressSummary | null>(null)
  const [mocks, setMocks] = useState<MockSummary[]>([])
  const [siblingTitles, setSiblingTitles] = useState<Record<string, string>>({})
  const [dismissed, setDismissed] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(DISMISS_KEY) || '[]')
    } catch {
      return []
    }
  })

  const rel = examRelations(id)

  useEffect(() => {
    let live = true
    setC(null)
    setFailed(false)
    setTopics(null)
    getCollection(id)
      .then((v) => live && setC(v))
      .catch(() => live && setFailed(true))
    getExamStudyTopics(id)
      .then((v) => live && setTopics(v))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [id, retry])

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
          <OfflineBanner lastLoadedAt={null} onRetry={() => setRetry((n) => n + 1)} retrying={false} />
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

  const card = examCard(c)
  const cfg = examConfig(c)
  const family = examFamily(c.id)
  const isSaved = saved.includes(id)
  const isMain = primary === id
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

  return (
    <div className="fexam">
      <div className="fexam-head">
        <div className="fexam-wrap fexam-head-in">
          <Link to="/" className="fexam-back">← All exams</Link>
          <div className="fexam-id">
            <span className="fexam-stamp" style={{ background: `var(--subj-${card.slot}-bg)`, color: `var(--subj-${card.slot}-ink)` }}>{card.short}</span>
            <div className="fexam-titles">
              <span className="fexam-eyebrow">MPSC · {categoryLabel(card.category)} · {cadreLabel(examCadre(c.id, c.title))}</span>
              <h1>{c.title}</h1>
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
          {actionError && <p role="alert" className="fexam-alert">{actionError}</p>}
          {showSuggest && sameSibling && (
            <div className="fexam-suggest">
              <span>
                {siblingTitles[sameSibling.id] || sameSibling.id} has the same syllabus. Save it too and your practice counts for both.
              </span>
              <button type="button" className="fexam-btn" onClick={() => void toggleSave(sameSibling.id)} disabled={busy}>Save {siblingTitles[sameSibling.id] ? examCard({ ...c, id: sameSibling.id, title: siblingTitles[sameSibling.id] }).short : 'it'}</button>
              <button type="button" className="fexam-link-btn" onClick={dismissSuggest}>Not now</button>
            </div>
          )}
          <nav role="tablist" aria-label="Exam sections" className="fexam-tabs">
            {EXAM_TABS.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'is-on' : ''} onClick={() => setTab(t.id)}>
                {t.label}
              </button>
            ))}
          </nav>
        </div>
      </div>

      <div className={'fexam-wrap fexam-body' + (tab === 'practice' ? ' is-wide' : '')}>
        <main className="fexam-main-col">
          {tab === 'overview' && (
            <Overview
              c={c}
              cfg={cfg}
              topics={topics}
              progress={progress}
              mocks={mocks}
              signedIn={!!signedIn}
              saved={saved}
              busy={busy}
              siblingTitles={siblingTitles}
              onSave={(sid) => void toggleSave(sid)}
              setTab={setTab}
            />
          )}
          {tab === 'syllabus' && <Syllabus c={c} cfg={cfg} topics={topics} setTab={setTab} />}
          {tab === 'papers' && <Papers c={c} family={family} sameId={sameSibling?.id} sameTitle={sameSibling ? siblingTitles[sameSibling.id] : undefined} currentPatternFromYear={cfg.currentPatternFromYear} />}
          {tab === 'practice' && (
            <Suspense fallback={<div className="fexam-skel" style={{ height: 300 }} />}>
              <ExamPractice key={id + ':practice'} collectionId={c.id} sections={c.section_list} title={card.short} />
            </Suspense>
          )}
          {tab === 'mocks' && <Mocks c={c} intro={cfg.mockIntro} mocks={mocks} signedIn={!!signedIn} />}
        </main>
        {tab !== 'practice' && (
          <aside className="fexam-rail">
            <Carousel />
            <section className="fexam-card fexam-prog">
              <span className="fexam-kicker">Your {card.short} progress</span>
              {signedIn ? (
                <>
                  <Row l="Practice answered" v={progress ? progress.answered.toLocaleString('en-IN') + ' · ' + progress.correct.toLocaleString('en-IN') + ' right' : '0'} />
                  <RevisedRow c={c} topics={topics} />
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

function RevisedRow({ c, topics }: { c: CollectionDetail; topics: ExamStudyTopics | null }) {
  const [revised] = useRevised()
  const sections = resolveSections(examConfig(c), topics)
  const all = sections.flatMap((s) => s.topics.map((t) => revisedKey(c.id, s, t.id)))
  return <Row l="Topics revised" v={all.filter((k) => revised[k]).length + ' / ' + all.length} />
}

/* ---------------- Overview ---------------- */

function Overview({
  c,
  cfg,
  topics,
  progress,
  mocks,
  signedIn,
  saved,
  busy,
  siblingTitles,
  onSave,
  setTab,
}: {
  c: CollectionDetail
  cfg: ReturnType<typeof examConfig>
  topics: ExamStudyTopics | null
  progress: ExamProgressSummary | null
  mocks: MockSummary[]
  signedIn: boolean
  saved: string[]
  busy: boolean
  siblingTitles: Record<string, string>
  onSave: (id: string) => void
  setTab: (t: ExamTab, extra?: Record<string, string>) => void
}) {
  const sections = resolveSections(cfg, topics)
  const rel = examRelations(c.id)
  const gateMock = cfg.gate ? mocks.find((m) => m.section_path && /aptitude|ii/i.test(m.section_path) && m.n_correct != null) : undefined
  // CSAT: 2.5 marks a question, a third lost for a wrong answer.
  const gatePct = gateMock && gateMock.total ? Math.max(0, ((gateMock.n_correct || 0) - (gateMock.n_wrong || 0) / 3) / gateMock.total) : null
  const hasBooks = sections.some((s) => s.subjectId)
  const localBookmark = useMemo(() => readLatestExamBookmark(c.id), [c.id])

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
              {p.gate && (
                <>
                  <div className="fexam-gate" role="img" aria-label={gatePct == null ? 'Pass mark at 33%' : 'Last Paper II mock ' + Math.round(gatePct * 100) + '%; pass mark 33%'}>
                    {gatePct != null && <span className={gatePct >= 0.33 ? 'is-pass' : 'is-fail'} style={{ width: Math.min(100, gatePct * 100) + '%' }} />}
                    <i style={{ left: '33%' }} />
                  </div>
                  <span className="fexam-muted">
                    {gatePct == null
                      ? 'Pass mark: 66 of 200. Take a Paper II mock to see where you stand.'
                      : 'Your last Paper II mock: about ' + Math.round(gatePct * 200) + ' of 200. ' + (gatePct >= 0.33 ? 'Above the pass mark.' : 'Below the 66 pass mark.')}
                  </span>
                </>
              )}
              <button type="button" className="fexam-link-btn is-strong" onClick={() => setTab('papers')}>
                {p.paper === 'II' ? 'Paper II papers' : 'Paper I papers'} →
              </button>
            </div>
          ))}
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
              <span className="fexam-kicker">{cfg.sections ? 'Syllabus' : 'Subjects'}</span>
              <h2>{cfg.sections?.some((s) => s.marks) ? 'Marks by section' : 'Questions by section'}</h2>
            </div>
            <button type="button" className="fexam-link-btn is-strong" onClick={() => setTab('syllabus')}>Full syllabus →</button>
          </div>
          <div className="bk-shelf-grid">
            {sections.map((s) => (
              <ConceptBook
                key={s.code}
                to={s.subjectId ? `/exams/${encodeURIComponent(c.id)}?view=practice&subject_id=${encodeURIComponent(s.subjectId)}#exam-question-browser` : `/exams/${encodeURIComponent(c.id)}?view=syllabus`}
                title={s.name}
                eyebrow={s.code}
                subtitle={s.detail}
                meta={[s.marks ? s.marks + ' marks' : '', s.questions ? s.questions.toLocaleString('en-IN') + ' Qs' : s.subjectId ? '' : 'Written'].filter(Boolean).join(' · ')}
                peekTitle={s.subjectId ? 'Practise' : 'Written'}
                peekNote={s.topics.slice(0, 3).map((t) => t.title).join(' · ') || s.detail}
              />
            ))}
          </div>
          <div className="bk-shelf-ledge" aria-hidden="true" />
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
  setTab,
}: {
  c: CollectionDetail
  cfg: ReturnType<typeof examConfig>
  topics: ExamStudyTopics | null
  setTab: (t: ExamTab, extra?: Record<string, string>) => void
}) {
  const [revised, toggle] = useRevised()
  const sections = resolveSections(cfg, topics)
  const papers = Array.from(new Set(sections.map((s) => s.paper)))
  const [paper, setPaper] = useState<'all' | 'I' | 'II'>('all')
  const shown = sections.filter((s) => paper === 'all' || s.paper === paper)
  const all = sections.flatMap((s) => s.topics.map((t) => revisedKey(c.id, s, t.id)))
  const done = all.filter((k) => revised[k]).length

  if (!topics && !cfg.sections) return <div className="fexam-skel" style={{ height: 300 }} />

  return (
    <div className="fexam-stack is-tight">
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
        {papers.length > 1 && cfg.sections ? (
          <div className="fexam-seg" role="group" aria-label="Paper">
            {(['all', ...papers] as const).map((p) => (
              <button key={p} type="button" aria-pressed={paper === p} className={paper === p ? 'is-on' : ''} onClick={() => setPaper(p as 'all' | 'I' | 'II')}>
                {p === 'all' ? 'Both papers' : 'Paper ' + p}
              </button>
            ))}
          </div>
        ) : (
          <span />
        )}
        <span className="fexam-muted">{done} of {all.length} topics revised</span>
      </div>
      {shown.map((s) => (
        <section key={s.code} className="fexam-card fexam-syl">
          <div className="fexam-syl-head">
            <span className="fexam-code">{s.code}</span>
            <h3>{s.name}</h3>
            <span className="fexam-muted">{s.detail}</span>
          </div>
          {s.syllabusSummary && <p className="fexam-syl-summary">{s.syllabusSummary}</p>}
          {s.topics.length === 0 && <p className="fexam-muted">No topics are mapped for this section yet.</p>}
          {s.topics.map((t) => {
            const key = revisedKey(c.id, s, t.id)
            const on = !!revised[key]
            return (
              <div key={t.id} className={'fexam-topic' + (on ? ' is-done' : '')}>
                <button type="button" className="fexam-check" aria-pressed={on} aria-label={(on ? 'Unmark ' : 'Mark ') + t.title + ' revised'} onClick={() => toggle(key)}>
                  {on ? '✓' : ''}
                </button>
                <span className="fexam-topic-name">{t.title}</span>
                {t.questions > 0 && <span className="fexam-code">{t.questions.toLocaleString('en-IN')}</span>}
                {s.subjectId && t.questions > 0 && (
                  <button type="button" className="fexam-link-btn is-strong" onClick={() => setTab('practice', { subject_id: s.subjectId!, topic_id: t.id })}>
                    Practise →
                  </button>
                )}
              </div>
            )
          })}
        </section>
      ))}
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
  series: number
  from?: string
}

function paperRows(c: CollectionDetail, from?: string): PaperRow[] {
  return groupSourceBooklets(c.paper_list).map((g) => {
    const p = representativeBooklet(g)
    return { key: c.id + ':' + g.id, paper: p, examId: c.id, year: p.year, series: g.papers.filter((x) => sourceBookletIdentity(x)).length, from }
  })
}

function Papers({
  c,
  family,
  sameId,
  sameTitle,
  currentPatternFromYear,
}: {
  c: CollectionDetail
  family?: ExamFamily | null
  sameId?: string
  sameTitle?: string
  currentPatternFromYear?: number
}) {
  const [year, setYear] = useState<number | 'all'>('all')
  const [includeShared, setIncludeShared] = useState(Boolean(family))
  const [sharedCols, setSharedCols] = useState<CollectionDetail[]>([])
  const [loadingShared, setLoadingShared] = useState(false)

  const companionIds = useMemo(
    () => (family ? family.companionPaperIds : sameId ? [sameId] : []),
    [family, sameId],
  )

  useEffect(() => {
    setIncludeShared(Boolean(family))
    setSharedCols([])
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
  const shown = rows.filter((r) => year === 'all' || r.year === year)

  return (
    <div className="fexam-stack is-tight">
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
              {family ? 'Include shared family papers' : `Include ${sameTitle ? examCard({ ...c, id: sameId || '', title: sameTitle }).short : 'shared'} papers`}
            </button>
          </>
        )}
      </div>
      {includeShared && loadingShared && <p className="fexam-muted" role="status">Loading shared papers…</p>}
      <div className="fexam-card fexam-list">
        {shown.length === 0 && <p className="fexam-empty">No papers for that year.</p>}
        {shown.map((r) => {
          const t = paperTitle(r.paper, r.examId)
          const base = '/exams/' + encodeURIComponent(r.examId)
          const pid = encodeURIComponent(r.paper.id)
          return (
            <div key={r.key} className="fexam-paper">
              <span className="fexam-year">{r.year ?? '—'}</span>
              <span className="fexam-paper-text">
                <span>
                  <strong>{t.title}</strong>
                  {r.from && <span className="fexam-rel is-overlap">From {r.from}</span>}
                  {currentPatternFromYear && r.year != null && r.year < currentPatternFromYear && (
                    <span className="fexam-rel">Earlier pattern</span>
                  )}
                </span>
                <span className="fexam-muted">
                  {t.detail}
                  {r.series > 1 ? ' · ' + r.series + ' booklet series' : ''}
                </span>
              </span>
              <Link to={`${base}/paper?paper=${pid}`} className="fexam-btn is-ghost">Read &amp; answer</Link>
              {r.paper.allow_timed_test && r.paper.scorable >= 10 && (
                <Link to={`${base}/mock?paper=${pid}`} className="fexam-link-btn is-strong">Take as mock</Link>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

/* ---------------- Mock tests ---------------- */

function Mocks({ c, intro, mocks, signedIn }: { c: CollectionDetail; intro: string; mocks: MockSummary[]; signedIn: boolean }) {
  const neg = c.id === 'udc' || c.id === 'assistant' || c.id === 'combined-prelims' ? '&neg=0.33' : ''
  const base = '/exams/' + encodeURIComponent(c.id)
  const cards: { t: string; d: string; to: string; primary?: boolean }[] = []
  const sections = c.section_list.filter((s) => s.scorable >= 20)
  if (sections.length >= 2) {
    for (const s of sections.slice(0, 2)) {
      cards.push({
        t: s.title.replace(/^Paper\s+(I+)\s*·\s*/, 'Paper $1 · ') + ' · quick mock',
        d: '20 questions · 20 minutes' + (c.id === 'combined-prelims' && /aptitude/i.test(s.path) ? ' · shows pass or fail' : ''),
        to: `${base}/mock?section=${encodeURIComponent(s.path)}&count=20&minutes=20${neg}`,
        primary: true,
      })
    }
  } else if (c.scorable >= 20 || c.practice_count >= 20) {
    cards.push({ t: 'Quick mock', d: 'Mixed questions from past papers, timed', to: `/practice?mode=mock&exam=${encodeURIComponent(c.id)}${neg}`, primary: true })
  }
  // Latest full paper per paper number that the bank allows as a timed test.
  const latest = new Map<string, CollectionPaper>()
  for (const p of [...c.paper_list].sort((a, b) => (b.year || 0) - (a.year || 0))) {
    if (!p.allow_timed_test || p.scorable < 10) continue
    const k = p.paper_number || p.section_path || 'paper'
    if (!latest.has(k)) latest.set(k, p)
  }
  for (const p of Array.from(latest.values()).slice(0, 2)) {
    const t = paperTitle(p, c.id)
    cards.push({ t: 'Full ' + t.title.split(' · ').slice(0, 2).join(' · ') + (p.year ? ' · ' + p.year : ''), d: t.detail, to: `${base}/mock?paper=${encodeURIComponent(p.id)}` })
  }

  return (
    <div className="fexam-stack">
      <p className="fexam-intro">{intro}</p>
      {cards.length ? (
        <div className="fexam-mocks">
          {cards.map((m) => (
            <div key={m.to} className="fexam-card fexam-mock">
              <strong>{m.t}</strong>
              <span className="fexam-muted">{m.d}</span>
              <Link to={m.to} className={'fexam-btn' + (m.primary ? '' : ' is-soft')}>Start</Link>
            </div>
          ))}
        </div>
      ) : (
        <p className="fexam-empty">This exam does not have enough checked answers for a scored mock yet. Past papers can still be read and answered.</p>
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
