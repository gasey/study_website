import '../styles/flagship-modules.css'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ExamAccordionGallery,
  MasonryFilterCloud,
  SunburstHeroCard,
  type AccordionSlide,
  type MasonryOption,
} from '../components/flagship/FlagshipPrimitives'

export interface DailyBriefFact {
  id: string
  topic?: string
  text: string
}

export interface DailyBriefMcq {
  id: string
  question: string
  options: string[]
  correct_index: number
  explanation?: string
}

export interface DailyBriefSource {
  title: string
  url: string
  kind?: string
  published_at?: string | null
}

export interface DailyBriefData {
  brief_id: string
  cadence: 'daily' | 'weekly'
  period_start: string | null
  period_end: string | null
  generated_at: string | null
  summary: string
  facts: DailyBriefFact[]
  mcqs: DailyBriefMcq[]
  sources: DailyBriefSource[]
}

export interface DayReleaseItem {
  id: string
  feed_id: string
  feed_label: string
  title: string
  url: string
  published_at: string | null
}

export interface AvailableDateItem {
  date: string
  has_brief: boolean
  facts_count: number
  mcqs_count: number
  official_count: number
}

export interface DailyBriefArchiveItem {
  brief_id: string
  cadence: 'daily' | 'weekly'
  period_start: string | null
  period_end: string | null
  facts_count: number
  mcqs_count: number
}

export interface DailyBriefResponse {
  selected_date: string
  today_date: string
  cadence: 'daily' | 'weekly'
  prev_date: string | null
  next_date: string | null
  brief: DailyBriefData | null
  day_releases: DayReleaseItem[]
  available_dates: AvailableDateItem[]
  archive: DailyBriefArchiveItem[]
}

type AgencyKey = 'dipr' | 'pib' | 'air' | 'rbi'
type StudioTab = 'facts' | 'mcqs' | 'releases'

const LETTERS = ['A', 'B', 'C', 'D', 'E']

function fmtDate(iso: string | null): string {
  if (!iso) return ''
  try {
    return new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    })
  } catch {
    return iso
  }
}

function fmtShortDay(iso: string): string {
  try {
    return new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
    })
  } catch {
    return iso
  }
}

function fmtMonth(ym: string): string {
  try {
    return new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-IN', {
      month: 'short',
      year: 'numeric',
    })
  } catch {
    return ym
  }
}

function agencyGroup(feedId: string): AgencyKey {
  if (feedId === 'mizoram-dipr') return 'dipr'
  if (feedId === 'pib-releases') return 'pib'
  if (feedId.startsWith('air-')) return 'air'
  return 'rbi'
}

function splitSummaryParagraphs(summary: string): string[] {
  return summary
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
}

function summaryLead(summary: string, maxLen = 220): string {
  const first = splitSummaryParagraphs(summary)[0] || summary.trim()
  const plain = first.replace(/\*\*/g, '')
  if (plain.length <= maxLen) return plain
  const cut = plain.lastIndexOf(' ', maxLen - 1)
  return `${plain.slice(0, cut > 80 ? cut : maxLen - 1).trim()}…`
}

function estimateReadMinutes(summary: string): number {
  const words = summary.trim().split(/\s+/).filter(Boolean).length
  return Math.max(1, Math.round(words / 180))
}

type ReadSize = 'sm' | 'md' | 'lg'

const READ_SIZE_CLASSES: Record<ReadSize, { summary: string; fact: string }> = {
  sm: { summary: 'text-[0.94rem] leading-[1.72]', fact: 'text-[0.91rem] leading-[1.66]' },
  md: { summary: 'text-[1.03rem] leading-[1.82]', fact: 'text-[0.98rem] leading-[1.72]' },
  lg: { summary: 'text-[1.13rem] leading-[1.86]', fact: 'text-[1.06rem] leading-[1.78]' },
}

// Highlights high-yield exam anchors: currency/figures/percentages, constitutional articles,
// dates, and key Mizoram/Indian/international institutions without overwhelming prose.
const CA_HIGHLIGHT_RE =
  /(\*\*[^*]{2,80}\*\*|(?:₹|Rs\.?\s*|USD\s*|\$)\s*\d[\d,.]*(?:\s*(?:crore|lakh|billion|million|trillion|cr|bn|mn))?|\b\d+(?:\.\d+)?%|\b\d+(?:st|nd|rd|th)\b|\b(?:Article|Section|Schedule)\s+\d+[A-Za-z]?\b|\b(?:\d{1,2}\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)(?:\s+\d{4})?|(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+\d{4})\b|\b(?:Mizoram|Aizawl|Lunglei|Champhai|Serchhip|Kolasib|DIPR|MPSC|RBI|SEBI|ISRO|DRDO|PIB|NITI Aayog|Supreme Court|Union Cabinet|Parliament|UNDP|WHO|UNESCO|IMF|World Bank|ASEAN|BRICS|G20|BIMSTEC|GST Council|Election Commission)\b)/g

const CA_NUMBER_OR_LAW_RE =
  /^(?:₹|Rs\.?\s*|USD\s*|\$|\d|(?:Article|Section|Schedule)\s+\d|(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d)/

function highlightCurrentAffairsText(text: string, enabled: boolean) {
  if (!enabled) return text.replace(/\*\*/g, '')
  const parts = text.split(CA_HIGHLIGHT_RE)
  if (parts.length === 1) return text
  return parts.map((part, idx) => {
    if (!part) return null
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-ink">
          {part.slice(2, -2)}
        </strong>
      )
    }
    if (idx % 2 === 1) {
      if (CA_NUMBER_OR_LAW_RE.test(part)) {
        return (
          <mark
            key={idx}
            className="rounded bg-amber-300/35 px-1 py-0.5 font-semibold text-ink dark:bg-amber-400/20"
          >
            {part}
          </mark>
        )
      }
      return (
        <span
          key={idx}
          className="font-semibold text-emerald-900 underline decoration-emerald-500/40 decoration-2 underline-offset-2 dark:text-emerald-300"
        >
          {part}
        </span>
      )
    }
    return part
  })
}

