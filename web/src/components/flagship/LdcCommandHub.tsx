import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { getExamStudyTopics, type CollectionDetail, type ExamStudyTopics } from '../../lib/api'
import {
  ExamAccordionGallery,
  MasonryFilterCloud,
  StudyQueueDeck,
  SunburstHeroCard,
  type AccordionSlide,
  type MasonryOption,
  type QueueItem,
} from './FlagshipPrimitives'

const LDC_PILLARS = [
  {
    id: 'computer-science',
    indexLabel: '01',
    shortLabel: 'Computer & Office',
    title: 'Computer Science & MS Office',
    weightLabel: '#1 LDC Pillar',
    description: 'Word, Excel, PowerPoint, shortcuts, networking & OS — largest block in LDC papers.',
    image: '/images/discover/calendar.webp',
    accent: '#1F4BE0',
    gradA: '#2563eb',
    gradB: '#1d4ed8',
  },
  {
    id: 'gk-gs',
    indexLabel: '02',
    shortLabel: 'General Knowledge',
    title: 'General Knowledge & Mizoram',
    weightLabel: 'Core Clerical GK',
    description: 'Polity, economy, geography, current affairs & Mizoram administration.',
    image: '/images/discover/stats.webp',
    accent: '#0A7D8C',
    gradA: '#0891b2',
    gradB: '#0f766e',
  },
  {
    id: 'reasoning-and-aptitude',
    indexLabel: '03',
    shortLabel: 'Reasoning',
    title: 'General Intelligence & Reasoning',
    weightLabel: 'Speed & Logic',
    description: 'Verbal reasoning, number series, coding & data interpretation drills.',
    image: '/images/discover/atlas.webp',
    accent: '#7C3AED',
    gradA: '#7c3aed',
    gradB: '#6d28d9',
  },
  {
    id: 'english',
    indexLabel: '04',
    shortLabel: 'Clerical English',
    title: 'General English & Usage',
    weightLabel: 'Grammar & Vocab',
    description: 'Tenses, idioms, prepositions, and sentence correction.',
    image: '/images/discover/guides.webp',
    accent: '#059669',
    gradA: '#059669',
    gradB: '#047857',
  },
  {
    id: 'mathematics',
    indexLabel: '05',
    shortLabel: 'Arithmetic',
    title: 'Simple Arithmetic',
    weightLabel: 'Numeric Speed',
    description: 'Percentages, averages, ratios, profit & loss, and time-distance.',
    image: '/images/discover/games.webp',
    accent: '#D97706',
    gradA: '#d97706',
    gradB: '#b45309',
  },
] as const

const TYPING_PROMPTS = [
  'The Mizoram Public Service Commission conducts Lower Division Clerk recruitment to ensure fast and accurate office administration.',
  'In official correspondence, every file noting should state the subject clearly, cite rules accurately, and keep clean formatting.',
  'Spreadsheet formulas, keyboard shortcuts, and neat drafting help a Lower Division Clerk process records without typing errors.',
]

const SHORTCUT_DRILLS = [
  { keys: 'Ctrl + Shift + L', app: 'Excel', meaning: 'Toggle AutoFilter on selected table headers' },
  { keys: 'Ctrl + H', app: 'Word / Excel', meaning: 'Open Find and Replace dialog immediately' },
  { keys: 'Alt + =', app: 'Excel', meaning: 'Insert AutoSum formula for adjacent cells' },
  { keys: 'Ctrl + K', app: 'MS Office', meaning: 'Insert or edit a hyperlink on selected text' },
  { keys: 'F12', app: 'MS Office', meaning: 'Open Save As dialog directly' },
  { keys: 'Ctrl + E', app: 'MS Word', meaning: 'Center-align the active paragraph' },
]

