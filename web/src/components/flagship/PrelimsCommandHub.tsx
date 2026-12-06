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

interface PrelimsPillar {
  id: string
  indexLabel: string
  shortLabel: string
  title: string
  weightLabel: string
  description: string
  image: string
  accent: string
  gradA: string
  gradB: string
  subjectId: string
  topicId?: string
  fallbackCount: number
}

const PAPER_I_PILLARS: PrelimsPillar[] = [
  { id: 'history', indexLabel: 'GS·1', shortLabel: 'History & Culture', title: 'Indian History & Art Culture', weightLabel: 'Paper I · Merit', description: 'Ancient, Medieval, National Movement, and Art & Culture PYQs.', image: '/images/discover/chronicle.webp', accent: '#B45309', gradA: '#b45309', gradB: '#d97706', subjectId: 'gk-gs', topicId: 'gk-gs:indian-history', fallbackCount: 219 },
  { id: 'polity', indexLabel: 'GS·2', shortLabel: 'Polity', title: 'Indian Polity & Constitution', weightLabel: 'Paper I · Merit', description: 'Articles, Amendments, Parliament, Sixth Schedule & constitutional bodies.', image: '/images/discover/guides.webp', accent: '#4338CA', gradA: '#4338ca', gradB: '#6366f1', subjectId: 'gk-gs', topicId: 'gk-gs:indian-polity', fallbackCount: 217 },
  { id: 'geography', indexLabel: 'GS·3', shortLabel: 'Geography', title: 'Geography & Environment', weightLabel: 'Paper I · Merit', description: 'Physical geography, drainage, monsoon, biodiversity & climate.', image: '/images/discover/atlas.webp', accent: '#059669', gradA: '#059669', gradB: '#10b981', subjectId: 'gk-gs', topicId: 'gk-gs:geography', fallbackCount: 217 },
  { id: 'science', indexLabel: 'GS·4', shortLabel: 'Science', title: 'Science & Technology', weightLabel: 'Paper I · Merit', description: 'Physics, Biology, Chemistry, space & everyday technology.', image: '/images/discover/games.webp', accent: '#0A7D8C', gradA: '#0891b2', gradB: '#0f766e', subjectId: 'science', fallbackCount: 221 },
  { id: 'current-affairs', indexLabel: 'GS·5', shortLabel: 'Current Affairs', title: 'Current Affairs & Schemes', weightLabel: 'Paper I · Merit', description: 'National & state developments paired with dated updates.', image: '/images/discover/stats.webp', accent: '#DC2626', gradA: '#dc2626', gradB: '#f97316', subjectId: 'gk-gs', topicId: 'gk-gs:current-affairs', fallbackCount: 220 },
  { id: 'mizoram', indexLabel: 'GS·6', shortLabel: 'Mizoram Special', title: 'Mizoram GK & Heritage', weightLabel: 'State Edge', description: 'Mizo history, literature, geography & state institutions.', image: '/images/discover/calendar.webp', accent: '#7C3AED', gradA: '#7c3aed', gradB: '#a855f7', subjectId: 'mizo', fallbackCount: 211 },
]