function renderSummaryParagraph(paragraph: string, highlightsOn: boolean) {
  const cleaned = paragraph.trim()
  const boldHeading = cleaned.match(/^\*\*([^*]{2,60})\*\*\s*[:—–-]?\s*(.+)$/)
  if (boldHeading) {
    return (
      <>
        <span className="mr-1.5 inline-block rounded-md bg-amber-500/15 px-2 py-0.5 font-mono text-[0.76em] font-bold uppercase tracking-wide text-amber-900 dark:text-amber-200">
          {boldHeading[1]}
        </span>
        {highlightCurrentAffairsText(boldHeading[2], highlightsOn)}
      </>
    )
  }
  const colonHeading = cleaned.match(/^([A-Z][A-Za-z &/,-]{2,42}):\s+(.+)$/)
  if (colonHeading) {
    return (
      <>
        <span className="mr-1.5 inline-block rounded-md bg-amber-500/15 px-2 py-0.5 font-mono text-[0.76em] font-bold uppercase tracking-wide text-amber-900 dark:text-amber-200">
          {colonHeading[1]}
        </span>
        {highlightCurrentAffairsText(colonHeading[2], highlightsOn)}
      </>
    )
  }
  return highlightCurrentAffairsText(cleaned, highlightsOn)
}

function runDeckTransition(fn: () => void) {
  const doc = document as Document & {
    startViewTransition?: (cb: () => void) => unknown
  }
  if (
    typeof window !== 'undefined' &&
    !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches &&
    typeof doc.startViewTransition === 'function'
  ) {
    try {
      doc.startViewTransition(fn)
      return
    } catch {
      /* fallback */
    }
  }
  fn()
}

