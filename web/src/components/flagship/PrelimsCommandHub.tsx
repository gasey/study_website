import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { getExamStudyTopics, type CollectionDetail, type ExamStudyTopics } from '../../lib/api'
import {
  ExamAccordionGallery,
  MasonryFilterCloud,
  SunburstHeroCard,
  type AccordionSlide,
  type MasonryOption,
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
  { id: 'current-affairs', indexLabel: 'I·A', shortLabel: 'Current Events', title: 'Current Events (Mizoram, National & Intl)', weightLabel: 'Paper I · Merit', description: 'Mizoram, national & international events paired with dated updates.', image: '/images/discover/stats.webp', accent: '#DC2626', gradA: '#dc2626', gradB: '#f97316', subjectId: 'gk-gs', topicId: 'gk-gs:current-affairs', fallbackCount: 220 },
  { id: 'history', indexLabel: 'I·B', shortLabel: 'History', title: 'History of India & National Movement', weightLabel: 'Paper I · Merit', description: 'Ancient, Medieval, Indian National Movement & Art and Culture.', image: '/images/discover/chronicle.webp', accent: '#B45309', gradA: '#b45309', gradB: '#d97706', subjectId: 'gk-gs', topicId: 'gk-gs:indian-history', fallbackCount: 219 },
  { id: 'geography', indexLabel: 'I·C', shortLabel: 'Geography', title: 'Indian & World Geography', weightLabel: 'Paper I · Merit', description: 'Physical, social & economic geography of India and the world.', image: '/images/discover/atlas.webp', accent: '#059669', gradA: '#059669', gradB: '#10b981', subjectId: 'gk-gs', topicId: 'gk-gs:geography', fallbackCount: 209 },
  { id: 'polity', indexLabel: 'I·D', shortLabel: 'Polity', title: 'Indian Polity & Governance', weightLabel: 'Paper I · Merit', description: 'Constitution, political system, Panchayati Raj, public policy & rights.', image: '/images/discover/guides.webp', accent: '#4338CA', gradA: '#4338ca', gradB: '#6366f1', subjectId: 'gk-gs', topicId: 'gk-gs:indian-polity', fallbackCount: 217 },
  { id: 'economy', indexLabel: 'I·E', shortLabel: 'Economy', title: 'Economic & Social Development', weightLabel: 'Paper I · Merit', description: 'Sustainable development, poverty, inclusion, demographics & social schemes.', image: '/images/discover/stats.webp', accent: '#0369A1', gradA: '#0369a1', gradB: '#0284c7', subjectId: 'gk-gs', topicId: 'gk-gs:indian-economy', fallbackCount: 183 },
  { id: 'environment', indexLabel: 'I·F', shortLabel: 'Environment', title: 'Environment, Biodiversity & Climate', weightLabel: 'Paper I · Merit', description: 'Environmental ecology, biodiversity & climate change (general).', image: '/images/discover/atlas.webp', accent: '#15803D', gradA: '#15803d', gradB: '#16a34a', subjectId: 'gk-gs', topicId: 'gk-gs:environment', fallbackCount: 191 },
  { id: 'science', indexLabel: 'I·G', shortLabel: 'General Science', title: 'General Science', weightLabel: 'Paper I · Merit', description: 'Physics, Biology, Chemistry & everyday applied science.', image: '/images/discover/games.webp', accent: '#0A7D8C', gradA: '#0891b2', gradB: '#0f766e', subjectId: 'science', fallbackCount: 215 },
  { id: 'mizoram', indexLabel: 'I·H', shortLabel: 'Mizo Society', title: 'Mizo Society, Culture & Heritage', weightLabel: 'State Edge', description: 'General awareness on Mizo society, culture, heritage & literature.', image: '/images/discover/calendar.webp', accent: '#7C3AED', gradA: '#7c3aed', gradB: '#a855f7', subjectId: 'mizo', fallbackCount: 211 },
]