const PAPER_II_PILLARS: PrelimsPillar[] = [
  { id: 'verbal-reasoning', indexLabel: 'CSAT·1', shortLabel: 'Logical Reasoning', title: 'Logical & Analytical Reasoning', weightLabel: 'Paper II · 33% Gate', description: 'Syllogisms, blood relations, seating & analytical puzzles.', image: '/images/discover/atlas.webp', accent: '#4338CA', gradA: '#4338ca', gradB: '#6366f1', subjectId: 'reasoning-and-aptitude', topicId: 'reasoning-and-aptitude:verbal-reasoning', fallbackCount: 368 },
  { id: 'comprehension', indexLabel: 'CSAT·2', shortLabel: 'Comprehension', title: 'Reading Comprehension', weightLabel: 'Paper II · 33% Gate', description: 'Passage inference, assumptions & main-idea accuracy.', image: '/images/discover/guides.webp', accent: '#0A7D8C', gradA: '#0891b2', gradB: '#0f766e', subjectId: 'english', topicId: 'english:comprehension', fallbackCount: 231 },
  { id: 'numeracy', indexLabel: 'CSAT·3', shortLabel: 'Basic Numeracy', title: 'Arithmetic & Numeracy', weightLabel: 'Paper II · 33% Gate', description: 'Class X percentages, ratios, number system & quick maths.', image: '/images/discover/games.webp', accent: '#D97706', gradA: '#d97706', gradB: '#ea580c', subjectId: 'mathematics', fallbackCount: 203 },
  { id: 'data-interp', indexLabel: 'CSAT·4', shortLabel: 'Data & Series', title: 'Data Interpretation & Series', weightLabel: 'Paper II · 33% Gate', description: 'Charts, tables, graph analysis & number/letter series.', image: '/images/discover/stats.webp', accent: '#059669', gradA: '#059669', gradB: '#10b981', subjectId: 'reasoning-and-aptitude', topicId: 'reasoning-and-aptitude:data-interpretation', fallbackCount: 63 },
  { id: 'decision-making', indexLabel: 'CSAT·5', shortLabel: 'English Usage', title: 'Vocabulary & Communication', weightLabel: 'Paper II · 33% Gate', description: 'Precision vocabulary and administrative communication.', image: '/images/discover/calendar.webp', accent: '#7C3AED', gradA: '#7c3aed', gradB: '#a855f7', subjectId: 'english', topicId: 'english:vocabulary', fallbackCount: 74 },
]