export default function LdcCommandHub({
  collection,
  answeredCount,
  initialTopics = null,
}: {
  collection: CollectionDetail
  answeredCount: number | null
  initialTopics?: ExamStudyTopics | null
}) {
  const [topics, setTopics] = useState<ExamStudyTopics | null>(initialTopics)
  const [toolTab, setToolTab] = useState<'typing' | 'shortcuts'>('typing')
  const [deckTab, setDeckTab] = useState<'mix' | 'queue'>('mix')
  const [selectedChips, setSelectedChips] = useState<string[]>(['computer-science', 'gk-gs'])

  const [promptIdx, setPromptIdx] = useState(0)
  const [typed, setTyped] = useState('')
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [secondsLeft, setSecondsLeft] = useState(30)
  const [finished, setFinished] = useState(false)
  const timerRef = useRef<number | null>(null)

  const [shortcutIdx, setShortcutIdx] = useState(0)
  const [shortcutRevealed, setShortcutRevealed] = useState(false)

  useEffect(() => {
    if (initialTopics) {
      setTopics(initialTopics)
      return
    }
    let live = true
    getExamStudyTopics('ldc')
      .then((res) => { if (live) setTopics(res) })
      .catch(() => {})
    return () => { live = false }
  }, [initialTopics])

  useEffect(() => {
    if (!startedAt || finished) return
    timerRef.current = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000)
      const left = Math.max(0, 30 - elapsed)
      setSecondsLeft(left)
      if (left === 0) {
        setFinished(true)
        if (timerRef.current) window.clearInterval(timerRef.current)
      }
    }, 250)
    return () => { if (timerRef.current) window.clearInterval(timerRef.current) }
  }, [startedAt, finished])

  const promptText = TYPING_PROMPTS[promptIdx]
  const typingStats = useMemo(() => {
    let correctChars = 0
    for (let i = 0; i < typed.length; i++) {
      if (typed[i] === promptText[i]) correctChars++
    }
    const accuracy = typed.length ? Math.round((correctChars / typed.length) * 100) : 100
    const elapsedSec = startedAt ? Math.max(1, finished ? 30 - secondsLeft || 30 : Math.min(30, (Date.now() - startedAt) / 1000)) : 1
    const wpm = startedAt ? Math.round((correctChars / 5) / (elapsedSec / 60)) : 0
    return { accuracy, wpm }
  }, [typed, promptText, startedAt, finished, secondsLeft])

  function handleTyping(val: string) {
    if (finished) return
    if (!startedAt && val.length > 0) setStartedAt(Date.now())
    setTyped(val)
    if (val.length >= promptText.length) setFinished(true)
  }

  function resetTyping(nextPrompt = false) {
    if (timerRef.current) window.clearInterval(timerRef.current)
    setTyped('')
    setStartedAt(null)
    setSecondsLeft(30)
    setFinished(false)
    if (nextPrompt) setPromptIdx((i) => (i + 1) % TYPING_PROMPTS.length)
  }

  const subjectMap = useMemo(() => {
    const m = new Map<string, { questions: number; topTopics: string[] }>()
    for (const s of topics?.subjects || []) {
      m.set(s.id, {
        questions: s.questions,
        topTopics: (s.topics || []).slice(0, 3).map((t) => t.title),
      })
    }
    return m
  }, [topics])

  const slides: AccordionSlide[] = useMemo(
    () =>
      LDC_PILLARS.map((p) => {
        const stat = subjectMap.get(p.id)
        const count = stat?.questions ?? 0
        return {
          id: p.id,
          indexLabel: p.indexLabel,
          title: p.title,
          shortLabel: p.shortLabel,
          weightLabel: p.weightLabel,
          countLabel: count ? `${count.toLocaleString('en-IN')} Qs` : 'Past papers',
          description: p.description,
          image: p.image,
          accent: p.accent,
          subtopics: stat?.topTopics || [],
          practiceHref: `/exams/ldc?view=practice&subject_id=${encodeURIComponent(p.id)}#exam-question-browser`,
          browseHref: `/exams/ldc?view=browse&subject_id=${encodeURIComponent(p.id)}#exam-question-browser`,
        }
      }),
    [subjectMap],
  )

  const masonryOptions: MasonryOption[] = useMemo(
    () => [
      ...LDC_PILLARS.map((p) => ({
        id: p.id,
        label: p.shortLabel,
        count: subjectMap.get(p.id)?.questions,
        subjectId: p.id,
      })),
      { id: 'science', label: 'Science', count: subjectMap.get('science')?.questions, subjectId: 'science' },
      { id: 'mizo', label: 'Mizo', count: subjectMap.get('mizo')?.questions, subjectId: 'mizo' },
      { id: 'year:2026', label: '2026 (Law & Judicial)' },
      { id: 'year:2025', label: '2025 (MPSC)' },
      { id: 'mode:unseen', label: 'Unattempted only', mode: 'unseen' },
      { id: 'mode:wrong', label: 'Past mistakes', mode: 'wrong' },
    ],
    [subjectMap],
  )

  const selectedSubjects = selectedChips.filter((id) => !id.includes(':'))
  const selectedYear = selectedChips.includes('year:2026') ? '2026' : selectedChips.includes('year:2025') ? '2025' : ''
  const wantsWrong = selectedChips.includes('mode:wrong')
  const wantsUnseen = selectedChips.includes('mode:unseen')

  const matchedCount = useMemo(() => {
    if (!selectedSubjects.length) return collection.questions
    return selectedSubjects.reduce((s, sid) => s + (subjectMap.get(sid)?.questions || 0), 0)
  }, [selectedSubjects, subjectMap, collection.questions])

  const customLaunchHref = useMemo(() => {
    const qs = new URLSearchParams({ view: 'practice' })
    if (selectedSubjects[0]) qs.set('subject_id', selectedSubjects[0])
    if (selectedYear) qs.set('year', selectedYear)
    if (wantsWrong) qs.set('status', 'wrong')
    else if (wantsUnseen) qs.set('status', 'unseen')
    return `/exams/ldc?${qs.toString()}#exam-question-browser`
  }, [selectedSubjects, selectedYear, wantsWrong, wantsUnseen])

  const queueItems: QueueItem[] = useMemo(() => {
    if (!collection.paper_list.length) {
      return LDC_PILLARS.map((p) => ({
        id: p.id,
        title: p.title,
        subtitle: p.weightLabel,
        count: subjectMap.get(p.id)?.questions ?? 0,
        href: `/exams/ldc?view=practice&subject_id=${encodeURIComponent(p.id)}#exam-question-browser`,
        ctaLabel: 'Drill →',
        gradA: p.gradA,
        gradB: p.gradB,
      }))
    }
    return collection.paper_list.slice(0, 6).map((p, idx) => ({
      id: p.id,
      title: p.paper_label || p.title,
      subtitle: `${p.year || 'Past paper'} · ${p.questions} Qs${p.descriptive ? ` · ${p.descriptive} written` : ''}`,
      count: p.questions,
      href: `/exams/ldc?view=browse&paper=${encodeURIComponent(p.id)}#exam-question-browser`,
      ctaLabel: 'Open →',
      gradA: idx % 2 === 0 ? '#1f4be0' : '#0891b2',
      gradB: idx % 2 === 0 ? '#4f46e5' : '#0f766e',
    }))
  }, [collection.paper_list, subjectMap])

  const shortcut = SHORTCUT_DRILLS[shortcutIdx]

  const deckSwitcher = (
    <div className="fm-seg-tabs" role="tablist" aria-label="Study deck mode">
      <button type="button" role="tab" aria-selected={deckTab === 'mix'} className={`fm-seg-tab${deckTab === 'mix' ? ' is-active' : ''}`} onClick={() => setDeckTab('mix')}>
        Quick Mix
      </button>
      <button type="button" role="tab" aria-selected={deckTab === 'queue'} className={`fm-seg-tab${deckTab === 'queue' ? ' is-active' : ''}`} onClick={() => setDeckTab('queue')}>
        Paper Queue
      </button>
    </div>
  )

  return (
    <div className="fm-hub">
      {/* Band 1: Sunburst Hero (background image wash) + 1 Unified Clerical Lab Card */}
      <section className="fm-editorial-grid" aria-label="LDC Command Center">
        <SunburstHeroCard
          badge="LDC · Clerical & Computer Speed"
          title="Lower Division Clerk"
          subtitle="Computer & MS Office mastery, clerical English, speed arithmetic, and 2025–2026 MPSC + Law & Judicial papers."
          accent="#1F4BE0"
          backgroundImage="/images/discover/calendar.webp"
          metrics={[
            { value: collection.questions ? collection.questions.toLocaleString('en-IN') : '515+', label: 'Past-paper Qs' },
            { value: collection.paper_list.length ? String(collection.paper_list.length) : '6', label: '2025–26 Papers' },
            { value: answeredCount != null ? answeredCount.toLocaleString('en-IN') : '—', label: 'Attempted' },
          ]}
          primaryCta={{ label: 'Start LDC Mock →', to: '/practice?mode=mock&exam=ldc' }}
          secondaryCta={{ label: 'Browse Bank', to: '/exams/ldc?view=browse' }}
        />

        <article className="fm-card">
          <div className="fm-card-body">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="fm-card-kicker">
                {toolTab === 'typing' ? `Typing Sprint · ${secondsLeft}s` : 'MS Office Shortcuts'}
              </span>
              <div className="fm-seg-tabs" role="tablist" aria-label="LDC lab">
                <button type="button" role="tab" aria-selected={toolTab === 'typing'} className={`fm-seg-tab${toolTab === 'typing' ? ' is-active' : ''}`} onClick={() => setToolTab('typing')}>
                  Typing (30 WPM)
                </button>
                <button type="button" role="tab" aria-selected={toolTab === 'shortcuts'} className={`fm-seg-tab${toolTab === 'shortcuts' ? ' is-active' : ''}`} onClick={() => setToolTab('shortcuts')}>
                  Shortcuts
                </button>
              </div>
            </div>

            {toolTab === 'typing' ? (
              <>
                <div className="fm-typing-prompt" aria-label="Typing prompt">
                  {promptText.split('').map((ch, idx) => {
                    let cls = 'text-secondary'
                    if (idx < typed.length) {
                      cls = typed[idx] === ch ? 'text-correct-dark font-bold' : 'bg-wrong-soft text-wrong-dark underline'
                    }
                    return <span key={idx} className={cls}>{ch}</span>
                  })}
                </div>
                <textarea
                  aria-label="Type the sentence above"
                  value={typed}
                  onChange={(e) => handleTyping(e.target.value)}
                  placeholder="Start typing here to begin the 30s clock…"
                  disabled={finished}
                  className="fm-typing-input"
                  spellCheck={false}
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-mono text-xs">
                    <span className="font-bold text-ink">{typingStats.wpm} WPM</span>
                    <span className="text-secondary">· {typingStats.accuracy}%</span>
                    {startedAt && (
                      <span className={`fm-gate-pill ${typingStats.wpm >= 30 && typingStats.accuracy >= 90 ? 'is-pass' : 'is-fail'}`}>
                        {typingStats.wpm >= 30 && typingStats.accuracy >= 90 ? '30+ Ready' : 'Keep drilling'}
                      </span>
                    )}
                  </div>
                  <div className="flex gap-1.5">
                    <button type="button" onClick={() => resetTyping(false)} className="fm-queue-btn">↺ Retry</button>
                    <button type="button" onClick={() => resetTyping(true)} className="fm-queue-btn">Next</button>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="rounded-2xl border border-hairline bg-canvas p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-secondary">
                      {shortcut.app} · {shortcutIdx + 1}/{SHORTCUT_DRILLS.length}
                    </span>
                    <kbd className="rounded-lg border border-ink/20 bg-card px-2.5 py-1 font-mono text-sm font-bold text-ink shadow-sm">
                      {shortcut.keys}
                    </kbd>
                  </div>
                  <p className="mt-3 min-h-[38px] text-sm font-medium text-ink">
                    {shortcutRevealed ? shortcut.meaning : 'What does this MS Office shortcut do?'}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" onClick={() => setShortcutRevealed((v) => !v)} className="fm-queue-btn">
                      {shortcutRevealed ? 'Hide' : 'Reveal'}
                    </button>
                    <button type="button" onClick={() => { setShortcutIdx((i) => (i + 1) % SHORTCUT_DRILLS.length); setShortcutRevealed(false) }} className="fm-queue-btn">
                      Next shortcut →
                    </button>
                  </div>
                </div>
                <div className="mt-auto flex flex-wrap gap-2 pt-2">
                  <Link to="/exams/ldc?view=practice&subject_id=computer-science#exam-question-browser" className="inline-flex min-h-10 items-center rounded-pill border border-ink bg-ink px-4 text-xs font-semibold text-paper hover:opacity-90">
                    Drill LDC Computer ({subjectMap.get('computer-science')?.questions || 148} Qs) →
                  </Link>
                </div>
              </>
            )}
          </div>
        </article>
      </section>

      {/* Band 2: Pure-CSS 3D Accordion Pillar Strip (Zero images!) */}
      <ExamAccordionGallery
        eyebrow="Clerical Syllabus Pillars"
        heading="LDC Mastery Accordion"
        slides={slides}
        rightSlot={<Link to="/exams/ldc?view=topics" className="text-xs font-bold text-link underline">Full Syllabus →</Link>}
      />

      {/* Band 3: One Consolidated Drill Builder & Paper Queue Card */}
      {deckTab === 'mix' ? (
        <MasonryFilterCloud
          eyebrow="Custom Clerical Deck"
          heading="Build an LDC practice set"
          description="Combine subjects, 2026 Law & Judicial vs 2025 MPSC papers, and unattempted filters."
          options={masonryOptions}
          selectedIds={selectedChips}
          onToggle={(id) => setSelectedChips((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))}
          onClear={() => setSelectedChips([])}
          headerRight={deckSwitcher}
          footerSummary={`${matchedCount.toLocaleString('en-IN')} LDC Qs${selectedYear ? ` · ${selectedYear} papers` : ''}`}
          actions={
            <Link to={customLaunchHref} className="inline-flex min-h-10 items-center rounded-pill border border-ink bg-ink px-4 text-xs font-semibold text-paper hover:opacity-90">
              Launch LDC Drill →
            </Link>
          }
        />
      ) : (
        <StudyQueueDeck
          storageKey="finna.queue.ldc.v1"
          eyebrow="Past Papers Queue"
          heading="LDC 2025–2026 Paper Queue"
          items={queueItems}
          headerRight={deckSwitcher}
          popoverTitle="LDC Exam Strategy"
          popoverLines={[
            'Computer Science & MS Office lead recent Mizoram LDC papers (148 Qs).',
            'Includes 2026 Law & Judicial Dept papers alongside February 2025 MPSC Paper I & II.',
            'Pair objective practice with daily 30 WPM+ typing accuracy drills.',
          ]}
        />
      )}
    </div>
  )
}
