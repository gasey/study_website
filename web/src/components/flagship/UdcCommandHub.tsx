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
    weightLabel: '50 Qs · 100 Marks',
    description:
      'Mizoram current affairs, static GK, geography, polity, and science — the largest objective scoring block in UDC Paper I.',
    image: '/images/discover/stats.jpg',
    accent: '#0A7D8C',
    gradA: '#0891b2',
    gradB: '#0f766e',
  },
  {
    id: 'english',
    indexLabel: 'P1·B',
    shortLabel: 'English + Written',
    title: 'Paper I · General English & Written',
    weightLabel: '25 MCQs (50m) + Written (50m)',
    description:
      'Grammar, vocabulary, sentence correction, plus Paper I descriptive writing: Précis (10m), Essay (20m), and Comprehension (20m).',
    image: '/images/discover/guides.jpg',
    accent: '#2563EB',
    gradA: '#2563eb',
    gradB: '#4f46e5',
  },
  {
    id: 'computer-science',
    indexLabel: 'P2·A',
    shortLabel: 'Computer Basics',
    title: 'Paper II · Basic Computer Knowledge',
    weightLabel: '35 Qs · 70 Marks',
    description:
      'Hardware, MS Office suites, networking, shortcuts, and OS fundamentals — high-accuracy marks in Paper II.',
    image: '/images/discover/calendar.jpg',
    accent: '#7C3AED',
    gradA: '#7c3aed',
    gradB: '#a855f7',
  },
  {
    id: 'mathematics',
    indexLabel: 'P2·B',
    shortLabel: 'Simple Arithmetic',
    title: 'Paper II · Simple Arithmetic',
    weightLabel: '30 Qs · 60 Marks',
    description:
      'Percentages, ratio, profit & loss, time & work, mensuration, and speed-calculation drills from past UDC papers.',
    image: '/images/discover/games.jpg',
    accent: '#D97706',
    gradA: '#d97706',
    gradB: '#ea580c',
  },
  {
    id: 'reasoning-and-aptitude',
    indexLabel: 'P2·C',
    shortLabel: 'Reasoning & Logic',
    title: 'Paper II · General Intelligence & Reasoning',
    weightLabel: '35 Qs · 70 Marks',
    description:
      'Verbal reasoning, number series, coding-decoding, syllogisms, and analytical data sets worth 70 marks.',
    image: '/images/discover/atlas.jpg',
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
  const [selectedChips, setSelectedChips] = useState<string[]>(['gk-gs', 'computer-science'])

  // 2026 Combined Assistant / UDC Score & Negative Marking Simulator (+2 / -0.67)
  const [p1Correct, setP1Correct] = useState(55) // out of 75 MCQs
  const [p1Wrong, setP1Wrong] = useState(10)
  const [writtenScore, setWrittenScore] = useState(32) // out of 50
  const [p2Correct, setP2Correct] = useState(72) // out of 100 MCQs
  const [p2Wrong, setP2Wrong] = useState(14)

  useEffect(() => {
    if (initialTopics) {
      setTopics(initialTopics)
      return
    }
    let live = true
    getExamStudyTopics('udc')
      .then((res) => {
        if (live) setTopics(res)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [initialTopics])

  const subjectMap = useMemo(() => {
    const m = new Map<string, { questions: number; topTopics: string[] }>()
    for (const s of topics?.subjects || []) {
      m.set(s.id, {
        questions: s.questions,
        topTopics: (s.topics || []).slice(0, 4).map((t) => t.title),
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

  const masonryOptions: MasonryOption[] = useMemo(() => {
    const base: MasonryOption[] = UDC_PILLARS.map((p) => ({
      id: p.id,
      label: p.shortLabel,
      count: subjectMap.get(p.id)?.questions,
      subjectId: p.id,
    }))
    const extras: MasonryOption[] = [
      { id: 'mizo', label: 'Mizo', count: subjectMap.get('mizo')?.questions, subjectId: 'mizo' },
      { id: 'science', label: 'General Science', count: subjectMap.get('science')?.questions, subjectId: 'science' },
      { id: 'mode:unseen', label: 'Unattempted only', mode: 'unseen' },
      { id: 'mode:wrong', label: 'Past mistakes', mode: 'wrong' },
      { id: 'mode:written', label: 'Written English prompts', mode: 'written' },
    ]
    return [...base, ...extras]
  }, [subjectMap])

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
    if (wantsWritten) {
      qs.set('answer_status', 'written')
    } else if (primarySubject) {
      qs.set('subject_id', primarySubject)
    }
    if (wantsWrong) qs.set('status', 'wrong')
    else if (wantsUnseen) qs.set('status', 'unseen')
    return `/exams/udc?${qs.toString()}#exam-question-browser`
  }, [primarySubject, wantsWritten, wantsUnseen, wantsWrong])

  const practiceStudioHref = useMemo(() => {
    const qs = new URLSearchParams({ exam: 'udc' })
    if (primarySubject && !wantsWritten) qs.set('subject', primarySubject)
    if (wantsWrong) qs.set('queue', 'ever_wrong')
    else if (wantsUnseen) qs.set('queue', 'unseen')
    return `/practice?${qs.toString()}`
  }, [primarySubject, wantsWritten, wantsUnseen, wantsWrong])

  const queueItems: QueueItem[] = useMemo(
    () =>
      UDC_PILLARS.map((p) => {
        const count = subjectMap.get(p.id)?.questions ?? 0
        return {
          id: p.id,
          title: p.title,
          subtitle: `${p.weightLabel} · ${count ? `${count.toLocaleString('en-IN')} indexed Qs` : 'Past papers'}`,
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

  return (
    <div className="fm-hub">
      {/* 1. Editorial Hero-as-First-Card Grid (Sunburst Identity + UDC 400-Mark Simulator + Written English Desk) */}
      <section className="fm-editorial-grid" aria-label="UDC Command Center">
        <SunburstHeroCard
          badge="UDC · 2026 Combined Pattern"
          title="Upper Division Clerk Command Hub"
          subtitle="2 Papers · 400 Marks · 3 hrs each (+2 correct / −⅔ wrong). Master GK, English, Computer, Arithmetic, Reasoning, and Paper I Written."
          accent="#0A7D8C"
          metrics={[
            { value: collection.questions ? collection.questions.toLocaleString('en-IN') : '4,450+', label: 'Past-paper Qs' },
            { value: collection.paper_list.length ? String(collection.paper_list.length) : '54', label: 'Exam booklets' },
            { value: answeredCount != null ? answeredCount.toLocaleString('en-IN') : '—', label: 'Attempted' },
          ]}
          primaryCta={{ label: 'Start UDC Full Mock →', to: '/practice?mode=mock&exam=udc' }}
          secondaryCta={{ label: 'Browse All Qs', to: '/exams/udc?view=browse' }}
        />

        {/* Dedicated Function #1: Interactive 2026 UDC 400-Mark & Negative Marking Simulator */}
        <article className="fm-card">
          <div className="fm-card-body">
            <div>
              <span className="fm-card-kicker">Interactive Tool · +2 / −⅔ Marking</span>
              <h3 className="fm-card-title mt-1">UDC 400-Mark Score Simulator</h3>
              <p className="fm-card-copy mt-1">
                Model Paper I (75 MCQs + 50 Written) and Paper II (100 MCQs) to see how wrong-guess penalties affect your merit total.
              </p>
            </div>

            <div className="space-y-2.5">
              <label className="fm-sim-row">
                <span className="fm-sim-label">
                  <span>Paper I Correct (GK + Eng / 75)</span>
                  <span className="font-mono">{p1Correct} right · {p1WrongClamped} wrong</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={75}
                  value={p1Correct}
                  onChange={(e) => setP1Correct(Number(e.target.value))}
                  className="fm-sim-range"
                />
              </label>

              <label className="fm-sim-row">
                <span className="fm-sim-label">
                  <span>Paper I Written (Précis + Essay + Comp / 50)</span>
                  <span className="font-mono">{writtenScore} / 50</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={50}
                  value={writtenScore}
                  onChange={(e) => setWrittenScore(Number(e.target.value))}
                  className="fm-sim-range"
                />
              </label>

              <label className="fm-sim-row">
                <span className="fm-sim-label">
                  <span>Paper II Correct (Comp + Arith + Reas / 100)</span>
                  <span className="font-mono">{p2Correct} right · {p2WrongClamped} wrong</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={p2Correct}
                  onChange={(e) => setP2Correct(Number(e.target.value))}
                  className="fm-sim-range"
                />
              </label>

              <label className="fm-sim-row">
                <span className="fm-sim-label">
                  <span>Total Wrong Guesses (−0.67 each)</span>
                  <span className="font-mono text-mypick">−{penaltyLost.toFixed(1)} marks</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={40}
                  value={p1Wrong + p2Wrong}
                  onChange={(e) => {
                    const total = Number(e.target.value)
                    setP1Wrong(Math.round(total * 0.42))
                    setP2Wrong(Math.round(total * 0.58))
                  }}
                  className="fm-sim-range"
                />
              </label>
            </div>

            <div className="fm-score-readout">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-secondary">
                  Projected Total
                </div>
                <strong>{totalScore.toFixed(1)} / 400</strong>
              </div>
              <div className="text-right font-mono text-xs text-secondary">
                <div>P1: {p1Net.toFixed(1)} / 200</div>
                <div>P2: {p2Net.toFixed(1)} / 200</div>
              </div>
            </div>
          </div>
        </article>

        {/* Dedicated Function #2: Paper I Written English Studio */}
        <article className="fm-card">
          <div className="fm-card-body">
            <div>
              <span className="fm-card-kicker">Paper I Descriptive · 50 Marks</span>
              <h3 className="fm-card-title mt-1">Written English Studio</h3>
              <p className="fm-card-copy mt-1">
                Timed MCQ sets cannot score Paper I descriptive writing. Drill actual past UDC prompts and save private drafts.
              </p>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center">
              {[
                ['10m', 'Précis', '⅓ length rule'],
                ['20m', 'Essay', 'Mizoram & India'],
                ['20m', 'Comp.', 'Passage Q&A'],
              ].map(([marks, name, tip]) => (
                <div
                  key={name}
                  className="rounded-xl border border-hairline bg-canvas p-2.5"
                >
                  <div className="font-mono text-sm font-bold text-ink">{marks}</div>
                  <div className="text-xs font-bold text-ink">{name}</div>
                  <div className="text-[10.5px] text-secondary">{tip}</div>
                </div>
              ))}
            </div>

            <p className="text-xs text-secondary">
              <strong>{writtenCount}</strong> written prompts indexed across past UDC booklets, plus{' '}
              <a
                href="https://mpsc.mizoram.gov.in/uploads/attachments/2026/05/f74b4d6652a90a741cd5907be6fad00d/syllabus-for-assistant-udc-combined.pdf"
                target="_blank"
                rel="noreferrer"
                className="font-semibold text-link underline"
              >
                2026 official syllabus PDF ↗
              </a>
              .
            </p>

            <div className="mt-auto flex flex-wrap gap-2 pt-1">
              <Link
                to="/exams/udc?view=browse&answer_status=written#exam-question-browser"
                className="inline-flex min-h-10 items-center rounded-pill border border-ink bg-ink px-4 text-xs font-semibold text-paper hover:opacity-90"
              >
                Open Written Prompts →
              </Link>
              <Link
                to="/exams/udc?view=papers"
                className="inline-flex min-h-10 items-center rounded-pill border border-hairline bg-paper px-3.5 text-xs font-semibold text-ink hover:border-ink"
              >
                All {collection.paper_list.length} Booklets
              </Link>
            </div>
          </div>
        </article>
      </section>

      {/* 2. 3D Perspective Accordion Gallery — UDC 5-Pillar Showcase */}
      <ExamAccordionGallery
        eyebrow="Paper I & Paper II Architecture"
        heading="UDC 5-Pillar Syllabus Gallery"
        slides={slides}
        rightSlot={
          <Link
            to="/exams/udc?view=topics"
            className="text-xs font-bold text-link underline"
          >
            Full Syllabus Map →
          </Link>
        }
      />

      {/* 3. Masonry Filter Cloud + View-Transition Study Queue side-by-side */}
      <div className="fm-dual-grid">
        <MasonryFilterCloud
          eyebrow="Custom Drill Builder"
          heading="Pick your UDC focus mix"
          description="Tap any combination of subjects and study modes — chips reflow smoothly and build a targeted UDC session."
          options={masonryOptions}
          selectedIds={selectedChips}
          onToggle={(id) =>
            setSelectedChips((prev) =>
              prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
            )
          }
          onClear={() => setSelectedChips([])}
          footerSummary={
            wantsWritten
              ? `Ready: ${writtenCount} UDC written English prompts`
              : `${matchedCount.toLocaleString('en-IN')} UDC questions across ${selectedSubjectIds.length || 'all'} subject${selectedSubjectIds.length === 1 ? '' : 's'}`
          }
          actions={
            <>
              <Link
                to={customLaunchHref}
                className="inline-flex min-h-10 items-center rounded-pill border border-ink bg-ink px-4 text-xs font-semibold text-paper hover:opacity-90"
              >
                {wantsWritten ? 'Open Written Desk →' : 'Launch UDC Drill →'}
              </Link>
              {!wantsWritten && (
                <Link
                  to={practiceStudioHref}
                  className="inline-flex min-h-10 items-center rounded-pill border border-hairline bg-paper px-3.5 text-xs font-semibold text-ink hover:border-ink"
                >
                  50-by-50 Studio
                </Link>
              )}
            </>
          }
        />

        <StudyQueueDeck
          storageKey="finna.queue.udc.v1"
          eyebrow="Personal Priority Order"
          heading="UDC Study Queue"
          items={queueItems}
          popoverTitle="2026 Combined Assistant / UDC Blueprint"
          popoverLines={[
            'Paper I (200m, 3h): GK 50 Qs (100m) + English 25 Qs (50m) + Written English (50m).',
            'Paper II (200m, 3h): Basic Computer 35 Qs (70m) + Simple Arithmetic 30 Qs (60m) + Reasoning 35 Qs (70m).',
            'Negative marking: −⅔ mark per wrong MCQ; 0 for skipped questions.',
            'Your custom queue order saves automatically on this device.',
          ]}
        />
      </div>
    </div>
  )
}