export default function DailyBrief() {
  const [params, setParams] = useSearchParams()
  const dayParam = params.get('date') || ''
  const briefIdParam = params.get('id') || ''
  const [data, setData] = useState<DailyBriefResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<StudioTab>('facts')
  const [monthFilter, setMonthFilter] = useState<string>('all')
  const [selectedTopics, setSelectedTopics] = useState<string[]>([])
  const [selectedAgencies, setSelectedAgencies] = useState<AgencyKey[]>([])
  const [search, setSearch] = useState('')
  const [answers, setAnswers] = useState<Record<string, number>>({})
  const [reviewedFacts, setReviewedFacts] = useState<Record<string, boolean>>({})
  const [factOrder, setFactOrder] = useState<string[]>([])
  const [mcqOrder, setMcqOrder] = useState<string[]>([])
  const [unansweredOnly, setUnansweredOnly] = useState(false)
  const [summaryOpen, setSummaryOpen] = useState(true)
  const [highlightsOn, setHighlightsOn] = useState<boolean>(() => {
    try {
      return localStorage.getItem('finna_ca_highlights') !== '0'
    } catch {
      return true
    }
  })
  const [readSize, setReadSize] = useState<ReadSize>(() => {
    try {
      const saved = localStorage.getItem('finna_ca_read_size')
      return saved === 'sm' || saved === 'md' || saved === 'lg' ? saved : 'md'
    } catch {
      return 'md'
    }
  })
  const studioRef = useRef<HTMLElement | null>(null)

  function toggleHighlights() {
    setHighlightsOn((prev) => {
      const next = !prev
      try {
        localStorage.setItem('finna_ca_highlights', next ? '1' : '0')
      } catch {
        /* ignore */
      }
      return next
    })
  }

  function changeReadSize(next: ReadSize) {
    setReadSize(next)
    try {
      localStorage.setItem('finna_ca_read_size', next)
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    let live = true
    setLoading(true)
    const q = new URLSearchParams()
    if (briefIdParam) q.set('brief_id', briefIdParam)
    else if (dayParam) q.set('day', dayParam)
    const qs = q.toString() ? `?${q.toString()}` : ''
    fetch(`/api/current-affairs/daily-brief${qs}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json: DailyBriefResponse | null) => {
        if (!live) return
        setData(json)
        setAnswers({})
        setReviewedFacts({})
        setSelectedTopics([])
        setSelectedAgencies([])
        setUnansweredOnly(false)
        setSummaryOpen(true)
        setFactOrder((json?.brief?.facts ?? []).map((f, i) => f.id || `f-${i}`))
        setMcqOrder((json?.brief?.mcqs ?? []).map((m, i) => m.id || `m-${i}`))
        if (json) {
          setTab(json.brief ? 'facts' : 'releases')
        }
      })
      .catch(() => {
        if (live) setData(null)
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    return () => {
      live = false
    }
  }, [dayParam, briefIdParam])

  const brief = data?.brief ?? null
  const availableDates = data?.available_dates ?? []
  const dayReleases = data?.day_releases ?? []
  const selectedDate = data?.selected_date ?? ''
  const todayDate = data?.today_date ?? ''
  const isToday = Boolean(selectedDate && todayDate && selectedDate === todayDate && !briefIdParam)

  const months = useMemo(() => {
    const set = new Set<string>()
    for (const d of availableDates) {
      if (d.date.length >= 7) set.add(d.date.slice(0, 7))
    }
    return Array.from(set).sort().reverse()
  }, [availableDates])

  const visibleDates = useMemo(() => {
    if (monthFilter === 'all') return availableDates
    return availableDates.filter((d) => d.date.startsWith(monthFilter))
  }, [availableDates, monthFilter])

  const minDate = availableDates.length ? availableDates[availableDates.length - 1].date : undefined
  const maxDate = availableDates.length ? availableDates[0].date : undefined

  const qNorm = search.trim().toLowerCase()

  const topicOptions = useMemo<MasonryOption[]>(() => {
    if (!brief) return []
    const counts = new Map<string, number>()
    for (const f of brief.facts) {
      const label = (f.topic || 'General').trim()
      counts.set(label, (counts.get(label) || 0) + 1)
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([label, count]) => ({ id: label, label, count }))
  }, [brief])

  const agencyCounts = useMemo(() => {
    const c = { all: dayReleases.length, dipr: 0, pib: 0, air: 0, rbi: 0 }
    for (const r of dayReleases) c[agencyGroup(r.feed_id)] += 1
    return c
  }, [dayReleases])

  const agencyOptions = useMemo<MasonryOption[]>(() => {
    const list: { id: AgencyKey; label: string; count: number }[] = [
      { id: 'dipr', label: 'Mizoram DIPR', count: agencyCounts.dipr },
      { id: 'pib', label: 'PIB India', count: agencyCounts.pib },
      { id: 'air', label: 'AIR News', count: agencyCounts.air },
      { id: 'rbi', label: 'RBI & Economy', count: agencyCounts.rbi },
    ]
    return list.filter((item) => item.count > 0)
  }, [agencyCounts])

  const orderedFacts = useMemo(() => {
    if (!brief) return []
    const map = new Map(brief.facts.map((f, i) => [f.id || `f-${i}`, f]))
    const list = factOrder.length
      ? factOrder.map((id) => map.get(id)).filter((x): x is DailyBriefFact => Boolean(x))
      : brief.facts
    return list.length === brief.facts.length ? list : brief.facts
  }, [brief, factOrder])

  const orderedMcqs = useMemo(() => {
    if (!brief) return []
    const map = new Map(brief.mcqs.map((m, i) => [m.id || `m-${i}`, m]))
    const list = mcqOrder.length
      ? mcqOrder.map((id) => map.get(id)).filter((x): x is DailyBriefMcq => Boolean(x))
      : brief.mcqs
    return list.length === brief.mcqs.length ? list : brief.mcqs
  }, [brief, mcqOrder])

  const filteredFacts = useMemo(() => {
    return orderedFacts.filter((f) => {
      if (selectedTopics.length > 0 && !selectedTopics.includes((f.topic || 'General').trim())) {
        return false
      }
      if (
        qNorm &&
        !f.text.toLowerCase().includes(qNorm) &&
        !(f.topic || '').toLowerCase().includes(qNorm)
      ) {
        return false
      }
      return true
    })
  }, [orderedFacts, selectedTopics, qNorm])

  const filteredMcqs = useMemo(() => {
    return orderedMcqs.filter((m) => {
      if (unansweredOnly && answers[m.id] !== undefined) return false
      if (
        qNorm &&
        !m.question.toLowerCase().includes(qNorm) &&
        !m.options.some((o) => o.toLowerCase().includes(qNorm)) &&
        !(m.explanation || '').toLowerCase().includes(qNorm)
      ) {
        return false
      }
      return true
    })
  }, [orderedMcqs, unansweredOnly, answers, qNorm])

  const filteredReleases = useMemo(() => {
    return dayReleases.filter((r) => {
      if (selectedAgencies.length > 0 && !selectedAgencies.includes(agencyGroup(r.feed_id))) {
        return false
      }
      if (
        qNorm &&
        !r.title.toLowerCase().includes(qNorm) &&
        !r.feed_label.toLowerCase().includes(qNorm)
      ) {
        return false
      }
      return true
    })
  }, [dayReleases, selectedAgencies, qNorm])

  function selectDate(iso: string) {
    if (iso === todayDate) setParams({})
    else setParams({ date: iso })
  }

  function jumpToSection(nextTab: StudioTab, agency?: AgencyKey) {
    runDeckTransition(() => {
      setTab(nextTab)
      if (nextTab === 'releases') {
        setSelectedAgencies(agency ? [agency] : [])
      }
    })
    requestAnimationFrame(() => {
      studioRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }

  function shuffleActiveDeck() {
    runDeckTransition(() => {
      if (tab === 'facts' && brief) {
        const ids = orderedFacts.map((f, i) => f.id || `f-${i}`)
        for (let i = ids.length - 1; i > 0; i -= 1) {
          const j = Math.floor(Math.random() * (i + 1))
          ;[ids[i], ids[j]] = [ids[j], ids[i]]
        }
        setFactOrder(ids)
      } else if (tab === 'mcqs' && brief) {
        const ids = orderedMcqs.map((m, i) => m.id || `m-${i}`)
        for (let i = ids.length - 1; i > 0; i -= 1) {
          const j = Math.floor(Math.random() * (i + 1))
          ;[ids[i], ids[j]] = [ids[j], ids[i]]
        }
        setMcqOrder(ids)
      }
    })
  }

  function resetAllFilters() {
    runDeckTransition(() => {
      setSearch('')
      setSelectedTopics([])
      setSelectedAgencies([])
      setUnansweredOnly(false)
      if (brief) {
        setFactOrder(brief.facts.map((f, i) => f.id || `f-${i}`))
        setMcqOrder(brief.mcqs.map((m, i) => m.id || `m-${i}`))
      }
    })
  }

  const weeklyEditions = useMemo(
    () => (data?.archive ?? []).filter((a) => a.cadence === 'weekly'),
    [data?.archive],
  )

  const answeredCount = brief ? Object.keys(answers).length : 0
  const correctCount = brief
    ? brief.mcqs.filter((m) => answers[m.id] === m.correct_index).length
    : 0
  const reviewedCount = brief
    ? brief.facts.filter((f, i) => reviewedFacts[f.id || `f-${i}`]).length
    : 0
  const mcqPct = brief?.mcqs.length ? Math.round((answeredCount / brief.mcqs.length) * 100) : 0

  const accordionSlides = useMemo<AccordionSlide[]>(() => {
    const topTopics = topicOptions.slice(0, 3).map((t) => t.label)
    const slides: AccordionSlide[] = []
    if (brief) {
      slides.push(
        {
          id: 'brief-facts',
          indexLabel: '01',
          shortLabel: 'Key Facts',
          title: 'Exam-Ready Key Facts',
          weightLabel: brief.cadence === 'weekly' ? 'Weekly Digest' : 'Daily Brief',
          countLabel: `${brief.facts.length} facts`,
          description:
            'High-yield Mizoram, National, Economy & Polity one-liners curated for rapid revision.',
          image: '/images/discover/chronicle.webp',
          accent: '#D97706',
          subtopics: topTopics.length ? topTopics : ['Mizoram', 'National', 'Policy'],
          practiceHref: '#brief-studio',
          browseHref: '/subjects/current-affairs?ca_updated=1',
          primaryLabel: `Read ${brief.facts.length} Facts →`,
          secondaryLabel: 'Then vs Now',
          onPrimaryClick: () => jumpToSection('facts'),
        },
        {
          id: 'brief-mcqs',
          indexLabel: '02',
          shortLabel: 'Practice MCQs',
          title: 'Daily Current Affairs Quiz',
          weightLabel: answeredCount ? `Score ${correctCount}/${answeredCount}` : 'Instant Feedback',
          countLabel: `${brief.mcqs.length} MCQs`,
          description:
            'Test recall immediately with exam-style questions and worked explanations.',
          image: '/images/discover/stats.webp',
          accent: '#059669',
          subtopics: ['Instant reveal', 'Worked notes', 'Shuffle & reset'],
          practiceHref: '#brief-studio',
          browseHref: '/subjects/current-affairs',
          primaryLabel: `Practice ${brief.mcqs.length} MCQs →`,
          secondaryLabel: 'Past CA Bank',
          onPrimaryClick: () => jumpToSection('mcqs'),
        },
      )
    }

    slides.push(
      {
        id: 'desk-dipr',
        indexLabel: brief ? '03' : '01',
        shortLabel: 'Mizoram DIPR',
        title: 'Mizoram State Bulletins',
        weightLabel: 'State Official',
        countLabel: `${agencyCounts.dipr} items`,
        description:
          'Official press notes from the Directorate of Information & Public Relations, Mizoram.',
        image: '/images/discover/atlas.webp',
        accent: '#0F766E',
        subtopics: ['Aizawl Desk', 'State Schemes', 'Appointments'],
        practiceHref: '#brief-studio',
        browseHref: '#brief-studio',
        primaryLabel: 'Filter DIPR →',
        secondaryLabel: 'All Bulletins',
        onPrimaryClick: () => jumpToSection('releases', agencyCounts.dipr > 0 ? 'dipr' : undefined),
        onSecondaryClick: () => jumpToSection('releases'),
      },
      {
        id: 'desk-pib-air',
        indexLabel: brief ? '04' : '02',
        shortLabel: 'PIB & AIR News',
        title: 'National Press & Broadcasts',
        weightLabel: 'Central Official',
        countLabel: `${agencyCounts.pib + agencyCounts.air} items`,
        description:
          'Press Information Bureau releases and All India Radio national & regional bulletins.',
        image: '/images/discover/guides.webp',
        accent: '#4338CA',
        subtopics: ['PIB India', 'AIR News', 'Union Schemes'],
        practiceHref: '#brief-studio',
        browseHref: '#brief-studio',
        primaryLabel: 'View Bulletins →',
        secondaryLabel: 'Past CA Bank',
        onPrimaryClick: () =>
          jumpToSection(
            'releases',
            agencyCounts.pib > 0 ? 'pib' : agencyCounts.air > 0 ? 'air' : undefined,
          ),
      },
      {
        id: 'desk-rbi',
        indexLabel: brief ? '05' : '03',
        shortLabel: 'RBI & Economy',
        title: 'Economy, Banking & Indices',
        weightLabel: 'Macro Desk',
        countLabel: `${agencyCounts.rbi} items`,
        description:
          'Reserve Bank updates, monetary policy signals, inflation indicators & financial news.',
        image: '/images/discover/calendar.webp',
        accent: '#7C3AED',
        subtopics: ['RBI Releases', 'Policy Rates', 'Reports'],
        practiceHref: '#brief-studio',
        browseHref: '/stats',
        primaryLabel: 'Filter RBI →',
        secondaryLabel: 'India Stats',
        onPrimaryClick: () => jumpToSection('releases', agencyCounts.rbi > 0 ? 'rbi' : undefined),
      },
    )
    return slides
  }, [brief, topicOptions, agencyCounts, answeredCount, correctCount])

  const summaryParagraphs = useMemo(
    () => (brief?.summary ? splitSummaryParagraphs(brief.summary) : []),
    [brief?.summary],
  )
  const summaryMinutes = useMemo(
    () => (brief?.summary ? estimateReadMinutes(brief.summary) : 1),
    [brief?.summary],
  )

  const hasActiveFilters = Boolean(
    search.trim() || selectedTopics.length || selectedAgencies.length || unansweredOnly,
  )

  return (
    <main className="db-studio-page">
      <div className="mx-auto max-w-6xl min-w-0 px-3 py-4 sm:px-6 sm:py-6">
        <div className="fm-hub">
          {/* ── BAND 1: Consolidated 2-Card Top Strip (Sunburst Hero + Date Desk) ── */}
          <div className="fm-top-strip">
            <SunburstHeroCard
              badge={
                brief?.cadence === 'weekly'
                  ? '★ Weekly Edition'
                  : isToday
                    ? '📰 Today’s Edition'
                    : '🗓 Past Edition'
              }
              title={
                brief?.cadence === 'weekly'
                  ? `Weekly Brief · ${fmtDate(brief.period_end)}`
                  : `Daily Current Affairs · ${fmtDate(selectedDate || todayDate) || 'Loading…'}`
              }
              subtitle={
                loading
                  ? 'Loading today’s verified Mizoram DIPR, PIB, AIR & RBI current affairs edition…'
                  : brief?.summary
                    ? summaryLead(brief.summary)
                    : `Official Mizoram DIPR, PIB, RBI & AIR News dispatches captured on ${fmtDate(selectedDate)}.`
              }
              accent="#d97706"
              backgroundImage="/images/discover/chronicle.webp"
              topSlot={
                <span className="font-mono text-[11px] font-semibold text-amber-200/95">
                  DIPR · PIB · AIR · RBI
                </span>
              }
              metrics={[
                { value: brief ? String(brief.facts.length) : '—', label: 'Key Facts' },
                { value: brief ? String(brief.mcqs.length) : '—', label: 'Practice MCQs' },
                { value: String(dayReleases.length), label: 'Official Bulletins' },
                { value: `${availableDates.length}d`, label: 'Archive Depth' },
              ]}
              primaryCta={
                brief?.mcqs.length
                  ? {
                      label: `Practice ${brief.mcqs.length} MCQs →`,
                      onClick: () => jumpToSection('mcqs'),
                    }
                  : {
                      label: `Browse ${dayReleases.length} Bulletins →`,
                      onClick: () => jumpToSection('releases'),
                    }
              }
              secondaryCta={{
                label: 'Then vs Now Updates',
                to: '/subjects/current-affairs?ca_updated=1',
              }}
            />

            {/* Right Interactive Card: Edition Navigator & Archive Desk */}
            <section className="fm-card db-panel flex min-w-0 flex-col justify-between gap-3" aria-label="Edition date navigator">
              <div className="min-w-0 w-full">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="fm-card-kicker">Edition Navigator</span>
                    <h2 className="fm-card-title">Today &amp; Past Archive</h2>
                  </div>
                  <label className="flex max-w-full min-w-0 items-center gap-1.5 font-mono text-[11px] text-secondary">
                    <span className="sr-only">Choose Current Affairs date</span>
                    <input
                      type="date"
                      aria-label="Choose Current Affairs date"
                      value={selectedDate}
                      min={minDate}
                      max={maxDate}
                      onChange={(e) => {
                        if (e.target.value) selectDate(e.target.value)
                      }}
                      className="max-w-full min-w-0 rounded-lg border border-hairline bg-paper px-2.5 py-1 font-mono text-xs text-ink"
                    />
                  </label>
                </div>

                {/* Prev / Today / Next quick bar */}
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setParams({})}
                    className={
                      'rounded-lg px-3 py-1.5 text-xs font-bold transition ' +
                      (isToday
                        ? 'bg-amber-600 text-white shadow-sm'
                        : 'border border-hairline bg-paper text-ink hover:border-amber-600')
                    }
                  >
                    Today ({fmtShortDay(todayDate || selectedDate)})
                  </button>
                  <button
                    type="button"
                    disabled={!data?.prev_date}
                    onClick={() => data?.prev_date && selectDate(data.prev_date)}
                    className="rounded-lg border border-hairline bg-paper px-2.5 py-1.5 text-xs font-semibold text-ink transition hover:border-ink disabled:opacity-40"
                  >
                    ← Older{data?.prev_date ? ` (${fmtShortDay(data.prev_date)})` : ''}
                  </button>
                  <button
                    type="button"
                    disabled={!data?.next_date}
                    onClick={() => data?.next_date && selectDate(data.next_date)}
                    className="rounded-lg border border-hairline bg-paper px-2.5 py-1.5 text-xs font-semibold text-ink transition hover:border-ink disabled:opacity-40"
                  >
                    Newer{data?.next_date ? ` (${fmtShortDay(data.next_date)})` : ''} →
                  </button>
                </div>

                {/* Month pills + Weekly editions */}
                {(months.length > 1 || weeklyEditions.length > 0) && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    {months.length > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={() => setMonthFilter('all')}
                          className={
                            'rounded-full px-2.5 py-0.5 font-mono text-[11px] transition ' +
                            (monthFilter === 'all'
                              ? 'bg-ink font-semibold text-paper'
                              : 'border border-hairline bg-paper text-secondary hover:text-ink')
                          }
                        >
                          All ({availableDates.length}d)
                        </button>
                        {months.map((ym) => (
                          <button
                            key={ym}
                            type="button"
                            onClick={() => setMonthFilter(ym)}
                            className={
                              'rounded-full px-2.5 py-0.5 font-mono text-[11px] transition ' +
                              (monthFilter === ym
                                ? 'bg-ink font-semibold text-paper'
                                : 'border border-hairline bg-paper text-secondary hover:text-ink')
                            }
                          >
                            {fmtMonth(ym)}
                          </button>
                        ))}
                      </>
                    )}
                    {weeklyEditions.map((w) => (
                      <button
                        key={w.brief_id}
                        type="button"
                        onClick={() => setParams({ id: w.brief_id })}
                        className={
                          'rounded-full px-2.5 py-0.5 font-mono text-[11px] transition ' +
                          (brief?.brief_id === w.brief_id
                            ? 'bg-amber-600 font-semibold text-white'
                            : 'border border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-300')
                        }
                      >
                        ★ Weekly · {fmtShortDay(w.period_end || '')}
                      </button>
                    ))}
                  </div>
                )}

                {/* Horizontal Edition Date Strip */}
                {visibleDates.length > 0 && (
                  <div className="db-date-strip mt-3 flex w-full max-w-full min-w-0 gap-1.5 overflow-x-auto pb-1.5">
                    {visibleDates.map((d) => {
                      const active = d.date === selectedDate && !briefIdParam
                      return (
                        <button
                          key={d.date}
                          type="button"
                          onClick={() => selectDate(d.date)}
                          className={`db-date-pill${d.has_brief ? ' is-brief' : ''}${active ? ' is-active' : ''}`}
                        >
                          <div className="font-mono text-xs font-bold">
                            {d.date === todayDate ? 'Today' : fmtShortDay(d.date)}
                          </div>
                          <div className="mt-0.5 font-mono text-[10px] opacity-85">
                            {d.has_brief
                              ? `★ ${d.facts_count}f · ${d.mcqs_count}Q`
                              : `${d.official_count} items`}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* Compact Session Progress Footer */}
              <div className="rounded-xl border border-hairline bg-paper/70 px-3 py-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-ink">
                    {brief
                      ? `Session: ${reviewedCount}/${brief.facts.length} facts · ${correctCount}/${answeredCount} MCQs`
                      : `${dayReleases.length} official bulletins on ${fmtDate(selectedDate)}`}
                  </span>
                  {answeredCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setAnswers({})}
                      className="font-mono text-[11px] font-semibold text-link hover:underline"
                    >
                      ↺ Reset quiz
                    </button>
                  )}
                </div>
                {brief && brief.mcqs.length > 0 && (
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-hairline/70">
                    <div
                      className="h-full rounded-full bg-amber-600 transition-all duration-300"
                      style={{ width: `${mcqPct}%` }}
                    />
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* ── READ FIRST: Structured Multi-Paragraph Executive Summary ── */}
          {!loading && brief && summaryParagraphs.length > 0 && (
            <section
              className="fm-card db-panel min-w-0"
              aria-label="Executive brief summary"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="fm-card-kicker">
                    📖 Read First · {summaryMinutes} min read
                    {brief.sources.length > 0 ? ` · ${brief.sources.length} official sources` : ''}
                  </span>
                  <h2 className="fm-card-title mt-0.5">
                    {brief.cadence === 'weekly'
                      ? `Weekly Synthesis (${fmtDate(brief.period_start)} – ${fmtDate(brief.period_end)})`
                      : `Today’s Executive Summary · ${fmtDate(brief.period_end || selectedDate)}`}
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={toggleHighlights}
                    aria-pressed={highlightsOn}
                    title="Highlight key numbers, dates, and institutions"
                    className={
                      'shrink-0 rounded-full border px-2.5 py-1 font-mono text-[11px] font-semibold transition ' +
                      (highlightsOn
                        ? 'border-amber-500/50 bg-amber-500/15 text-amber-900 dark:text-amber-200'
                        : 'border-hairline bg-paper text-secondary hover:border-ink hover:text-ink')
                    }
                  >
                    ✨ {highlightsOn ? 'Highlights' : 'Plain text'}
                  </button>
                  <div
                    className="inline-flex items-center rounded-full border border-hairline bg-paper p-0.5 font-mono text-[11px]"
                    role="group"
                    aria-label="Reading text size"
                  >
                    {(['sm', 'md', 'lg'] as const).map((sz, idx) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => changeReadSize(sz)}
                        aria-pressed={readSize === sz}
                        className={
                          'rounded-full px-2 py-0.5 font-semibold transition ' +
                          (readSize === sz
                            ? 'bg-ink text-paper'
                            : 'text-secondary hover:text-ink')
                        }
                      >
                        {idx === 0 ? 'A−' : idx === 1 ? 'A' : 'A+'}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setSummaryOpen((open) => !open)}
                    aria-expanded={summaryOpen}
                    className="shrink-0 rounded-full border border-hairline bg-paper px-3 py-1 font-mono text-xs font-semibold text-secondary transition hover:border-ink hover:text-ink"
                  >
                    {summaryOpen ? '▾ Hide summary' : '▸ Read summary'}
                  </button>
                </div>
              </div>

              {summaryOpen && (
                <div className="mt-4 min-w-0 space-y-4">
                  {topicOptions.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {topicOptions.slice(0, 8).map((topic) => (
                        <button
                          key={topic.id}
                          type="button"
                          onClick={() => {
                            setSelectedTopics([topic.id])
                            jumpToSection('facts')
                          }}
                          className="max-w-full truncate rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-amber-900 transition hover:border-amber-600 dark:text-amber-200"
                        >
                          {topic.label} · {topic.count}
                        </button>
                      ))}
                    </div>
                  )}

                  <div
                    className={`max-w-4xl space-y-4 font-sans tracking-[0.005em] text-ink ${READ_SIZE_CLASSES[readSize].summary}`}
                  >
                    {summaryParagraphs.map((para, i) => (
                      <p
                        key={i}
                        className="break-words border-l-2 border-amber-500/35 pl-3.5 [overflow-wrap:anywhere]"
                      >
                        {renderSummaryParagraph(para, highlightsOn)}
                      </p>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 border-t border-hairline/70 pt-3">
                    <button
                      type="button"
                      onClick={() => jumpToSection('facts')}
                      className="rounded-lg border border-hairline bg-paper px-3 py-1.5 text-xs font-semibold text-ink transition hover:border-amber-600"
                    >
                      📌 Key Facts ({brief.facts.length})
                    </button>
                    {brief.mcqs.length > 0 && (
                      <button
                        type="button"
                        onClick={() => jumpToSection('mcqs')}
                        className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white shadow-sm transition hover:bg-amber-700"
                      >
                        ✅ Practice {brief.mcqs.length} MCQs →
                      </button>
                    )}
                    {brief.sources.length > 0 && (
                      <details className="w-full pt-1 text-xs text-secondary">
                        <summary className="cursor-pointer select-none font-mono font-semibold text-secondary hover:text-ink">
                          🔗 {brief.sources.length} sources cited in this brief
                        </summary>
                        <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
                          {brief.sources.map((src, i) => (
                            <li key={`${src.url}-${i}`} className="min-w-0">
                              <a
                                href={src.url}
                                target="_blank"
                                rel="noreferrer"
                                className="block truncate rounded-lg border border-hairline bg-paper px-2.5 py-1.5 text-xs font-medium text-ink transition hover:border-amber-600 hover:text-amber-700 dark:hover:text-amber-300"
                                title={src.title}
                              >
                                {src.title} ↗
                              </a>
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* ── BAND 2: 3D Expanding Accordion Gallery (React Bits inspired) ── */}
          {!loading && (brief || dayReleases.length > 0) && (
            <ExamAccordionGallery
              eyebrow="Edition Spotlight"
              heading="Explore Today’s Desks & Study Modes"
              hint="Hover or tap any panel to jump in"
              slides={accordionSlides}
            />
          )}

          {/* ── BAND 3: Consolidated Studio (Masonry FLIP Filters + View-Transition Deck) ── */}
          {loading && (
            <section className="fm-card db-panel space-y-3" aria-busy="true">
              <div className="h-6 w-56 max-w-full animate-pulse rounded-lg bg-amber-500/15" />
              <div className="h-24 animate-pulse rounded-xl bg-amber-500/10" />
              <div className="h-24 animate-pulse rounded-xl bg-amber-500/10" />
            </section>
          )}

          {!loading && !brief && dayReleases.length === 0 && (
            <section className="fm-card db-panel text-center">
              <p className="text-sm font-semibold text-ink">
                No Current Affairs records captured for {fmtDate(selectedDate)}.
              </p>
              <p className="mt-1 text-xs text-secondary">
                Choose any highlighted date from the archive strip above or jump back to Today.
              </p>
              <button type="button" onClick={() => setParams({})} className="finna-btn mt-3">
                Jump to Today’s Edition →
              </button>
            </section>
          )}

          {!loading && (brief || dayReleases.length > 0) && (
            <section ref={studioRef} id="brief-studio" className="min-w-0 scroll-mt-24 space-y-4">
              {/* Studio Control Header (Tab Switcher + Search + Shuffle + Reset) */}
              <div className="fm-card db-studio-toolbar">
                <div className="fm-seg" role="tablist" aria-label="Daily brief sections">
                  {brief && (
                    <>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={tab === 'facts'}
                        onClick={() => runDeckTransition(() => setTab('facts'))}
                        className={`fm-seg-btn${tab === 'facts' ? ' is-active' : ''}`}
                      >
                        📌 Key Facts ({brief.facts.length})
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={tab === 'mcqs'}
                        onClick={() => runDeckTransition(() => setTab('mcqs'))}
                        className={`fm-seg-btn${tab === 'mcqs' ? ' is-active' : ''}`}
                      >
                        ✅ Practice MCQs ({brief.mcqs.length})
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === 'releases'}
                    onClick={() => runDeckTransition(() => setTab('releases'))}
                    className={`fm-seg-btn${tab === 'releases' ? ' is-active' : ''}`}
                  >
                    📰 Official Bulletins ({dayReleases.length})
                  </button>
                </div>

                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter by keyword (Mizoram, RBI, Polity…)"
                  aria-label="Filter current affairs items"
                  className="w-full min-w-0 flex-1 rounded-full border border-hairline bg-paper px-3.5 py-2 text-xs text-ink sm:w-auto sm:min-w-[200px] sm:max-w-xs"
                />

                <div className="flex w-full flex-wrap items-center gap-1.5 sm:ml-auto sm:w-auto">
                  {tab === 'mcqs' && brief && brief.mcqs.length > 0 && (
                    <button
                      type="button"
                      onClick={() => runDeckTransition(() => setUnansweredOnly((v) => !v))}
                      className={
                        'rounded-full border px-3 py-1.5 text-xs font-semibold transition ' +
                        (unansweredOnly
                          ? 'border-amber-600 bg-amber-600 text-white'
                          : 'border-hairline bg-paper text-secondary hover:border-ink hover:text-ink')
                      }
                    >
                      Unattempted
                    </button>
                  )}
                  {(tab === 'facts' || tab === 'mcqs') && brief && (
                    <button
                      type="button"
                      onClick={shuffleActiveDeck}
                      className="rounded-full border border-hairline bg-paper px-3 py-1.5 text-xs font-semibold text-secondary transition hover:border-ink hover:text-ink"
                    >
                      ↻ Shuffle
                    </button>
                  )}
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={resetAllFilters}
                      className="rounded-full border border-hairline bg-paper px-3 py-1.5 text-xs font-semibold text-ink transition hover:border-amber-600"
                    >
                      ↺ Reset
                    </button>
                  )}
                </div>
              </div>

              {/* Jon Kantner FLIP Spring Masonry Filter Cloud for Topics (Facts) or Agencies (Bulletins) */}
              {tab === 'facts' && brief && topicOptions.length > 1 && (
                <MasonryFilterCloud
                  eyebrow="Spring Topic Filter"
                  heading="Filter Key Facts by Subject"
                  description="Select one or more topics — chips spring into place as you narrow today’s brief."
                  options={topicOptions}
                  selectedIds={selectedTopics}
                  onToggle={(id) =>
                    setSelectedTopics((prev) =>
                      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
                    )
                  }
                  onClear={() => setSelectedTopics([])}
                  footerSummary={`Showing ${filteredFacts.length} of ${brief.facts.length} facts · ${reviewedCount} marked reviewed`}
                  actions={
                    reviewedCount > 0 ? (
                      <button
                        type="button"
                        onClick={() => setReviewedFacts({})}
                        className="rounded-full border border-hairline bg-paper px-3 py-1.5 text-xs font-semibold text-ink hover:border-ink"
                      >
                        ↺ Reset ticks
                      </button>
                    ) : null
                  }
                />
              )}

              {tab === 'releases' && agencyOptions.length > 1 && (
                <MasonryFilterCloud
                  eyebrow="Official Agency Filter"
                  heading="Filter Dispatches by Source Desk"
                  description="Toggle Mizoram DIPR, PIB India, AIR News, or RBI releases for this edition."
                  options={agencyOptions}
                  selectedIds={selectedAgencies}
                  onToggle={(id) =>
                    setSelectedAgencies((prev) =>
                      prev.includes(id as AgencyKey)
                        ? prev.filter((x) => x !== id)
                        : [...prev, id as AgencyKey],
                    )
                  }
                  onClear={() => setSelectedAgencies([])}
                  footerSummary={`Showing ${filteredReleases.length} of ${dayReleases.length} official bulletins`}
                  actions={
                    <Link
                      to="/subjects/current-affairs?ca_updated=1"
                      className="rounded-full border border-hairline bg-paper px-3 py-1.5 text-xs font-semibold text-ink hover:border-ink"
                    >
                      Past-paper updates →
                    </Link>
                  }
                />
              )}

              {/* Element-Scoped View Transition Content Deck */}
              <div className="db-deck-scope min-w-0 max-w-full">
                {tab === 'facts' && brief && (
                  <div className="grid min-w-0 gap-3 md:grid-cols-2">
                    {filteredFacts.map((fact, idx) => {
                      const fid = fact.id || `f-${idx}`
                      const done = Boolean(reviewedFacts[fid])
                      return (
                        <article
                          key={fid}
                          style={{ viewTransitionName: `db-fact-${fid.replace(/[^a-zA-Z0-9_-]/g, '')}` }}
                          className={`db-fact-card flex min-w-0 flex-col justify-between gap-3${done ? ' is-reviewed' : ''}`}
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex min-w-0 flex-wrap items-center gap-2">
                                <span className="font-mono text-xs font-extrabold text-amber-700 dark:text-amber-300">
                                  #{idx + 1}
                                </span>
                                {fact.topic && (
                                  <span className="max-w-full truncate rounded-full border border-amber-500/35 bg-amber-500/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                                    {fact.topic}
                                  </span>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  setReviewedFacts((prev) => ({ ...prev, [fid]: !prev[fid] }))
                                }
                                aria-pressed={done}
                                className={
                                  'shrink-0 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold transition ' +
                                  (done
                                    ? 'border-emerald-600 bg-emerald-600 text-white'
                                    : 'border-hairline bg-paper text-secondary hover:border-ink hover:text-ink')
                                }
                              >
                                {done ? '✓ Reviewed' : 'Mark read'}
                              </button>
                            </div>
                            <p
                              className={`mt-2.5 break-words text-ink [overflow-wrap:anywhere] ${READ_SIZE_CLASSES[readSize].fact}`}
                            >
                              {highlightCurrentAffairsText(fact.text, highlightsOn)}
                            </p>
                          </div>
                        </article>
                      )
                    })}
                    {filteredFacts.length === 0 && (
                      <p className="col-span-full rounded-2xl border border-hairline bg-card p-6 text-center text-sm text-secondary">
                        No facts match your current filters.
                      </p>
                    )}
                  </div>
                )}

                {tab === 'mcqs' && brief && (
                  <div className="grid gap-4">
                    {answeredCount > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/30 bg-card px-4 py-3 text-xs shadow-sm">
                        <span className="font-semibold text-ink">
                          Quiz Score: {correctCount} / {answeredCount} correct ({brief.mcqs.length} total)
                        </span>
                        <button
                          type="button"
                          onClick={() => setAnswers({})}
                          className="rounded-full border border-hairline bg-paper px-3 py-1 font-mono font-semibold text-link hover:border-link"
                        >
                          ↺ Reset quiz
                        </button>
                      </div>
                    )}
                    {filteredMcqs.map((m, idx) => {
                      const chosen = answers[m.id]
                      const answered = chosen !== undefined
                      return (
                        <article
                          key={m.id || idx}
                          style={{ viewTransitionName: `db-mcq-${(m.id || String(idx)).replace(/[^a-zA-Z0-9_-]/g, '')}` }}
                          className="db-mcq-card"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-xs font-bold text-amber-700 dark:text-amber-300">
                              Question {idx + 1} of {filteredMcqs.length}
                            </span>
                            {answered && (
                              <span
                                className={
                                  'rounded-full px-2.5 py-0.5 font-mono text-[11px] font-bold ' +
                                  (chosen === m.correct_index
                                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                    : 'bg-rose-500/15 text-rose-700 dark:text-rose-300')
                                }
                              >
                                {chosen === m.correct_index ? '✓ Correct' : '✕ Review explanation'}
                              </span>
                            )}
                          </div>
                          <h3 className="mt-1.5 break-words font-display text-[1.04rem] font-bold leading-snug text-ink [overflow-wrap:anywhere]">
                            {m.question}
                          </h3>
                          <div className="mt-3.5 grid min-w-0 gap-2">
                            {m.options.map((opt, oi) => {
                              const isChosen = chosen === oi
                              const isRight = oi === m.correct_index
                              const stateCls = !answered
                                ? ''
                                : isRight
                                  ? ' is-right'
                                  : isChosen
                                    ? ' is-wrong'
                                    : ' opacity-65'
                              return (
                                <button
                                  key={oi}
                                  type="button"
                                  disabled={answered}
                                  onClick={() => setAnswers((prev) => ({ ...prev, [m.id]: oi }))}
                                  className={`db-mcq-opt${stateCls}`}
                                >
                                  <span className="db-mcq-keycap">{LETTERS[oi] ?? oi + 1}</span>
                                  <span className="min-w-0 flex-1 break-words text-ink [overflow-wrap:anywhere]">{opt}</span>
                                  {answered && isRight && (
                                    <span className="font-mono text-xs font-bold text-emerald-600">✓</span>
                                  )}
                                  {answered && isChosen && !isRight && (
                                    <span className="font-mono text-xs font-bold text-rose-600">✕</span>
                                  )}
                                </button>
                              )
                            })}
                          </div>
                          {answered && m.explanation && (
                            <div className="mt-3.5 break-words rounded-xl border border-hairline bg-paper/80 p-3.5 text-xs leading-relaxed text-secondary [overflow-wrap:anywhere]">
                              <strong className="text-ink">Explanation: </strong>
                              {m.explanation}
                            </div>
                          )}
                        </article>
                      )
                    })}
                    {filteredMcqs.length === 0 && (
                      <p className="rounded-2xl border border-hairline bg-card p-6 text-center text-sm text-secondary">
                        {unansweredOnly
                          ? 'All MCQs in this edition are answered! Click ↺ Reset quiz to practice again.'
                          : `No MCQs match “${search}”.`}
                      </p>
                    )}
                  </div>
                )}

                {tab === 'releases' && (
                  <div className="fm-card db-panel min-w-0">
                    {!brief && dayReleases.length > 0 && (
                      <p className="mb-3 rounded-xl border border-amber-500/25 bg-amber-500/8 px-3.5 py-2.5 text-xs leading-relaxed text-secondary">
                        Showing all <strong>{dayReleases.length}</strong> official Mizoram DIPR, PIB, RBI,
                        and AIR News releases captured on <strong>{fmtDate(selectedDate)}</strong>. Days
                        with Key Facts &amp; MCQs are marked with <strong>★</strong> in the archive strip above.
                      </p>
                    )}
                    <ul className="divide-y divide-hairline">
                      {filteredReleases.map((r) => {
                        const grp = agencyGroup(r.feed_id)
                        return (
                          <li
                            key={r.id}
                            className="flex min-w-0 items-start justify-between gap-2.5 py-3 first:pt-0 last:pb-0 sm:gap-3"
                          >
                            <div className="min-w-0 flex-1">
                              <span className={`db-agency-badge is-${grp}`}>{r.feed_label}</span>
                              <a
                                href={r.url}
                                target="_blank"
                                rel="noreferrer"
                                className="mt-1.5 block break-words text-sm font-semibold leading-snug text-ink [overflow-wrap:anywhere] hover:text-link hover:underline"
                              >
                                {r.title}
                              </a>
                            </div>
                            <a
                              href={r.url}
                              target="_blank"
                              rel="noreferrer"
                              className="shrink-0 rounded-full border border-hairline bg-paper px-2.5 py-1 font-mono text-xs font-semibold text-link hover:border-link sm:px-3"
                            >
                              Open ↗
                            </a>
                          </li>
                        )
                      })}
                    </ul>
                    {filteredReleases.length === 0 && (
                      <p className="py-4 text-center text-sm text-secondary">
                        No official bulletins match this filter.
                      </p>
                    )}
                  </div>
                )}
              </div>
            </section>
          )}
        </div>
      </div>
    </main>
  )
}