export default function PrelimsCommandHub({
  collection,
  answeredCount,
  initialTopics = null,
}: {
  collection: CollectionDetail
  answeredCount: number | null
  initialTopics?: ExamStudyTopics | null
}) {
  const [activePaper, setActivePaper] = useState<'gs' | 'aptitude'>('gs')
  const [toolTab, setToolTab] = useState<'gate' | 'ca'>('gate')
  const [deckTab, setDeckTab] = useState<'mix' | 'queue'>('mix')
  const [topics, setTopics] = useState<ExamStudyTopics | null>(initialTopics)
  const [selectedChips, setSelectedChips] = useState<string[]>(['polity', 'mizoram', 'current-affairs'])

  const [gsRight, setGsRight] = useState(58)
  const [gsWrong, setGsWrong] = useState(18)
  const [csatRight, setCsatRight] = useState(38)
  const [csatWrong, setCsatWrong] = useState(12)

  useEffect(() => {
    if (initialTopics) {
      setTopics(initialTopics)
      return
    }
    let live = true
    getExamStudyTopics('combined-prelims')
      .then((res) => { if (live) setTopics(res) })
      .catch(() => {})
    return () => { live = false }
  }, [initialTopics])

  const topicCountMap = useMemo(() => {
    const m = new Map<string, number>()
    for (const s of topics?.subjects || []) {
      m.set(s.id, s.questions)
      for (const t of s.topics || []) m.set(t.id, t.questions)
    }
    return m
  }, [topics])

  const gsSectionCount = collection.section_list.find((s) => s.path === 'gs')?.questions ?? 1679
  const csatSectionCount = collection.section_list.find((s) => s.path === 'aptitude')?.questions ?? 1236

  const gsWrongClamped = Math.min(gsWrong, 100 - gsRight)
  const gsScore = Math.max(0, gsRight * 2 - gsWrongClamped * (2 / 3))
  const csatWrongClamped = Math.min(csatWrong, 80 - csatRight)
  const csatScore = Math.max(0, csatRight * 2.5 - csatWrongClamped * (2.5 / 3))
  const csatQualified = csatScore >= 66

  const pillars = activePaper === 'gs' ? PAPER_I_PILLARS : PAPER_II_PILLARS

  function switchPaper(next: 'gs' | 'aptitude') {
    setActivePaper(next)
    setSelectedChips(next === 'gs' ? ['polity', 'mizoram', 'current-affairs'] : ['verbal-reasoning', 'comprehension'])
  }

  const slides: AccordionSlide[] = useMemo(
    () =>
      pillars.map((p) => {
        const count = (p.topicId ? topicCountMap.get(p.topicId) : topicCountMap.get(p.subjectId)) ?? p.fallbackCount
        const qs = new URLSearchParams({ section: activePaper, subject_id: p.subjectId })
        if (p.topicId) qs.set('topic_id', p.topicId)
        return {
          id: p.id,
          indexLabel: p.indexLabel,
          title: p.title,
          shortLabel: p.shortLabel,
          weightLabel: p.weightLabel,
          countLabel: `${count.toLocaleString('en-IN')} Qs`,
          description: p.description,
          image: p.image,
          accent: p.accent,
          subtopics: [activePaper === 'gs' ? 'Paper I · GS' : 'Paper II · CSAT'],
          practiceHref: `/exams/combined-prelims?view=practice&${qs.toString()}#exam-question-browser`,
          browseHref: `/exams/combined-prelims?view=browse&${qs.toString()}#exam-question-browser`,
        }
      }),
    [pillars, topicCountMap, activePaper],
  )

  const masonryOptions: MasonryOption[] = useMemo(
    () => [
      ...pillars.map((p) => ({
        id: p.id,
        label: p.shortLabel,
        count: (p.topicId ? topicCountMap.get(p.topicId) : topicCountMap.get(p.subjectId)) ?? p.fallbackCount,
        subjectId: p.subjectId,
        topicId: p.topicId,
      })),
      { id: 'mode:unseen', label: 'Unattempted only', mode: 'unseen' },
      { id: 'mode:wrong', label: 'Past mistakes', mode: 'wrong' },
    ],
    [pillars, topicCountMap],
  )

  const selectedPillars = pillars.filter((p) => selectedChips.includes(p.id))
  const firstPillar = selectedPillars[0]
  const wantsWrong = selectedChips.includes('mode:wrong')
  const wantsUnseen = selectedChips.includes('mode:unseen')

  const matchedCount = useMemo(() => {
    if (!selectedPillars.length) return activePaper === 'gs' ? gsSectionCount : csatSectionCount
    return selectedPillars.reduce(
      (sum, p) => sum + ((p.topicId ? topicCountMap.get(p.topicId) : topicCountMap.get(p.subjectId)) ?? p.fallbackCount),
      0,
    )
  }, [selectedPillars, activePaper, gsSectionCount, csatSectionCount, topicCountMap])

  const customLaunchHref = useMemo(() => {
    const qs = new URLSearchParams({ view: 'practice', section: activePaper })
    if (firstPillar) {
      qs.set('subject_id', firstPillar.subjectId)
      if (firstPillar.topicId) qs.set('topic_id', firstPillar.topicId)
    }
    if (wantsWrong) qs.set('status', 'wrong')
    else if (wantsUnseen) qs.set('status', 'unseen')
    return `/exams/combined-prelims?${qs.toString()}#exam-question-browser`
  }, [activePaper, firstPillar, wantsWrong, wantsUnseen])

  const queueItems: QueueItem[] = useMemo(
    () =>
      pillars.map((p) => {
        const count = (p.topicId ? topicCountMap.get(p.topicId) : topicCountMap.get(p.subjectId)) ?? p.fallbackCount
        const qs = new URLSearchParams({ view: 'practice', section: activePaper, subject_id: p.subjectId })
        if (p.topicId) qs.set('topic_id', p.topicId)
        return {
          id: p.id,
          title: p.title,
          subtitle: `${p.weightLabel} · ${count.toLocaleString('en-IN')} PYQs`,
          count,
          href: `/exams/combined-prelims?${qs.toString()}#exam-question-browser`,
          ctaLabel: 'Drill →',
          gradA: p.gradA,
          gradB: p.gradB,
        }
      }),
    [pillars, topicCountMap, activePaper],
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
      {/* Band 1: Sunburst Hero (with inline Paper I / II switch & subtle background image wash) + 1 Unified Tool Card */}
      <section className="fm-editorial-grid" aria-label="MCS Prelims Command Center">
        <SunburstHeroCard
          badge={activePaper === 'gs' ? 'Paper I · Merit (200m)' : 'Paper II · CSAT 33% Gate'}
          title="MCS Prelims"
          subtitle={
            activePaper === 'gs'
              ? 'High-yield GS PYQs across History, Polity, Geography, Science, Current Affairs & Mizoram Special.'
              : 'Clear the mandatory 66/200 (33%) CSAT qualifying gate with Comprehension & Logical Reasoning.'
          }
          accent={activePaper === 'gs' ? '#4338CA' : '#0A7D8C'}
          backgroundImage="/images/discover/stats.webp"
          topSlot={
            <div className="inline-flex rounded-full bg-white/10 p-0.5 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => switchPaper('gs')}
                className={`rounded-full px-2.5 py-1 transition ${activePaper === 'gs' ? 'bg-white text-slate-900' : 'text-slate-200 hover:text-white'}`}
              >
                Paper I GS
              </button>
              <button
                type="button"
                onClick={() => switchPaper('aptitude')}
                className={`rounded-full px-2.5 py-1 transition ${activePaper === 'aptitude' ? 'bg-white text-slate-900' : 'text-slate-200 hover:text-white'}`}
              >
                Paper II CSAT
              </button>
            </div>
          }
          metrics={[
            { value: collection.questions ? collection.questions.toLocaleString('en-IN') : '2,915+', label: 'Total PYQs' },
            { value: collection.paper_list.length ? String(collection.paper_list.length) : '30', label: 'Booklets' },
            { value: answeredCount != null ? answeredCount.toLocaleString('en-IN') : '—', label: 'Attempted' },
          ]}
          primaryCta={{
            label: activePaper === 'gs' ? 'Start Prelims Mock →' : 'Start CSAT Drill →',
            to: activePaper === 'gs'
              ? '/practice?mode=mock&exam=combined-prelims'
              : '/exams/combined-prelims?view=practice&section=aptitude#exam-question-browser',
          }}
          secondaryCta={{
            label: activePaper === 'gs' ? 'Browse Paper I' : 'Browse Paper II',
            to: `/exams/combined-prelims?view=browse&section=${activePaper}`,
          }}
        />

        <article className="fm-card">
          <div className="fm-card-body">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="fm-card-kicker">
                {toolTab === 'gate' ? 'Cutoff & 33% Gate (−⅓)' : 'Daily CA & Booklets'}
              </span>
              <div className="fm-seg-tabs" role="tablist" aria-label="Prelims tool">
                <button type="button" role="tab" aria-selected={toolTab === 'gate'} className={`fm-seg-tab${toolTab === 'gate' ? ' is-active' : ''}`} onClick={() => setToolTab('gate')}>
                  Cutoff Gate
                </button>
                <button type="button" role="tab" aria-selected={toolTab === 'ca'} className={`fm-seg-tab${toolTab === 'ca' ? ' is-active' : ''}`} onClick={() => setToolTab('ca')}>
                  Daily CA
                </button>
              </div>
            </div>

            {toolTab === 'gate' ? (
              <>
                <div className="space-y-2">
                  <label className="fm-sim-row">
                    <span className="fm-sim-label"><span>Paper I GS Correct (/100)</span><span className="font-mono">{gsRight} right · {gsWrongClamped} wrong</span></span>
                    <input type="range" min={0} max={100} value={gsRight} onChange={(e) => setGsRight(Number(e.target.value))} className="fm-sim-range" />
                  </label>
                  <label className="fm-sim-row">
                    <span className="fm-sim-label"><span>Paper I GS Wrong (−0.67m)</span><span className="font-mono text-mypick">{gsWrongClamped}</span></span>
                    <input type="range" min={0} max={Math.max(0, 100 - gsRight)} value={gsWrongClamped} onChange={(e) => setGsWrong(Number(e.target.value))} className="fm-sim-range" />
                  </label>
                  <label className="fm-sim-row">
                    <span className="fm-sim-label"><span>Paper II CSAT Correct (/80)</span><span className="font-mono">{csatRight} right</span></span>
                    <input type="range" min={0} max={80} value={csatRight} onChange={(e) => setCsatRight(Number(e.target.value))} className="fm-sim-range" />
                  </label>
                  <label className="fm-sim-row">
                    <span className="fm-sim-label"><span>Paper II CSAT Wrong (−0.83m)</span><span className="font-mono text-mypick">{csatWrongClamped}</span></span>
                    <input type="range" min={0} max={Math.max(0, 80 - csatRight)} value={csatWrongClamped} onChange={(e) => setCsatWrong(Number(e.target.value))} className="fm-sim-range" />
                  </label>
                </div>
                <div className="fm-score-readout mt-auto">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-secondary">Paper I Merit</div>
                    <strong>{gsScore.toFixed(1)} / 200</strong>
                  </div>
                  <div className="text-right">
                    <span className={`fm-gate-pill ${csatQualified ? 'is-pass' : 'is-fail'}`}>
                      {csatQualified ? `✓ CSAT ${csatScore.toFixed(0)}/200` : `✕ CSAT ${csatScore.toFixed(0)} (<66)`}
                    </span>
                  </div>
                </div>
              </>
            ) : (
              <>
                <p className="fm-card-copy">
                  Pair historical CSP papers with today’s synthesized Current Affairs Edition (DIPR, PIB, AIR News &amp; RBI).
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <Link to="/daily-brief" className="rounded-xl border border-hairline bg-canvas p-3 transition hover:border-ink">
                    <div className="font-mono text-[10.5px] font-bold uppercase text-exams-dark">Today &amp; Archive</div>
                    <div className="mt-0.5 text-sm font-bold text-ink">Daily CA Edition →</div>
                  </Link>
                  <Link to="/subjects/current-affairs" className="rounded-xl border border-hairline bg-canvas p-3 transition hover:border-ink">
                    <div className="font-mono text-[10.5px] font-bold uppercase text-correct-dark">Volume VI</div>
                    <div className="mt-0.5 text-sm font-bold text-ink">Then vs Now CA →</div>
                  </Link>
                </div>
                <div className="mt-auto flex flex-wrap gap-2 pt-2">
                  <Link to={`/exams/combined-prelims?view=papers&section=${activePaper}`} className="inline-flex min-h-10 items-center rounded-pill border border-ink bg-ink px-4 text-xs font-semibold text-paper hover:opacity-90">
                    {activePaper === 'gs' ? 'Paper I Booklets →' : 'Paper II Booklets →'}
                  </Link>
                </div>
              </>
            )}
          </div>
        </article>
      </section>

      {/* Band 2: Pure-CSS 3D Accordion Pillar Strip (Zero images!) */}
      <ExamAccordionGallery
        eyebrow={activePaper === 'gs' ? 'Paper I · GS Pillars' : 'Paper II · CSAT Pillars'}
        heading={activePaper === 'gs' ? 'MCS Prelims GS Accordion' : 'MCS Prelims CSAT Accordion'}
        slides={slides}
        rightSlot={
          <button type="button" onClick={() => switchPaper(activePaper === 'gs' ? 'aptitude' : 'gs')} className="fm-queue-btn">
            Switch to {activePaper === 'gs' ? 'Paper II CSAT' : 'Paper I GS'} ⇄
          </button>
        }
      />

      {/* Band 3: One Consolidated Drill Builder & Priority Queue Card */}
      {deckTab === 'mix' ? (
        <MasonryFilterCloud
          eyebrow={activePaper === 'gs' ? 'Paper I Custom Mix' : 'Paper II CSAT Mix'}
          heading={`Build a ${activePaper === 'gs' ? 'GS' : 'CSAT'} focus drill`}
          description="Toggle high-yield syllabus blocks to launch a targeted Prelims sprint."
          options={masonryOptions}
          selectedIds={selectedChips}
          onToggle={(id) => setSelectedChips((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))}
          onClear={() => setSelectedChips([])}
          headerRight={deckSwitcher}
          footerSummary={`${matchedCount.toLocaleString('en-IN')} ${activePaper === 'gs' ? 'Paper I GS' : 'Paper II CSAT'} questions matched`}
          actions={
            <Link to={customLaunchHref} className="inline-flex min-h-10 items-center rounded-pill border border-ink bg-ink px-4 text-xs font-semibold text-paper hover:opacity-90">
              Launch Prelims Drill →
            </Link>
          }
        />
      ) : (
        <StudyQueueDeck
          key={activePaper}
          storageKey={`finna.queue.prelims.${activePaper}.v1`}
          eyebrow="Priority Revision Queue"
          heading={activePaper === 'gs' ? 'Paper I GS Queue' : 'Paper II CSAT Queue'}
          items={queueItems}
          headerRight={deckSwitcher}
          popoverTitle="MCS Prelims Blueprint"
          popoverLines={[
            'Paper I (GS · 200m): Merit-deciding paper covering History, Polity, Geography, Science, CA & Mizoram.',
            'Paper II (CSAT · 200m): Qualifying gate requiring 33% (66/200) for Paper I evaluation.',
            'Negative marking (−⅓) applies to wrong answers.',
          ]}
        />
      )}
    </div>
  )
}
