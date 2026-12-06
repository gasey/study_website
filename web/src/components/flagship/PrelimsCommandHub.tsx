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
  {
    id: 'history',
    indexLabel: 'GS·1',
    shortLabel: 'History & Culture',
    title: 'Indian History & Art Culture',
    weightLabel: 'Paper I · Merit',
    description: 'Ancient, Medieval, Modern National Movement, and Art & Culture recurring across MCS Prelims GS.',
    image: '/images/discover/chronicle.jpg',
    accent: '#B45309',
    gradA: '#b45309',
    gradB: '#d97706',
    subjectId: 'gk-gs',
    topicId: 'gk-gs:indian-history',
    fallbackCount: 219,
  },
  {
    id: 'polity',
    indexLabel: 'GS·2',
    shortLabel: 'Polity & Governance',
    title: 'Indian Polity & Constitution',
    weightLabel: 'Paper I · Merit',
    description: 'Articles, Amendments, Parliament, Sixth Schedule, Panchayati Raj, and constitutional bodies.',
    image: '/images/discover/guides.jpg',
    accent: '#4338CA',
    gradA: '#4338ca',
    gradB: '#6366f1',
    subjectId: 'gk-gs',
    topicId: 'gk-gs:indian-polity',
    fallbackCount: 217,
  },
  {
    id: 'geography',
    indexLabel: 'GS·3',
    shortLabel: 'Geography & Env.',
    title: 'Geography & Environment',
    weightLabel: 'Paper I · Merit',
    description: 'Physical geography, Indian drainage, monsoon, biodiversity, protected areas, and climate treaties.',
    image: '/images/discover/atlas.jpg',
    accent: '#059669',
    gradA: '#059669',
    gradB: '#10b981',
    subjectId: 'gk-gs',
    topicId: 'gk-gs:geography',
    fallbackCount: 217,
  },
  {
    id: 'science',
    indexLabel: 'GS·4',
    shortLabel: 'General Science',
    title: 'Science & Technology',
    weightLabel: 'Paper I · Merit',
    description: 'Physics, Biology, Chemistry, everyday tech, space missions, and public health concepts.',
    image: '/images/discover/games.jpg',
    accent: '#0A7D8C',
    gradA: '#0891b2',
    gradB: '#0f766e',
    subjectId: 'science',
    fallbackCount: 221,
  },
  {
    id: 'current-affairs',
    indexLabel: 'GS·5',
    shortLabel: 'Current Affairs',
    title: 'Current Affairs & Schemes',
    weightLabel: 'Paper I · Merit',
    description: 'National & international developments paired with dated context and Then-vs-Now updates.',
    image: '/images/discover/stats.jpg',
    accent: '#DC2626',
    gradA: '#dc2626',
    gradB: '#f97316',
    subjectId: 'gk-gs',
    topicId: 'gk-gs:current-affairs',
    fallbackCount: 220,
  },
  {
    id: 'mizoram',
    indexLabel: 'GS·6',
    shortLabel: 'Mizoram Special',
    title: 'Mizoram GK & Heritage',
    weightLabel: 'State Edge · Merit',
    description: 'Mizo history, literature, geography, state institutions, and district facts — your decisive local edge.',
    image: '/images/discover/calendar.jpg',
    accent: '#7C3AED',
    gradA: '#7c3aed',
    gradB: '#a855f7',
    subjectId: 'mizo',
    fallbackCount: 211,
  },
]

