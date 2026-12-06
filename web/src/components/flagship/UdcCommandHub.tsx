import { useEffect, useMemo, useState } from 'react'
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

const UDC_PILLARS = [
  {
    id: 'gk-gs',
    indexLabel: 'P1·A',
    shortLabel: 'General Knowledge',
    title: 'Paper I · General Knowledge',
    weightLabel: '50 Qs · 100m',
    description: 'Mizoram GK, current affairs, geography, polity & science — largest objective scoring block.',
    image: '/images/discover/stats.webp',
    accent: '#0A7D8C',
    gradA: '#0891b2',
    gradB: '#0f766e',
  },
  {
    id: 'english',
    indexLabel: 'P1·B',
    shortLabel: 'English + Written',
    title: 'Paper I · English & Written',
    weightLabel: '25 MCQs + 50m Written',
    description: 'Grammar, vocab + descriptive Précis (10m), Essay (20m), and Comprehension (20m).',
    image: '/images/discover/guides.webp',
    accent: '#2563EB',
    gradA: '#2563eb',
    gradB: '#4f46e5',
  },
  {
    id: 'computer-science',
    indexLabel: 'P2·A',
    shortLabel: 'Computer Basics',
    title: 'Paper II · Basic Computer',
    weightLabel: '35 Qs · 70m',
    description: 'MS Office suites, shortcuts, hardware, networking, and OS fundamentals.',
    image: '/images/discover/calendar.webp',
    accent: '#7C3AED',
    gradA: '#7c3aed',
    gradB: '#a855f7',
  },
  {
    id: 'mathematics',
    indexLabel: 'P2·B',
    shortLabel: 'Simple Arithmetic',
    title: 'Paper II · Simple Arithmetic',
    weightLabel: '30 Qs · 60m',
    description: 'Percentages, ratios, profit & loss, time & work, and mensuration drills.',
    image: '/images/discover/games.webp',
    accent: '#D97706',
    gradA: '#d97706',
    gradB: '#ea580c',
  },
  {
    id: 'reasoning-and-aptitude',
    indexLabel: 'P2·C',
    shortLabel: 'Reasoning',
    title: 'Paper II · Reasoning & Logic',
    weightLabel: '35 Qs · 70m',
    description: 'Verbal reasoning, number series, coding-decoding, and analytical sets.',
    image: '/images/discover/atlas.webp',
    accent: '#059669',
    gradA: '#059669',
    gradB: '#10b981',
  },
] as const