const PAPER_II_PILLARS: PrelimsPillar[] = [
  { id: 'comprehension', indexLabel: 'II·A', shortLabel: 'Comprehension', title: 'English Language Comprehension', weightLabel: 'Paper II · 33% Gate', description: 'Class X level reading comprehension, inference & vocabulary in context.', image: '/images/discover/guides.webp', accent: '#0A7D8C', gradA: '#0891b2', gradB: '#0f766e', subjectId: 'english', topicId: 'english/comprehension', fallbackCount: 231 },
  { id: 'interpersonal', indexLabel: 'II·B', shortLabel: 'Interpersonal', title: 'Interpersonal & Communication Skills', weightLabel: 'Paper II · 33% Gate', description: 'Communication, conflict resolution & social judgement.', image: '/images/discover/calendar.webp', accent: '#7C3AED', gradA: '#7c3aed', gradB: '#a855f7', subjectId: 'reasoning-and-aptitude', topicId: 'reasoning-and-aptitude/interpersonal-and-communication', fallbackCount: 100 },
  { id: 'verbal-reasoning', indexLabel: 'II·C', shortLabel: 'Logical Reasoning', title: 'Logical Reasoning & Analytical Ability', weightLabel: 'Paper II · 33% Gate', description: 'Syllogisms, blood relations, assertion-reason & analytical puzzles.', image: '/images/discover/atlas.webp', accent: '#4338CA', gradA: '#4338ca', gradB: '#6366f1', subjectId: 'reasoning-and-aptitude', topicId: 'reasoning-and-aptitude/verbal-reasoning', fallbackCount: 393 },
  { id: 'decision-making', indexLabel: 'II·D', shortLabel: 'Decision Making', title: 'Decision Making & Problem Solving', weightLabel: 'Paper II · 33% Gate', description: 'Administrative, ethical & workplace problem-solving scenarios.', image: '/images/discover/chronicle.webp', accent: '#B45309', gradA: '#b45309', gradB: '#d97706', subjectId: 'reasoning-and-aptitude', topicId: 'reasoning-and-aptitude/decision-making-and-problem-solving', fallbackCount: 120 },
  { id: 'mental-ability', indexLabel: 'II·E', shortLabel: 'Mental Ability', title: 'General Mental Ability', weightLabel: 'Paper II · 33% Gate', description: 'Number & letter series, coding-decoding & numerical ability.', image: '/images/discover/stats.webp', accent: '#059669', gradA: '#059669', gradB: '#10b981', subjectId: 'reasoning-and-aptitude', topicId: 'reasoning-and-aptitude/series', fallbackCount: 41 },
  { id: 'numeracy', indexLabel: 'II·F', shortLabel: 'Numeracy & DI', title: 'Basic Numeracy & Data Interpretation', weightLabel: 'Paper II · 33% Gate', description: 'Class X arithmetic, charts, graphs, tables & probability.', image: '/images/discover/games.webp', accent: '#D97706', gradA: '#d97706', gradB: '#ea580c', subjectId: 'mathematics', fallbackCount: 259 },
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
  const [topics, setTopics] = useState<ExamStudyTopics | null>(initialTopics)
  const [selectedPillarId, setSelectedPillarId] = useState<string>('polity')
  const [selectedMode, setSelectedMode] = useState<string>('')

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

  const gsSectionCount = collection.section_list.find((s) => s.path === 'gs')?.questions ?? 793
  const csatSectionCount = collection.section_list.find((s) => s.path === 'aptitude')?.questions ?? 676

  const gsWrongClamped = Math.min(gsWrong, 100 - gsRight)
  const gsScore = Math.max(0, gsRight * 2 - gsWrongClamped * (2 / 3))
  const csatWrongClamped = Math.min(csatWrong, 100 - csatRight)
  const csatScore = Math.max(0, csatRight * 2 - csatWrongClamped * (2 / 3))
  const csatQualified = csatScore >= 66

  const pillars = activePaper === 'gs' ? PAPER_I_PILLARS : PAPER_II_PILLARS

  function switchPaper(next: 'gs' | 'aptitude') {
    setActivePaper(next)
    setSelectedPillarId(next === 'gs' ? 'polity' : 'verbal-reasoning')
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

  const selectedChips = useMemo(
    () => [selectedPillarId, selectedMode].filter(Boolean),
    [selectedPillarId, selectedMode],
  )

  function toggleChip(id: string) {
    if (id.startsWith('mode:')) {
      setSelectedMode((cur) => (cur === id ? '' : id))
      return
    }
    setSelectedPillarId((cur) => (cur === id ? '' : id))
  }

  const activePillar = pillars.find((p) => p.id === selectedPillarId) || null

  const matchedCount = useMemo(() => {
    if (!activePillar) return activePaper === 'gs' ? gsSectionCount : csatSectionCount
    return (
      (activePillar.topicId
        ? topicCountMap.get(activePillar.topicId)
        : topicCountMap.get(activePillar.subjectId)) ?? activePillar.fallbackCount
    )
  }, [activePillar, activePaper, gsSectionCount, csatSectionCount, topicCountMap])

  const customLaunchHref = useMemo(() => {
    const qs = new URLSearchParams({ view: 'browse', section: activePaper })
    if (activePillar) {
      qs.set('subject_id', activePillar.subjectId)
      if (activePillar.topicId) qs.set('topic_id', activePillar.topicId)
    }
    if (selectedMode === 'mode:wrong') qs.set('status', 'wrong')
    else if (selectedMode === 'mode:unseen') qs.set('status', 'unseen')
    return `/exams/combined-prelims?${qs.toString()}#exam-question-browser`
  }, [activePaper, activePillar, selectedMode])

  const paperMockHref =
    activePaper === 'gs'
      ? '/exams/combined-prelims/mock?section=gs&count=100&minutes=120&neg=0.33'
      : '/exams/combined-prelims/mock?section=aptitude&count=100&minutes=120&neg=0.33'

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
            { value: collection.questions ? collection.questions.toLocaleString('en-IN') : '1,469', label: 'Total PYQs' },
            { value: collection.paper_list.length ? String(collection.paper_list.length) : '15', label: 'Papers' },
            { value: answeredCount != null ? answeredCount.toLocaleString('en-IN') : '—', label: 'Attempted' },
          ]}
          primaryCta={{
            label:
              activePaper === 'gs'
                ? 'Paper I GS Mock (100 Qs · −⅓) →'
                : 'Paper II Aptitude Mock (100 Qs · −⅓) →',
            to: paperMockHref,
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
                    <span className="fm-sim-label"><span>Paper II Aptitude Correct (/100)</span><span className="font-mono">{csatRight} right</span></span>
                    <input type="range" min={0} max={100} value={csatRight} onChange={(e) => setCsatRight(Number(e.target.value))} className="fm-sim-range" />
                  </label>
                  <label className="fm-sim-row">
                    <span className="fm-sim-label"><span>Paper II Aptitude Wrong (−0.67m)</span><span className="font-mono text-mypick">{csatWrongClamped}</span></span>
                    <input type="range" min={0} max={Math.max(0, 100 - csatRight)} value={csatWrongClamped} onChange={(e) => setCsatWrong(Number(e.target.value))} className="fm-sim-range" />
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
                  Pair historical MCS Prelims papers with today’s synthesized Current Affairs Edition (DIPR, PIB, AIR News &amp; RBI).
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

      {/* Band 3: Exact Single-Topic Prelims Drill Launcher + Concept Guides */}
      <MasonryFilterCloud
        eyebrow={activePaper === 'gs' ? 'Paper I Focus Launcher' : 'Paper II CSAT Launcher'}
        heading={`Launch a ${activePaper === 'gs' ? 'GS' : 'CSAT'} sprint`}
        description="Pick one topic (or keep all) and optionally filter to unattempted or past mistakes."
        options={masonryOptions}
        selectedIds={selectedChips}
        onToggle={toggleChip}
        onClear={() => {
          setSelectedPillarId('')
          setSelectedMode('')
        }}
        footerSummary={`${matchedCount.toLocaleString('en-IN')} ${activePaper === 'gs' ? 'Paper I GS' : 'Paper II CSAT'} questions matched`}
        actions={
          <div className="flex flex-wrap gap-2">
            <Link to={customLaunchHref} className="inline-flex min-h-10 items-center rounded-pill border border-ink bg-ink px-4 text-xs font-semibold text-paper hover:opacity-90">
              Start Prelims Drill →
            </Link>
            <Link to="/guides" className="inline-flex min-h-10 items-center rounded-pill border border-hairline bg-paper px-3.5 text-xs font-semibold text-ink hover:border-ink">
              Concept Guides →
            </Link>
          </div>
        }
      />
    </div>
  )
}