const PAPER_II_PILLARS: PrelimsPillar[] = [
  {
    id: 'verbal-reasoning',
    indexLabel: 'CSAT·1',
    shortLabel: 'Logical Reasoning',
    title: 'Logical & Analytical Reasoning',
    weightLabel: 'Paper II · 33% Gate',
    description: 'Syllogisms, blood relations, seating, inference, and analytical puzzles — largest CSAT block.',
    image: '/images/discover/atlas.jpg',
    accent: '#4338CA',
    gradA: '#4338ca',
    gradB: '#6366f1',
    subjectId: 'reasoning-and-aptitude',
    topicId: 'reasoning-and-aptitude:verbal-reasoning',
    fallbackCount: 368,
  },
  {
    id: 'comprehension',
    indexLabel: 'CSAT·2',
    shortLabel: 'Comprehension',
    title: 'Reading Comprehension',
    weightLabel: 'Paper II · 33% Gate',
    description: 'Passage-based inference, assumptions, and main-idea questions that reliably secure 66+ marks.',
    image: '/images/discover/guides.jpg',
    accent: '#0A7D8C',
    gradA: '#0891b2',
    gradB: '#0f766e',
    subjectId: 'english',
    topicId: 'english:comprehension',
    fallbackCount: 231,
  },
  {
    id: 'numeracy',
    indexLabel: 'CSAT·3',
    shortLabel: 'Basic Numeracy',
    title: 'Arithmetic & Quantitative Numeracy',
    weightLabel: 'Paper II · 33% Gate',
    description: 'Class X level percentages, ratios, number system, permutations, and quick quantitative drills.',
    image: '/images/discover/games.jpg',
    accent: '#D97706',
    gradA: '#d97706',
    gradB: '#ea580c',
    subjectId: 'mathematics',
    fallbackCount: 203,
  },
  {
    id: 'data-interp',
    indexLabel: 'CSAT·4',
    shortLabel: 'Data & Series',
    title: 'Data Interpretation & Series',
    weightLabel: 'Paper II · 33% Gate',
    description: 'Charts, tables, graph analysis, and number/letter series for fast CSAT scoring.',
    image: '/images/discover/stats.jpg',
    accent: '#059669',
    gradA: '#059669',
    gradB: '#10b981',
    subjectId: 'reasoning-and-aptitude',
    topicId: 'reasoning-and-aptitude:data-interpretation',
    fallbackCount: 63,
  },
  {
    id: 'decision-making',
    indexLabel: 'CSAT·5',
    shortLabel: 'English Usage',
    title: 'Vocabulary & Interpersonal English',
    weightLabel: 'Paper II · 33% Gate',
    description: 'Precision vocabulary, communication clarity, and administrative decision-making contexts.',
    image: '/images/discover/calendar.jpg',
    accent: '#7C3AED',
    gradA: '#7c3aed',
    gradB: '#a855f7',
    subjectId: 'english',
    topicId: 'english:vocabulary',
    fallbackCount: 74,
  },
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
  const [topics, setTopics] = useState<ExamStudyTopics | null>(initialTopics)
  const [selectedChips, setSelectedChips] = useState<string[]>(['polity', 'mizoram', 'current-affairs'])

  // Dedicated MCS Prelims Function #1: Paper I Merit + Paper II 33% CSAT Qualifying Gate Simulator
  const [gsRight, setGsRight] = useState(58)
  const [gsWrong, setGsWrong] = useState(18)
  const [csatRight, setCsatRight] = useState(38) // out of 80 Qs (2.5m each) or 100 Qs (2m each) -> model /200 scale
  const [csatWrong, setCsatWrong] = useState(12)

  useEffect(() => {
    if (initialTopics) {
      setTopics(initialTopics)
      return
    }
    let live = true
    getExamStudyTopics('combined-prelims')
      .then((res) => {
        if (live) setTopics(res)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [initialTopics])

  const topicCountMap = useMemo(() => {
    const m = new Map<string, number>()
    for (const s of topics?.subjects || []) {
      m.set(s.id, s.questions)
      for (const t of s.topics || []) {
        m.set(t.id, t.questions)
      }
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
          subtopics: [activePaper === 'gs' ? 'Paper I · GS' : 'Paper II · CSAT', p.weightLabel],
          practiceHref: `/exams/combined-prelims?view=practice&${qs.toString()}#exam-question-browser`,
          browseHref: `/exams/combined-prelims?view=browse&${qs.toString()}#exam-question-browser`,
        }
      }),
    [pillars, topicCountMap, activePaper],
  )

  const masonryOptions: MasonryOption[] = useMemo(() => {
    const pillarChips: MasonryOption[] = pillars.map((p) => ({
      id: p.id,
      label: p.shortLabel,
      count: (p.topicId ? topicCountMap.get(p.topicId) : topicCountMap.get(p.subjectId)) ?? p.fallbackCount,
      subjectId: p.subjectId,
      topicId: p.topicId,
    }))
    return [
      ...pillarChips,
      { id: 'mode:unseen', label: 'Unattempted only', mode: 'unseen' },
      { id: 'mode:wrong', label: 'Past mistakes', mode: 'wrong' },
    ]
  }, [pillars, topicCountMap])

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

  return (
    <div className="fm-hub">
      {/* Dedicated Function #0: Dual-Paper Command Switcher (Merit vs 33% CSAT Qualifying Gate) */}
      <div className="fm-paper-switcher" role="tablist" aria-label="Choose MCS Preliminary Paper">
        <button
          type="button"
          role="tab"
          aria-selected={activePaper === 'gs'}
          onClick={() => switchPaper('gs')}
          className={`fm-paper-tab${activePaper === 'gs' ? ' is-active' : ''}`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="fm-card-kicker">Paper I · Merit Ranking</span>
            <span className="rounded-pill bg-ink/10 px-2 py-0.5 font-mono text-[11px] font-bold text-ink">
              {gsSectionCount.toLocaleString('en-IN')} Qs
            </span>
          </div>
          <div className="mt-1 font-display text-lg font-semibold text-ink">General Studies (200 Marks)</div>
          <p className="mt-0.5 text-xs text-secondary">
            History, Polity, Geography, Economy, Science, Current Affairs & Mizoram Special. Determines Prelims cutoff.
          </p>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activePaper === 'aptitude'}
          onClick={() => switchPaper('aptitude')}
          className={`fm-paper-tab${activePaper === 'aptitude' ? ' is-active' : ''}`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="fm-card-kicker">Paper II · 33% Qualifying Gate</span>
            <span className="rounded-pill bg-ink/10 px-2 py-0.5 font-mono text-[11px] font-bold text-ink">
              {csatSectionCount.toLocaleString('en-IN')} Qs
            </span>
          </div>
          <div className="mt-1 font-display text-lg font-semibold text-ink">Aptitude Tests / CSAT (66/200 Pass)</div>
          <p className="mt-0.5 text-xs text-secondary">
            Reading Comprehension, Logical Reasoning, Data Interpretation & Numeracy. Must clear 33% for Paper I evaluation.
          </p>
        </button>
      </div>

      {/* 1. Editorial Hero-as-First-Card Grid (Sunburst Identity + Cutoff & CSAT Gate Simulator + Paper Archive Launch) */}
      <section className="fm-editorial-grid" aria-label="MCS Prelims Command Center">
        <SunburstHeroCard
          badge={activePaper === 'gs' ? 'MCS Prelims · Paper I Merit' : 'MCS Prelims · Paper II CSAT'}
          title="Mizoram Civil Services Prelims"
          subtitle={
            activePaper === 'gs'
              ? 'High-yield General Studies PYQ command deck. Balance national GS breadth with Mizoram Special & Daily Current Affairs.'
              : 'Secure your 33% CSAT qualifying buffer (66/200) early with Comprehension & Logical Reasoning speed drills.'
          }
          accent={activePaper === 'gs' ? '#4338CA' : '#0A7D8C'}
          metrics={[
            { value: collection.questions ? collection.questions.toLocaleString('en-IN') : '2,915+', label: 'Total PYQs' },
            { value: collection.paper_list.length ? String(collection.paper_list.length) : '30', label: 'Past booklets' },
            { value: answeredCount != null ? answeredCount.toLocaleString('en-IN') : '—', label: 'Attempted' },
          ]}
          primaryCta={{
            label: activePaper === 'gs' ? 'Start Prelims Mock →' : 'Start CSAT Practice →',
            to: activePaper === 'gs'
              ? '/practice?mode=mock&exam=combined-prelims'
              : '/exams/combined-prelims?view=practice&section=aptitude#exam-question-browser',
          }}
          secondaryCta={{
            label: activePaper === 'gs' ? 'Browse Paper I' : 'Browse Paper II',
            to: `/exams/combined-prelims?view=browse&section=${activePaper}`,
          }}
        />

        {/* Dedicated Function #1: Cutoff & 33% CSAT Qualifying Gate Simulator */}
        <article className="fm-card">
          <div className="fm-card-body">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="fm-card-kicker">Interactive Gate · −⅓ Negative</span>
                <h3 className="fm-card-title mt-0.5">Cutoff &amp; CSAT 33% Simulator</h3>
              </div>
              <span className={`fm-gate-pill ${csatQualified ? 'is-pass' : 'is-fail'}`}>
                {csatQualified ? '✓ CSAT Cleared' : '✕ Below 33%'}
              </span>
            </div>

            <div className="space-y-2.5">
              <label className="fm-sim-row">
                <span className="fm-sim-label">
                  <span>Paper I GS Correct (/100 · +2m)</span>
                  <span className="font-mono">{gsRight} right · {gsWrongClamped} wrong</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={gsRight}
                  onChange={(e) => setGsRight(Number(e.target.value))}
                  className="fm-sim-range"
                />
              </label>

              <label className="fm-sim-row">
                <span className="fm-sim-label">
                  <span>Paper I GS Wrong (−0.67m)</span>
                  <span className="font-mono text-mypick">{gsWrongClamped} wrong</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, 100 - gsRight)}
                  value={gsWrongClamped}
                  onChange={(e) => setGsWrong(Number(e.target.value))}
                  className="fm-sim-range"
                />
              </label>

              <label className="fm-sim-row">
                <span className="fm-sim-label">
                  <span>Paper II CSAT Correct (/80 · +2.5m)</span>
                  <span className="font-mono">{csatRight} right · {csatWrongClamped} wrong</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={80}
                  value={csatRight}
                  onChange={(e) => setCsatRight(Number(e.target.value))}
                  className="fm-sim-range"
                />
              </label>

              <label className="fm-sim-row">
                <span className="fm-sim-label">
                  <span>Paper II CSAT Wrong (−0.83m)</span>
                  <span className="font-mono text-mypick">{csatWrongClamped} wrong</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, 80 - csatRight)}
                  value={csatWrongClamped}
                  onChange={(e) => setCsatWrong(Number(e.target.value))}
                  className="fm-sim-range"
                />
              </label>
            </div>

            <div className="fm-score-readout">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-secondary">
                  Paper I Merit Score
                </div>
                <strong>{gsScore.toFixed(1)} / 200</strong>
              </div>
              <div className="text-right font-mono text-xs">
                <div className="font-bold text-ink">CSAT: {csatScore.toFixed(1)} / 200</div>
                <div className="text-secondary">Gate: 66.0 (33%)</div>
              </div>
            </div>
          </div>
        </article>

        {/* Dedicated Function #2: Current Affairs + Year-wise Booklet Quick Jump */}
        <article className="fm-card">
          <div className="fm-card-body">
            <div>
              <span className="fm-card-kicker">Prelims Edge · Live Intelligence</span>
              <h3 className="fm-card-title mt-1">Daily CA &amp; Past Booklets</h3>
              <p className="fm-card-copy mt-1">
                Pair historical CSP booklets with today’s synthesized Current Affairs Edition (Mizoram DIPR, PIB, AIR News &amp; RBI).
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <Link
                to="/daily-brief"
                className="rounded-xl border border-hairline bg-canvas p-3 text-left transition hover:border-ink"
              >
                <div className="font-mono text-[10.5px] font-bold uppercase text-exams-dark">Updated Daily</div>
                <div className="mt-0.5 text-sm font-bold text-ink">Daily CA Edition →</div>
                <div className="mt-0.5 text-[11px] text-secondary">Today &amp; Past Dates</div>
              </Link>
              <Link
                to="/subjects/current-affairs"
                className="rounded-xl border border-hairline bg-canvas p-3 text-left transition hover:border-ink"
              >
                <div className="font-mono text-[10.5px] font-bold uppercase text-correct-dark">Volume VI</div>
                <div className="mt-0.5 text-sm font-bold text-ink">Then vs Now CA →</div>
                <div className="mt-0.5 text-[11px] text-secondary">Updated PYQ facts</div>
              </Link>
            </div>

            <div className="mt-auto flex flex-wrap gap-2 pt-2">
              <Link
                to={`/exams/combined-prelims?view=papers&section=${activePaper}`}
                className="inline-flex min-h-10 items-center rounded-pill border border-ink bg-ink px-4 text-xs font-semibold text-paper hover:opacity-90"
              >
                {activePaper === 'gs' ? 'Paper I Booklets →' : 'Paper II Booklets →'}
              </Link>
              <Link
                to="/exams/combined-prelims?view=topics"
                className="inline-flex min-h-10 items-center rounded-pill border border-hairline bg-paper px-3.5 text-xs font-semibold text-ink hover:border-ink"
              >
                Syllabus Map
              </Link>
            </div>
          </div>
        </article>
      </section>

      {/* 2. Adaptive 3D Perspective Accordion Gallery (Paper I GS or Paper II CSAT) */}
      <ExamAccordionGallery
        eyebrow={activePaper === 'gs' ? 'Paper I · General Studies Pillars' : 'Paper II · CSAT Qualifying Pillars'}
        heading={activePaper === 'gs' ? 'MCS Prelims GS High-Yield Gallery' : 'MCS Prelims CSAT Skill Gallery'}
        slides={slides}
        rightSlot={
          <button
            type="button"
            onClick={() => switchPaper(activePaper === 'gs' ? 'aptitude' : 'gs')}
            className="fm-queue-btn"
          >
            Switch to {activePaper === 'gs' ? 'Paper II CSAT' : 'Paper I GS'} ⇄
          </button>
        }
      />

      {/* 3. Masonry High-Yield Builder + View-Transition Prelims Study Queue */}
      <div className="fm-dual-grid">
        <MasonryFilterCloud
          eyebrow={activePaper === 'gs' ? 'Paper I Drill Mix' : 'Paper II CSAT Mix'}
          heading={`Build your ${activePaper === 'gs' ? 'GS' : 'CSAT'} focus set`}
          description="Toggle high-yield syllabus blocks to focus your next practice sprint without leaving the hub."
          options={masonryOptions}
          selectedIds={selectedChips}
          onToggle={(id) =>
            setSelectedChips((prev) =>
              prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
            )
          }
          onClear={() => setSelectedChips([])}
          footerSummary={`${matchedCount.toLocaleString('en-IN')} ${activePaper === 'gs' ? 'Paper I GS' : 'Paper II CSAT'} questions matched`}
          actions={
            <>
              <Link
                to={customLaunchHref}
                className="inline-flex min-h-10 items-center rounded-pill border border-ink bg-ink px-4 text-xs font-semibold text-paper hover:opacity-90"
              >
                Launch Prelims Drill →
              </Link>
              <Link
                to={`/practice?mode=mock&exam=combined-prelims`}
                className="inline-flex min-h-10 items-center rounded-pill border border-hairline bg-paper px-3.5 text-xs font-semibold text-ink hover:border-ink"
              >
                Full Mock
              </Link>
            </>
          }
        />

        <StudyQueueDeck
          key={activePaper}
          storageKey={`finna.queue.prelims.${activePaper}.v1`}
          eyebrow="Priority Revision Queue"
          heading={activePaper === 'gs' ? 'Paper I GS Queue' : 'Paper II CSAT Queue'}
          items={queueItems}
          popoverTitle="MCS Prelims Dual-Paper Blueprint"
          popoverLines={[
            'Paper I (GS · 200 Marks): Merit-deciding paper covering Polity, History, Geography, Science, Current Affairs, and Mizoram Special.',
            'Paper II (CSAT · 200 Marks): Qualifying paper requiring at least 33% (66/200) to qualify for Paper I evaluation.',
            'Negative marking applies (−⅓ per wrong answer) — test your attempt strategy in the Cutoff Simulator above.',
            'Switch between Paper I and Paper II at the top; each paper saves its own custom queue order.',
          ]}
        />
      </div>
    </div>
  )
}