export default function UdcCommandHub({
  collection,
  answeredCount,
  initialTopics = null,
}: {
  collection: CollectionDetail
  answeredCount: number | null
  initialTopics?: ExamStudyTopics | null
}) {
  const [topics, setTopics] = useState<ExamStudyTopics | null>(initialTopics)
  const [toolTab, setToolTab] = useState<'sim' | 'written'>('sim')
  const [deckTab, setDeckTab] = useState<'mix' | 'queue'>('mix')
  const [selectedChips, setSelectedChips] = useState<string[]>(['gk-gs', 'computer-science'])

  const [p1Correct, setP1Correct] = useState(55)
  const [p1Wrong, setP1Wrong] = useState(10)
  const [writtenScore, setWrittenScore] = useState(32)
  const [p2Correct, setP2Correct] = useState(72)
  const [p2Wrong, setP2Wrong] = useState(14)

  useEffect(() => {
    if (initialTopics) {
      setTopics(initialTopics)
      return
    }
    let live = true
    getExamStudyTopics('udc')
      .then((res) => { if (live) setTopics(res) })
      .catch(() => {})
    return () => { live = false }
  }, [initialTopics])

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

  const p1WrongClamped = Math.min(p1Wrong, 75 - p1Correct)
  const p2WrongClamped = Math.min(p2Wrong, 100 - p2Correct)
  const p1Net = Math.max(0, p1Correct * 2 - p1WrongClamped * (2 / 3) + writtenScore)
  const p2Net = Math.max(0, p2Correct * 2 - p2WrongClamped * (2 / 3))
  const totalScore = p1Net + p2Net
  const penaltyLost = (p1WrongClamped + p2WrongClamped) * (2 / 3)

  const slides: AccordionSlide[] = useMemo(
    () =>
      UDC_PILLARS.map((p) => {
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
          practiceHref: `/exams/udc?view=practice&subject_id=${encodeURIComponent(p.id)}#exam-question-browser`,
          browseHref: `/exams/udc?view=browse&subject_id=${encodeURIComponent(p.id)}#exam-question-browser`,
        }
      }),
    [subjectMap],
  )

  const masonryOptions: MasonryOption[] = useMemo(
    () => [
      ...UDC_PILLARS.map((p) => ({
        id: p.id,
        label: p.shortLabel,
        count: subjectMap.get(p.id)?.questions,
        subjectId: p.id,
      })),
      { id: 'mizo', label: 'Mizo', count: subjectMap.get('mizo')?.questions, subjectId: 'mizo' },
      { id: 'science', label: 'General Science', count: subjectMap.get('science')?.questions, subjectId: 'science' },
      { id: 'mode:unseen', label: 'Unattempted only', mode: 'unseen' },
      { id: 'mode:wrong', label: 'Past mistakes', mode: 'wrong' },
      { id: 'mode:written', label: 'Written English', mode: 'written' },
    ],
    [subjectMap],
  )

  const selectedSubjectIds = selectedChips.filter((id) => !id.startsWith('mode:'))
  const primarySubject = selectedSubjectIds[0]
  const wantsWritten = selectedChips.includes('mode:written')
  const wantsUnseen = selectedChips.includes('mode:unseen')
  const wantsWrong = selectedChips.includes('mode:wrong')

  const matchedCount = useMemo(() => {
    if (!selectedSubjectIds.length) return collection.questions
    return selectedSubjectIds.reduce((sum, sid) => sum + (subjectMap.get(sid)?.questions || 0), 0)
  }, [selectedSubjectIds, subjectMap, collection.questions])

  const customLaunchHref = useMemo(() => {
    const qs = new URLSearchParams()
    qs.set('view', wantsWritten ? 'browse' : 'practice')
    if (wantsWritten) qs.set('answer_status', 'written')
    else if (primarySubject) qs.set('subject_id', primarySubject)
    if (wantsWrong) qs.set('status', 'wrong')
    else if (wantsUnseen) qs.set('status', 'unseen')
    return `/exams/udc?${qs.toString()}#exam-question-browser`
  }, [primarySubject, wantsWritten, wantsUnseen, wantsWrong])

  const queueItems: QueueItem[] = useMemo(
    () =>
      UDC_PILLARS.map((p) => {
        const count = subjectMap.get(p.id)?.questions ?? 0
        return {
          id: p.id,
          title: p.title,
          subtitle: `${p.weightLabel} · ${count ? `${count.toLocaleString('en-IN')} Qs` : 'Past papers'}`,
          count,
          href: `/exams/udc?view=practice&subject_id=${encodeURIComponent(p.id)}#exam-question-browser`,
          ctaLabel: 'Drill →',
          gradA: p.gradA,
          gradB: p.gradB,
        }
      }),
    [subjectMap],
  )

  const writtenCount = useMemo(
    () => collection.paper_list.reduce((sum, p) => sum + (p.descriptive || 0), 0),
    [collection.paper_list],
  )

  const deckSwitcher = (
    <div className="fm-seg-tabs" role="tablist" aria-label="Study deck mode">
      <button type="button" role="tab" aria-selected={deckTab === 'mix'} className={`fm-seg-tab${deckTab === 'mix' ? ' is-active' : ''}`} onClick={() => setDeckTab('mix')}>
        Quick Mix
      </button>
      <button type="button" role="tab" aria-selected={deckTab === 'queue'} className={`fm-seg-tab${deckTab === 'queue' ? ' is-active' : ''}`} onClick={() => setDeckTab('queue')}>
        Priority Queue
      </button>
    </div>
  )

  return (
    <div className="fm-hub">
      {/* Band 1: Sunburst Hero (background image wash) + 1 Unified UDC Tool Card */}
      <section className="fm-editorial-grid" aria-label="UDC Command Center">
        <SunburstHeroCard
          badge="UDC · 2026 Combined Pattern"
          title="Upper Division Clerk"
          subtitle="2 Papers · 400 Marks (+2 / −⅔). Master Paper I GK & Written English alongside Paper II Computer, Arithmetic & Reasoning."
          accent="#0A7D8C"
          backgroundImage="/images/discover/guides.webp"
          metrics={[
            { value: collection.questions ? collection.questions.toLocaleString('en-IN') : '4,450+', label: 'Past-paper Qs' },
            { value: collection.paper_list.length ? String(collection.paper_list.length) : '54', label: 'Booklets' },
            { value: answeredCount != null ? answeredCount.toLocaleString('en-IN') : '—', label: 'Attempted' },
          ]}
          primaryCta={{ label: 'Start UDC Mock →', to: '/practice?mode=mock&exam=udc' }}
          secondaryCta={{ label: 'Browse Bank', to: '/exams/udc?view=browse' }}
        />

        <article className="fm-card">
          <div className="fm-card-body">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="fm-card-kicker">
                {toolTab === 'sim' ? '400-Mark Simulator (+2 / −⅔)' : 'Paper I Descriptive · 50 Marks'}
              </span>
              <div className="fm-seg-tabs" role="tablist" aria-label="UDC tool">
                <button type="button" role="tab" aria-selected={toolTab === 'sim'} className={`fm-seg-tab${toolTab === 'sim' ? ' is-active' : ''}`} onClick={() => setToolTab('sim')}>
                  Score Sim
                </button>
                <button type="button" role="tab" aria-selected={toolTab === 'written'} className={`fm-seg-tab${toolTab === 'written' ? ' is-active' : ''}`} onClick={() => setToolTab('written')}>
                  Written ({writtenCount})
                </button>
              </div>
            </div>

            {toolTab === 'sim' ? (
              <>
                <div className="space-y-2">
                  <label className="fm-sim-row">
                    <span className="fm-sim-label"><span>Paper I MCQs (/75)</span><span className="font-mono">{p1Correct} right</span></span>
                    <input type="range" min={0} max={75} value={p1Correct} onChange={(e) => setP1Correct(Number(e.target.value))} className="fm-sim-range" />
                  </label>
                  <label className="fm-sim-row">
                    <span className="fm-sim-label"><span>Paper I Written (/50)</span><span className="font-mono">{writtenScore} / 50</span></span>
                    <input type="range" min={0} max={50} value={writtenScore} onChange={(e) => setWrittenScore(Number(e.target.value))} className="fm-sim-range" />
                  </label>
                  <label className="fm-sim-row">
                    <span className="fm-sim-label"><span>Paper II MCQs (/100)</span><span className="font-mono">{p2Correct} right</span></span>
                    <input type="range" min={0} max={100} value={p2Correct} onChange={(e) => setP2Correct(Number(e.target.value))} className="fm-sim-range" />
                  </label>
                  <label className="fm-sim-row">
                    <span className="fm-sim-label"><span>Wrong Guesses (−0.67 each)</span><span className="font-mono text-mypick">−{penaltyLost.toFixed(1)}m</span></span>
                    <input type="range" min={0} max={40} value={p1Wrong + p2Wrong} onChange={(e) => { const t = Number(e.target.value); setP1Wrong(Math.round(t * 0.42)); setP2Wrong(Math.round(t * 0.58)) }} className="fm-sim-range" />
                  </label>
                </div>
                <div className="fm-score-readout mt-auto">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-secondary">Projected Total</div>
                    <strong>{totalScore.toFixed(1)} / 400</strong>
                  </div>
                  <div className="text-right font-mono text-xs text-secondary">
                    <div>P1: {p1Net.toFixed(1)} / 200</div>
                    <div>P2: {p2Net.toFixed(1)} / 200</div>
                  </div>
                </div>
              </>
            ) : (
              <>
                <p className="fm-card-copy">
                  Drill past UDC Paper I descriptive prompts and save private drafts alongside your MCQ prep.
                </p>
                <div className="grid grid-cols-3 gap-2 text-center">
                  {[['10m', 'Précis', '⅓ rule'], ['20m', 'Essay', 'State/India'], ['20m', 'Comp.', 'Passage Q&A']].map(([m, n, tip]) => (
                    <div key={n} className="rounded-xl border border-hairline bg-canvas p-2.5">
                      <div className="font-mono text-sm font-bold text-ink">{m}</div>
                      <div className="text-xs font-bold text-ink">{n}</div>
                      <div className="text-[10.5px] text-secondary">{tip}</div>
                    </div>
                  ))}
                </div>
                <div className="mt-auto flex flex-wrap gap-2 pt-2">
                  <Link to="/exams/udc?view=browse&answer_status=written#exam-question-browser" className="inline-flex min-h-10 items-center rounded-pill border border-ink bg-ink px-4 text-xs font-semibold text-paper hover:opacity-90">
                    Open Written Prompts →
                  </Link>
                  <a href="https://mpsc.mizoram.gov.in/uploads/attachments/2026/05/f74b4d6652a90a741cd5907be6fad00d/syllabus-for-assistant-udc-combined.pdf" target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center rounded-pill border border-hairline bg-paper px-3.5 text-xs font-semibold text-ink hover:border-ink">
                    2026 Syllabus PDF ↗
                  </a>
                </div>
              </>
            )}
          </div>
        </article>
      </section>

      {/* Band 2: Pure-CSS 3D Accordion Pillar Strip (Zero images!) */}
      <ExamAccordionGallery
        eyebrow="Paper I & Paper II Pillars"
        heading="UDC Syllabus Accordion"
        slides={slides}
        rightSlot={<Link to="/exams/udc?view=topics" className="text-xs font-bold text-link underline">Full Syllabus →</Link>}
      />

      {/* Band 3: One Consolidated Drill Builder & Priority Queue Card */}
      {deckTab === 'mix' ? (
        <MasonryFilterCloud
          eyebrow="Custom Study Deck"
          heading="Build a focused UDC drill"
          description="Select subjects or modes to launch right into matching UDC questions."
          options={masonryOptions}
          selectedIds={selectedChips}
          onToggle={(id) => setSelectedChips((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))}
          onClear={() => setSelectedChips([])}
          headerRight={deckSwitcher}
          footerSummary={
            wantsWritten
              ? `${writtenCount} UDC written prompts`
              : `${matchedCount.toLocaleString('en-IN')} UDC questions matched`
          }
          actions={
            <Link to={customLaunchHref} className="inline-flex min-h-10 items-center rounded-pill border border-ink bg-ink px-4 text-xs font-semibold text-paper hover:opacity-90">
              {wantsWritten ? 'Open Written Desk →' : 'Launch UDC Drill →'}
            </Link>
          }
        />
      ) : (
        <StudyQueueDeck
          storageKey="finna.queue.udc.v1"
          eyebrow="Personal Revision Order"
          heading="UDC Study Queue"
          items={queueItems}
          headerRight={deckSwitcher}
          popoverTitle="2026 Combined Assistant / UDC Blueprint"
          popoverLines={[
            'Paper I (200m, 3h): GK 50 Qs (100m) + English 25 Qs (50m) + Written English (50m).',
            'Paper II (200m, 3h): Computer 35 Qs (70m) + Arithmetic 30 Qs (60m) + Reasoning 35 Qs (70m).',
            'Negative marking: −⅔ mark per wrong MCQ; 0 for skipped.',
          ]}
        />
      )}
    </div>
  )
}
