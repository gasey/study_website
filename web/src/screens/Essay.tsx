import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  getAccountSession,
  getEssayCatalog,
  getEssayDraft,
  getQuestion,
  listEssayDrafts,
  listQuestions,
  saveEssayDraft,
  type EssayCatalog,
  type Question,
} from '../lib/api'
import { SourceQuestionText } from '../components/SourceQuestionText'
import { copyText, downloadOrShareFile } from '../lib/nativeBridge'

type WritingKind = 'essay' | 'letter' | 'precis' | 'comprehension'
type ExamBucket = 'all' | 'mcs' | 'clerical' | 'departmental'

const KIND_TABS: { id: WritingKind; label: string; short: string; defaultGoal: number; hint: string }[] = [
  {
    id: 'essay',
    label: 'Essays',
    short: 'Essay',
    defaultGoal: 500,
    hint: 'Choose a past-paper essay prompt grouped by year, pick one sub-topic, and write with a word goal and pacing timer.',
  },
  {
    id: 'letter',
    label: 'Letters & Drafting',
    short: 'Letter',
    defaultGoal: 250,
    hint: 'Official letters, applications, notices, and formal drafting prompts from MPSC & Departmental exams.',
  },
  {
    id: 'precis',
    label: 'Précis Writing',
    short: 'Précis',
    defaultGoal: 150,
    hint: 'Compress official exam passages to roughly one-third length with a crisp title and zero outside facts.',
  },
  {
    id: 'comprehension',
    label: 'Comprehension',
    short: 'Comprehension',
    defaultGoal: 250,
    hint: 'Read printed exam passages carefully and draft concise, evidence-bound answers to each sub-question.',
  },
]

const WORD_GOALS = [150, 250, 400, 500, 800, 1000]
const TIMER_PRESETS = [20, 30, 45]
const browserDraftKey = (id: string) => `ism-essay-draft:${id}`

function countWords(text: string): number {
  const trimmed = text.trim()
  return trimmed ? trimmed.split(/\s+/).length : 0
}

/** Extract sub-topics from multi-choice MPSC prompts like "(a) Topic 1 (b) Topic 2" or bullet lists. */
function extractPromptTopics(raw: string): string[] {
  const text = raw.replace(/\r\n/g, '\n').trim()
  const topics: string[] = []
  const pushClean = (candidate: string) => {
    const cleaned = candidate
      .replace(/\s+/g, ' ')
      .replace(/^[\s:;.,–—-]+|[\s:;.,–—-]+$/g, '')
      .trim()
    if (cleaned.length >= 6 && cleaned.length <= 160 && !/^write an? /i.test(cleaned)) {
      if (!topics.includes(cleaned)) topics.push(cleaned)
    }
  }

  // Pattern 1: (a) ... (b) ... (c) ...
  const alphaMatches = [...text.matchAll(/(?:^|\n|\s)\(([a-h]|[ivx]{1,4})\)\s+([^\n(]{6,150})/gi)]
  if (alphaMatches.length >= 2) {
    for (const m of alphaMatches) pushClean(m[2])
    if (topics.length >= 2) return topics.slice(0, 6)
  }

  // Pattern 2: line-leading bullets / dashes / numbered items
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean)
  const bulletLines = lines.filter((l) => /^(?:[•●▪‣\-–—*]|\d+[.)]|[a-h][.)])\s+/.test(l))
  if (bulletLines.length >= 2) {
    for (const l of bulletLines) {
      pushClean(l.replace(/^(?:[•●▪‣\-–—*]|\d+[.)]|[a-h][.)])\s+/, ''))
    }
    if (topics.length >= 2) return topics.slice(0, 6)
  }

  return []
}

function detectWordLimit(text: string, fallback: number): number {
  const m = text.match(/(?:about|not\s+(?:less|more)\s+than|within|around|in)?\s*(\d{2,4})\s*(?:[-–]\s*(\d{2,4})\s*)?words/i)
  if (!m) return fallback
  const n = Number(m[2] || m[1])
  if (Number.isFinite(n) && n >= 50 && n <= 2000) return n
  return fallback
}

function examBucketFor(q: Question): ExamBucket {
  const label = `${q.source_appearance?.exam || ''} ${q.source_appearance?.paper_id || ''}`.toLowerCase()
  if (/civil services|mcs|combined competitive.*main|mains/.test(label)) return 'mcs'
  if (/ldc|udc|lower division|upper division|assistant|clerk|typist|non-gazetted/.test(label)) return 'clerical'
  if (/departmental|lde|promotion/.test(label)) return 'departmental'
  return 'all'
}

function shortExamLabel(q: Question): string {
  const raw = q.source_appearance?.exam || q.source_appearance?.paper_id.split('/').pop() || 'MPSC Paper'
  if (/mizoram civil services/i.test(raw)) return 'MCS Main'
  if (/lower division clerk/i.test(raw)) return 'LDC'
  if (/upper division clerk/i.test(raw)) return 'UDC'
  if (/limited departmental/i.test(raw)) return 'LDE / Departmental'
  return raw.length > 46 ? `${raw.slice(0, 44).trim()}…` : raw
}

function promptYearOf(q: Question): number | null {
  return q.source_appearance?.year ?? q.last_year ?? q.first_year ?? null
}

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60)
  const secs = seconds % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

interface WritingBlueprint {
  steps: { label: string; detail: string }[]
  checklist: string[]
  template: (topic: string) => string
}

const BLUEPRINTS: Record<WritingKind, WritingBlueprint> = {
  essay: {
    steps: [
      { label: '1. Introduction (~12–15%)', detail: 'Open with a crisp context, quote, or recent Indian/Mizoram milestone and state your central thesis.' },
      { label: '2. Core Dimensions (~60%)', detail: 'Cover 3–4 structured angles (Social, Economic, Governance/Constitutional, Environment/Tech) with 1 paragraph per angle.' },
      { label: '3. Challenges & Counter-view (~15%)', detail: 'Acknowledge real implementation gaps or trade-offs to show balanced civil-service judgement.' },
      { label: '4. Way Forward & Conclusion (~12%)', detail: 'End with concrete, actionable steps and a forward-looking closing sentence.' },
    ],
    checklist: [
      'Clear opening hook and thesis statement',
      'Concrete India / Mizoram examples, schemes, or data',
      'Balanced challenges or counter-perspective included',
      'Distinct paragraphs with smooth transitions',
      'Within the target word range and proofread',
    ],
    template: (topic) =>
      `${topic ? `Topic: ${topic}\n\n` : ''}[Introduction — Context & central thesis]\n\n[Body 1 — Social / human impact with example]\n\n[Body 2 — Economic / institutional dimension]\n\n[Body 3 — Governance, policy & Mizoram/India context]\n\n[Challenges & Way Forward]\n\n[Conclusion — Concise closing vision]\n`,
  },
  letter: {
    steps: [
      { label: '1. Header & Recipient', detail: 'Sender address, date, and exact designation/department of the recipient.' },
      { label: '2. Crisp Subject Line', detail: 'One clear line summarizing the request, complaint, or official purpose.' },
      { label: '3. Three-Part Body', detail: 'Para 1: State purpose · Para 2: Key facts/dates/impact · Para 3: Specific action requested.' },
      { label: '4. Formal Sign-off', detail: 'Appropriate salutation, complimentary close (Yours faithfully/sincerely), and signature block.' },
    ],
    checklist: [
      'Proper sender, date, and recipient format',
      'Clear one-line Subject heading',
      'Concise, formal tone without slang',
      'Specific facts and clear action requested',
      'Correct salutation and complimentary close',
    ],
    template: (topic) =>
      `From:\n[Your Name / Designation]\n[Address]\n\nDate: ${new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}\n\nTo,\n[Recipient Designation & Department]\n[Location]\n\nSubject: ${topic || '[Clear one-line subject]'}\n\nSir/Madam,\n\n[Opening — state purpose clearly.]\n\n[Details — key facts, dates, and impact.]\n\n[Closing — specific action requested.]\n\nYours faithfully,\n[Signature / Name]\n`,
  },
  precis: {
    steps: [
      { label: '1. Crisp Title', detail: 'Give a short 3–6 word title capturing the central theme of the passage.' },
      { label: '2. One-Third Rule', detail: 'Target ~1/3 of the original passage length in a single cohesive paragraph.' },
      { label: '3. Own Words Only', detail: 'Paraphrase key ideas in third person; avoid copying long phrases verbatim.' },
      { label: '4. Zero Outside Facts', detail: 'Never add personal opinions, examples, or data not present in the printed passage.' },
    ],
    checklist: [
      'Short, accurate title included at the top',
      'Roughly one-third of the original passage length',
      'Written in third person and your own words',
      'All core arguments retained, minor examples trimmed',
      'No personal opinion or outside information added',
    ],
    template: () => `Title: [3–6 word central theme]\n\n[Single cohesive paragraph summarizing only the core arguments of the passage in your own words.]\n`,
  },
  comprehension: {
    steps: [
      { label: '1. Read Questions First', detail: 'Scan sub-questions before reading so you spot exact evidence lines immediately.' },
      { label: '2. Evidence-Bound Answers', detail: 'Base every answer strictly on the passage; do not assume outside facts.' },
      { label: '3. Number Clearly', detail: 'Match the printed sub-question labels (a, b, c / 1, 2, 3) cleanly.' },
      { label: '4. Paraphrase Concisely', detail: 'Express the passage idea cleanly in 2–4 crisp sentences per sub-question.' },
    ],
    checklist: [
      'Every printed sub-question answered and numbered',
      'Answers strictly grounded in the passage text',
      'Written concisely in clear own phrasing',
      'Vocabulary / title sub-questions checked carefully',
      'Proofread for grammar and completeness',
    ],
    template: () => `(a) \n\n(b) \n\n(c) \n\n(d) \n`,
  },
}

const ANGLE_HINTS: { re: RegExp; tip: string }[] = [
  { re: /mizoram|mizo|northeast|north-east|connectivity|road|air|rail/i, tip: 'Mizoram / NE angle: link to Act East Policy, Bairabi–Sairang rail/NH connectivity, local livelihood & heritage preservation.' },
  { re: /youth|unemployment|skill|employment|job/i, tip: 'Economy & Youth angle: reference Skill India, PLFS trends, MSME/entrepreneurship, and demographic dividend.' },
  { re: /education|school|literacy|student|teacher|learning/i, tip: 'Education angle: link to NEP 2020, Article 21A, foundational literacy, digital divide, and Mizoram’s high literacy profile.' },
  { re: /environment|climate|forest|sustainab|green|plastic|water|pollution/i, tip: 'Environment angle: cite Net Zero 2070, renewable targets, forest cover, community conservation, and disaster resilience.' },
  { re: /integrity|corruption|ethic|governance|democracy|politic|constitution|society/i, tip: 'Governance & Ethics angle: tie to constitutional values, transparency (RTI / digital governance), accountability, and citizen trust.' },
  { re: /women|gender|empowerment|equality/i, tip: 'Gender angle: mention SHGs, female labour participation, maternal/health indicators, and legal safeguards.' },
  { re: /tech|digital|ai|artificial intelligence|cyber|internet|social media/i, tip: 'Tech angle: balance Digital Public Infrastructure (UPI/Aadhaar/e-Governance) gains with privacy, misinformation, and digital literacy.' },
]

function detectAngleHints(text: string): string[] {
  return ANGLE_HINTS.filter((h) => h.re.test(text)).map((h) => h.tip).slice(0, 3)
}

export default function Essay() {
  const [params, setParams] = useSearchParams()
  const rawKind = params.get('kind') || 'essay'
  const kind: WritingKind =
    rawKind === 'letter' || rawKind === 'precis' || rawKind === 'comprehension' ? rawKind : 'essay'
  const yearParam = params.get('year') || 'all'
  const qParam = params.get('q') || ''
  const selectedYear: number | 'undated' | null =
    yearParam === 'undated' ? 'undated' : /^\d{4}$/.test(yearParam) ? Number(yearParam) : null

  const [examBucket, setExamBucket] = useState<ExamBucket>('all')
  const [draftsOnly, setDraftsOnly] = useState(false)
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [offset, setOffset] = useState(0)

  const [catalog, setCatalog] = useState<EssayCatalog | null>(null)
  const [items, setItems] = useState<Question[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [selected, setSelected] = useState<Question | null>(null)
  const [chosenSubtopic, setChosenSubtopic] = useState<string>('')
  const [draft, setDraft] = useState('')
  const [draftLoading, setDraftLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [saveMessage, setSaveMessage] = useState('')
  const [copyMessage, setCopyMessage] = useState('')
  const [signedIn, setSignedIn] = useState(false)
  const [sessionLoading, setSessionLoading] = useState(true)
  const [savedDraftMap, setSavedDraftMap] = useState<Record<string, { words: number; updatedAt: string | null }>>({})

  // Word goal & optional exam pacing timer
  const kindMeta = KIND_TABS.find((t) => t.id === kind) || KIND_TABS[0]
  const [wordGoal, setWordGoal] = useState(kindMeta.defaultGoal)
  const [timerMinutes, setTimerMinutes] = useState(30)
  const [secondsLeft, setSecondsLeft] = useState(30 * 60)
  const [timerRunning, setTimerRunning] = useState(false)
  const [rubricChecks, setRubricChecks] = useState<Record<number, boolean>>({})
  const workspaceRef = useRef<HTMLElement | null>(null)

  // Session + list of saved drafts (account + browser localStorage)
  useEffect(() => {
    let live = true
    const collectBrowserDrafts = () => {
      const map: Record<string, { words: number; updatedAt: string | null }> = {}
      try {
        for (let i = 0; i < window.localStorage.length; i++) {
          const k = window.localStorage.key(i)
          if (!k || !k.startsWith('ism-essay-draft:')) continue
          const qid = k.slice('ism-essay-draft:'.length)
          const body = window.localStorage.getItem(k) || ''
          const w = countWords(body)
          if (w > 0) map[qid] = { words: w, updatedAt: null }
        }
      } catch {
        /* localStorage unavailable */
      }
      return map
    }

    getAccountSession()
      .then(async (session) => {
        if (!live) return
        setSignedIn(session.authenticated)
        const base = collectBrowserDrafts()
        if (session.authenticated) {
          try {
            const res = await listEssayDrafts()
            for (const row of res.items) {
              base[row.question_id] = { words: row.words, updatedAt: row.updated_at }
            }
          } catch {
            /* ignore */
          }
        }
        if (live) setSavedDraftMap(base)
      })
      .catch(() => {
        if (live) {
          setSignedIn(false)
          setSavedDraftMap(collectBrowserDrafts())
        }
      })
      .finally(() => {
        if (live) setSessionLoading(false)
      })
    return () => {
      live = false
    }
  }, [])

  // Debounce search
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(query.trim())
      setOffset(0)
    }, 220)
    return () => window.clearTimeout(timer)
  }, [query])

  // Load lightweight year + kind catalog
  useEffect(() => {
    let live = true
    getEssayCatalog(kind)
      .then((res) => {
        if (live) setCatalog(res)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [kind])

  // Load prompts newest-first (up to 100 per page so year grouping is seamless)
  useEffect(() => {
    let live = true
    setLoading(true)
    setError('')
    listQuestions({
      essay_kind: kind,
      pool: 'all',
      order: 'newest',
      year_from: typeof selectedYear === 'number' ? selectedYear : undefined,
      year_to: typeof selectedYear === 'number' ? selectedYear : undefined,
      q: search.length >= 2 ? search : undefined,
      limit: 100,
      offset,
    })
      .then((result) => {
        if (!live) return
        setItems(result.items)
        setTotal(result.total)
        if (qParam) {
          const hit = result.items.find((it) => it.id === qParam)
          if (hit) {
            setSelected(hit)
          } else {
            void getQuestion(qParam)
              .then((full) => {
                if (live && full) setSelected(full)
              })
              .catch(() => {})
          }
        }
      })
      .catch((e) => {
        if (live) setError(e.message || 'Writing prompts could not be loaded.')
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    return () => {
      live = false
    }
  }, [kind, selectedYear, search, offset, qParam])

  // Load selected prompt's saved draft + auto-detect word goal
  useEffect(() => {
    if (!selected || sessionLoading) return
    let live = true
    setDraft('')
    setDirty(false)
    setSaveMessage('')
    setCopyMessage('')
    setChosenSubtopic('')
    setRubricChecks({})
    setWordGoal(detectWordLimit(selected.question, kindMeta.defaultGoal))
    setDraftLoading(true)
    const browserDraft = (() => {
      try {
        return window.localStorage.getItem(browserDraftKey(selected.id)) || ''
      } catch {
        return ''
      }
    })()
    const load = signedIn ? getEssayDraft(selected.id) : Promise.resolve({ body: browserDraft, updated_at: null })
    load
      .then((result) => {
        if (!live) return
        if (signedIn && !result.body && browserDraft) {
          setDraft(browserDraft)
          setDirty(true)
          setSaveMessage('Browser draft ready — click Save to sync with your account')
        } else {
          setDraft(result.body)
        }
      })
      .catch((e) => {
        if (live) setSaveMessage(e.message || 'Draft could not be loaded.')
      })
      .finally(() => {
        if (live) setDraftLoading(false)
      })
    return () => {
      live = false
    }
  }, [selected?.id, signedIn, sessionLoading, kindMeta.defaultGoal])

  // Unsaved-changes guard
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  // Countdown timer tick
  useEffect(() => {
    if (!timerRunning) return
    const handle = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          setTimerRunning(false)
          return 0
        }
        return prev - 1
      })
    }, 1000)
    return () => window.clearInterval(handle)
  }, [timerRunning])

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (selectedYear === 'undated' && promptYearOf(item) !== null) return false
      if (examBucket !== 'all' && examBucketFor(item) !== examBucket) return false
      if (draftsOnly && !savedDraftMap[item.id]) return false
      return true
    })
  }, [items, selectedYear, examBucket, draftsOnly, savedDraftMap])

  // Group prompts cleanly by Year (newest first, undated at the bottom)
  const groupedByYear = useMemo(() => {
    const groups = new Map<string, { year: number | null; label: string; prompts: Question[] }>()
    const sorted = [...filteredItems].sort((a, b) => (promptYearOf(b) ?? -1) - (promptYearOf(a) ?? -1))
    for (const q of sorted) {
      const yr = promptYearOf(q)
      const key = yr === null ? 'undated' : String(yr)
      const entry = groups.get(key)
      if (entry) entry.prompts.push(q)
      else groups.set(key, { year: yr, label: yr === null ? 'Year not printed' : String(yr), prompts: [q] })
    }
    return [...groups.values()]
  }, [filteredItems])

  const wordCount = useMemo(() => countWords(draft), [draft])
  const goalPct = Math.min(100, Math.round((wordCount / Math.max(1, wordGoal)) * 100))
  const selectedSubtopics = useMemo(
    () => (selected ? extractPromptTopics(selected.question) : []),
    [selected],
  )
  const blueprint = BLUEPRINTS[kind]
  const angleHints = useMemo(
    () => (selected ? detectAngleHints(`${selected.question} ${chosenSubtopic}`) : []),
    [selected, chosenSubtopic],
  )
  const checkedRubricCount = useMemo(
    () => blueprint.checklist.filter((_, idx) => Boolean(rubricChecks[idx])).length,
    [blueprint.checklist, rubricChecks],
  )
  const pages = Math.max(1, Math.ceil(total / 100))

  function switchKind(nextKind: WritingKind) {
    if (dirty && !window.confirm('Your draft has unsaved changes. Switch writing mode anyway?')) return
    setParams({ kind: nextKind })
    setOffset(0)
    setExamBucket('all')
    setDraftsOnly(false)
    setSelected(null)
  }

  function pickYear(year: number | 'undated' | null) {
    const next = new URLSearchParams(params)
    next.set('kind', kind)
    if (year === null) next.delete('year')
    else next.set('year', String(year))
    setParams(next)
    setOffset(0)
  }

  function choose(prompt: Question) {
    if (selected?.id === prompt.id) return
    if (dirty && !window.confirm('Your draft has unsaved changes. Switch prompts anyway?')) return
    setSelected(prompt)
    if (window.innerWidth < 1024) {
      window.setTimeout(() => {
        workspaceRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }, 60)
    }
  }

  async function save() {
    if (!selected || saving || draftLoading) return
    setSaving(true)
    setSaveMessage('')
    try {
      const result = signedIn
        ? await saveEssayDraft(selected.id, draft)
        : (() => {
            window.localStorage.setItem(browserDraftKey(selected.id), draft)
            return { updated_at: new Date().toISOString() }
          })()
      if (signedIn) {
        try {
          window.localStorage.removeItem(browserDraftKey(selected.id))
        } catch {
          /* ignore */
        }
      }
      setDirty(false)
      const words = countWords(draft)
      setSavedDraftMap((prev) => {
        const next = { ...prev }
        if (words > 0) next[selected.id] = { words, updatedAt: result.updated_at || new Date().toISOString() }
        else delete next[selected.id]
        return next
      })
      setSaveMessage(
        `${signedIn ? 'Saved to your account' : 'Saved in this browser'} · ${new Date(
          result.updated_at || Date.now(),
        ).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`,
      )
    } catch (e) {
      setSaveMessage(e instanceof Error ? e.message : 'Could not save draft. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  async function copyDraft() {
    if (!draft.trim()) return
    const ok = await copyText(draft)
    if (ok) {
      setCopyMessage('Copied!')
      window.setTimeout(() => setCopyMessage(''), 2000)
    } else {
      setCopyMessage('Copy blocked by browser')
    }
  }

  function downloadDraft() {
    if (!selected || !draft.trim()) return
    const yr = promptYearOf(selected) || 'MPSC'
    const header = [
      `${kindMeta.short} Practice · ${shortExamLabel(selected)} (${yr})`,
      chosenSubtopic ? `Chosen Topic: ${chosenSubtopic}` : '',
      `Words: ${wordCount}`,
      '---',
      '',
    ]
      .filter((line, idx, arr) => line !== '' || idx === arr.length - 1)
      .join('\n')
    const blob = new Blob([header + draft], { type: 'text/plain;charset=utf-8' })
    void downloadOrShareFile(blob, `finna-${kind}-${yr}.txt`)
  }

  const savedDraftCount = Object.keys(savedDraftMap).length
  const totalWritingPrompts = catalog
    ? catalog.kinds.essay + catalog.kinds.letter + catalog.kinds.precis + catalog.kinds.comprehension
    : total

  return (
    <div className="mx-auto max-w-shell min-w-0 px-4 pb-24 pt-7 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link to="/library" className="text-sm font-semibold text-link">
          ← Study library
        </Link>
        {catalog?.written_tiers?.objective ? (
          <Link
            to="/bank?mode=written&written_kind=objective"
            className="rounded-pill border border-emerald-500/35 bg-emerald-500/10 px-3 py-1 font-mono text-[11px] font-semibold text-emerald-900 transition hover:border-emerald-600 dark:text-emerald-200"
          >
            ✎ {catalog.written_tiers.objective.toLocaleString('en-IN')} Objective Written Qs in Bank →
          </Link>
        ) : null}
      </div>

      {/* Hero Header */}
      <header className="mt-4 rounded-[20px] border border-amber-600/20 bg-gradient-to-br from-[#F7EFE0] via-[#F3E7D0] to-[#EFE0C2] px-5 py-6 text-[#3F2E18] dark:border-amber-500/25 dark:from-[#231D15] dark:via-[#1E1912] dark:to-[#1A1510] dark:text-[#F4E9D8] sm:px-8 sm:py-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="font-mono text-[11px] font-bold uppercase tracking-[.14em] text-[#8C5C16] dark:text-amber-300">
              Writing Studio · Year-by-Year Past Papers
            </div>
            <h1 className="mt-1.5 font-display text-[clamp(30px,4.5vw,46px)] font-medium leading-[1.1]">
              Essays, Letters &amp; Précis
            </h1>
            <p className="mt-2 max-w-[680px] text-sm leading-relaxed text-[#604B30] dark:text-[#D3C3AA] sm:text-[15px]">
              {kindMeta.hint}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <div className="rounded-xl border border-[#8C5C16]/20 bg-white/70 px-3.5 py-2 dark:border-amber-500/20 dark:bg-black/25">
              <div className="font-mono text-[10px] uppercase tracking-[.08em] text-[#8C5C16] dark:text-amber-300">
                Prompts
              </div>
              <div className="font-mono text-lg font-extrabold">{totalWritingPrompts.toLocaleString('en-IN')}</div>
            </div>
            <div className="rounded-xl border border-[#8C5C16]/20 bg-white/70 px-3.5 py-2 dark:border-amber-500/20 dark:bg-black/25">
              <div className="font-mono text-[10px] uppercase tracking-[.08em] text-[#8C5C16] dark:text-amber-300">
                Your Drafts
              </div>
              <div className="font-mono text-lg font-extrabold">{savedDraftCount}</div>
            </div>
          </div>
        </div>

        {/* 4 Writing Mode Tabs */}
        <div role="tablist" aria-label="Writing format" className="mt-5 flex flex-wrap gap-2">
          {KIND_TABS.map((t) => {
            const count = catalog?.kinds[t.id]
            const active = kind === t.id
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => switchKind(t.id)}
                className={
                  'inline-flex min-h-[40px] items-center gap-2 rounded-pill px-4 py-1.5 text-xs font-bold transition sm:text-sm ' +
                  (active
                    ? 'bg-[#3F2E18] text-[#FFF9EE] shadow-sm dark:bg-amber-400 dark:text-[#1C140A]'
                    : 'border border-[#8C5C16]/25 bg-white/65 text-[#4E3A20] hover:bg-white dark:border-amber-500/25 dark:bg-black/25 dark:text-[#E5D7C0] dark:hover:bg-black/40')
                }
              >
                <span>{t.label}</span>
                {count != null && (
                  <span
                    className={
                      'rounded-full px-2 py-0.5 font-mono text-[11px] ' +
                      (active
                        ? 'bg-white/20 text-inherit dark:bg-black/15'
                        : 'bg-[#8C5C16]/12 text-[#7A4E10] dark:bg-amber-400/15 dark:text-amber-200')
                    }
                  >
                    {count}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      </header>

      {/* Year Timeline Pill Bar */}
      {catalog && catalog.years.length > 0 && (
        <section
          aria-label="Filter prompts by exam year"
          className="mt-5 rounded-2xl border border-hairline bg-card p-3.5 sm:p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[11px] font-bold uppercase tracking-[.08em] text-secondary">
              📅 Browse {kindMeta.label} by Year
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['all', 'All Exams'],
                  ['mcs', 'MCS Main'],
                  ['clerical', 'LDC / UDC'],
                  ['departmental', 'LDE / Dept'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={examBucket === id}
                  onClick={() => setExamBucket(id)}
                  className={
                    'rounded-pill px-2.5 py-1 text-[11px] font-semibold transition ' +
                    (examBucket === id
                      ? 'bg-ink text-paper'
                      : 'border border-hairline bg-paper text-secondary hover:border-ink hover:text-ink')
                  }
                >
                  {label}
                </button>
              ))}
              {savedDraftCount > 0 && (
                <button
                  type="button"
                  aria-pressed={draftsOnly}
                  onClick={() => setDraftsOnly((v) => !v)}
                  className={
                    'rounded-pill px-2.5 py-1 text-[11px] font-semibold transition ' +
                    (draftsOnly
                      ? 'bg-emerald-600 text-white'
                      : 'border border-emerald-500/40 bg-emerald-500/10 text-emerald-800 hover:border-emerald-600 dark:text-emerald-200')
                  }
                >
                  ✓ My Drafts ({savedDraftCount})
                </button>
              )}
            </div>
          </div>

          <div className="mt-3 flex flex-wrap gap-1.5">
            <button
              type="button"
              aria-pressed={selectedYear === null}
              onClick={() => pickYear(null)}
              className={
                'rounded-pill px-3 py-1 font-mono text-xs font-bold transition ' +
                (selectedYear === null
                  ? 'bg-[#8C5C16] text-white shadow-sm dark:bg-amber-400 dark:text-[#1C140A]'
                  : 'border border-hairline bg-paper text-ink hover:border-[#8C5C16]')
              }
            >
              All Years ({catalog.kinds[kind]})
            </button>
            {catalog.years.map((y) => {
              const value: number | 'undated' = y.year === null ? 'undated' : y.year
              const active = selectedYear === value
              return (
                <button
                  key={String(value)}
                  type="button"
                  aria-pressed={active}
                  onClick={() => pickYear(value)}
                  className={
                    'rounded-pill px-3 py-1 font-mono text-xs font-semibold transition ' +
                    (active
                      ? 'bg-[#8C5C16] text-white shadow-sm dark:bg-amber-400 dark:text-[#1C140A]'
                      : 'border border-hairline bg-paper text-secondary hover:border-[#8C5C16] hover:text-ink')
                  }
                >
                  {y.year === null ? 'Undated' : y.year}{' '}
                  <span className="opacity-75">({y.count})</span>
                </button>
              )
            })}
          </div>
        </section>
      )}

      {/* Main Two-Column Studio */}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(300px,.95fr)_minmax(0,1.25fr)]">
        {/* Left: Year-Grouped Prompt Timeline */}
        <section aria-labelledby="essay-prompts-heading" className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="essay-prompts-heading" className="font-display text-xl">
              {selectedYear === null
                ? `${kindMeta.label} by year`
                : selectedYear === 'undated'
                  ? `Undated ${kindMeta.label.toLowerCase()}`
                  : `${selectedYear} ${kindMeta.label}`}
            </h2>
            <span className="font-mono text-xs text-muted">
              {filteredItems.length.toLocaleString('en-IN')} shown
            </span>
          </div>

          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${kindMeta.label.toLowerCase()} (e.g. Mizoram, climate, education, corruption…)`}
            aria-label="Search writing prompts"
            className="mt-3 h-11 w-full rounded-pill border border-hairline bg-card px-4 text-sm placeholder:text-placeholder focus:border-ink focus:outline-none"
          />

          {error && (
            <p role="alert" className="mt-3 rounded-xl border border-mypick/30 bg-mypick/10 p-3 text-sm text-mypick">
              {error}
            </p>
          )}

          {loading ? (
            <div className="mt-4 space-y-3" aria-busy="true">
              {[0, 1, 2, 3].map((n) => (
                <div key={n} className="h-24 animate-pulse rounded-xl border border-hairline bg-card/70" />
              ))}
            </div>
          ) : (
            <div className="mt-4 space-y-5">
              {groupedByYear.map((group) => (
                <div key={group.label} className="min-w-0">
                  <div className="sticky top-14 z-10 flex items-center justify-between rounded-lg border border-hairline/80 bg-paper/95 px-3 py-1.5 backdrop-blur">
                    <span className="font-mono text-xs font-extrabold tracking-wide text-[#8C5C16] dark:text-amber-300">
                      {group.year !== null ? `📅 ${group.label}` : group.label}
                    </span>
                    <span className="font-mono text-[11px] text-muted">
                      {group.prompts.length} {group.prompts.length === 1 ? 'prompt' : 'prompts'}
                    </span>
                  </div>

                  <div className="mt-2 grid grid-cols-1 gap-2.5">
                    {group.prompts.map((prompt) => {
                      const subtopics = extractPromptTopics(prompt.question)
                      const isSelected = selected?.id === prompt.id
                      const saved = savedDraftMap[prompt.id]
                      const wordTarget = detectWordLimit(prompt.question, 0)
                      return (
                        <button
                          key={prompt.id}
                          type="button"
                          onClick={() => choose(prompt)}
                          aria-pressed={isSelected}
                          className={
                            'min-w-0 w-full rounded-[14px] border p-4 text-left transition ' +
                            (isSelected
                              ? 'border-[#8C5C16] bg-[#FFF8EB] shadow-sm dark:border-amber-400 dark:bg-amber-500/12'
                              : 'border-hairline bg-card hover:border-ink')
                          }
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                            <span className="font-mono font-semibold text-secondary">
                              {shortExamLabel(prompt)}
                              {prompt.source_appearance?.qnum ? ` · Q${prompt.source_appearance.qnum}` : ''}
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {wordTarget > 0 && (
                                <span className="rounded-full border border-hairline bg-paper px-2 py-0.5 font-mono text-[10px] text-secondary">
                                  ~{wordTarget}w
                                </span>
                              )}
                              {saved && (
                                <span className="rounded-full bg-emerald-600/15 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-800 dark:text-emerald-200">
                                  ✓ Draft · {saved.words}w
                                </span>
                              )}
                            </div>
                          </div>

                          {subtopics.length >= 2 ? (
                            <div className="mt-2 space-y-1.5">
                              <p className="text-xs font-medium text-secondary">
                                {prompt.question.split('\n')[0].slice(0, 95)}
                              </p>
                              <ul className="flex flex-wrap gap-1.5">
                                {subtopics.slice(0, 4).map((topic, idx) => (
                                  <li
                                    key={idx}
                                    className="max-w-full truncate rounded-lg border border-amber-600/20 bg-amber-500/8 px-2.5 py-1 text-xs font-medium text-ink"
                                    title={topic}
                                  >
                                    {topic}
                                  </li>
                                ))}
                                {subtopics.length > 4 && (
                                  <li className="rounded-lg px-2 py-1 font-mono text-[11px] text-muted">
                                    +{subtopics.length - 4} more
                                  </li>
                                )}
                              </ul>
                            </div>
                          ) : (
                            <span className="mt-2 line-clamp-3 block break-words font-display text-[15px] leading-snug text-ink [overflow-wrap:anywhere]">
                              <SourceQuestionText text={prompt.question_markup ?? prompt.question} />
                            </span>
                          )}
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

          {!loading && !error && !filteredItems.length && (
            <div className="mt-4 rounded-2xl border border-hairline bg-card p-6 text-center text-sm text-secondary">
              <p>No {kindMeta.label.toLowerCase()} match your current year or exam filters.</p>
              <button
                type="button"
                onClick={() => {
                  pickYear(null)
                  setExamBucket('all')
                  setDraftsOnly(false)
                  setQuery('')
                }}
                className="mt-3 rounded-pill border border-hairline bg-paper px-4 py-1.5 text-xs font-semibold text-ink hover:border-ink"
              >
                ↺ Reset filters
              </button>
            </div>
          )}

          {!loading && pages > 1 && (
            <nav aria-label="Prompt pages" className="mt-5 flex items-center justify-between">
              <button
                type="button"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - 100))}
                className="min-h-11 rounded-pill border border-hairline px-3.5 text-xs font-semibold disabled:opacity-40"
              >
                ← Previous
              </button>
              <span className="font-mono text-xs text-muted">
                Page {Math.floor(offset / 100) + 1} of {pages}
              </span>
              <button
                type="button"
                disabled={offset + 100 >= total}
                onClick={() => setOffset(offset + 100)}
                className="min-h-11 rounded-pill border border-hairline px-3.5 text-xs font-semibold disabled:opacity-40"
              >
                Next →
              </button>
            </nav>
          )}
        </section>

        {/* Right: Distraction-Free Writing Workspace */}
        <section
          ref={workspaceRef}
          aria-labelledby="essay-editor-heading"
          className="min-w-0 self-start rounded-[18px] border border-hairline bg-card p-5 lg:sticky lg:top-20"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-mono text-[11px] font-bold uppercase tracking-[.1em] text-[#8C5C16] dark:text-amber-300">
                Your private writing desk
              </div>
              <h2 id="essay-editor-heading" className="mt-0.5 font-display text-xl">
                {selected ? `Draft · ${shortExamLabel(selected)}` : 'Pick a prompt to begin'}
              </h2>
            </div>

            {/* Optional Exam Pacing Timer */}
            <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-hairline bg-paper px-2.5 py-1.5">
              <span
                className={
                  'font-mono text-xs font-extrabold tabular-nums ' +
                  (secondsLeft === 0 ? 'text-wrong-dark' : timerRunning ? 'text-[#8C5C16] dark:text-amber-300' : 'text-ink')
                }
              >
                ⏱ {formatTimer(secondsLeft)}
              </span>
              <button
                type="button"
                onClick={() => setTimerRunning((r) => !r)}
                className="rounded-md border border-hairline bg-card px-2 py-0.5 font-mono text-[11px] font-semibold text-ink hover:border-ink"
              >
                {timerRunning ? 'Pause' : 'Start'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setTimerRunning(false)
                  setSecondsLeft(timerMinutes * 60)
                }}
                className="rounded-md px-1.5 py-0.5 font-mono text-[11px] text-secondary hover:text-ink"
                title="Reset timer"
              >
                ↺
              </button>
              <select
                aria-label="Timer duration in minutes"
                value={timerMinutes}
                onChange={(e) => {
                  const mins = Number(e.target.value)
                  setTimerMinutes(mins)
                  setTimerRunning(false)
                  setSecondsLeft(mins * 60)
                }}
                className="rounded border border-hairline bg-card px-1 py-0.5 font-mono text-[11px] text-secondary"
              >
                {TIMER_PRESETS.map((m) => (
                  <option key={m} value={m}>
                    {m}m
                  </option>
                ))}
              </select>
            </div>
          </div>

          {!selected ? (
            <div className="mt-5 rounded-xl border border-dashed border-hairline bg-paper p-6 text-sm text-secondary">
              <p className="font-medium text-ink">Select any past-paper prompt from the timeline on the left.</p>
              <ul className="mt-3 list-disc space-y-1.5 pl-5 text-xs leading-relaxed">
                <li>Use the year pills above to study recent 2024–2026 trends first.</li>
                <li>Multi-topic prompts let you click the exact sub-topic you want to draft.</li>
                <li>Drafts save privately to your account (or browser if signed out) — no forced auto-grading.</li>
              </ul>
            </div>
          ) : (
            <>
              <div className="mt-4 rounded-xl border border-hairline/80 bg-paper p-4">
                <div className="break-words font-display text-[16px] leading-relaxed text-ink [overflow-wrap:anywhere]">
                  <SourceQuestionText formatEnumerations text={selected.question_markup ?? selected.question} />
                </div>

                {selectedSubtopics.length >= 2 && (
                  <div className="mt-3 border-t border-hairline/70 pt-3">
                    <span className="font-mono text-[10px] font-bold uppercase tracking-[.08em] text-secondary">
                      Focus on one sub-topic (optional):
                    </span>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {selectedSubtopics.map((st, idx) => (
                        <button
                          key={idx}
                          type="button"
                          aria-pressed={chosenSubtopic === st}
                          onClick={() => setChosenSubtopic((prev) => (prev === st ? '' : st))}
                          className={
                            'max-w-full rounded-lg border px-2.5 py-1 text-left text-xs font-medium transition ' +
                            (chosenSubtopic === st
                              ? 'border-[#8C5C16] bg-[#8C5C16] text-white dark:border-amber-400 dark:bg-amber-400 dark:text-[#1C140A]'
                              : 'border-hairline bg-card text-ink hover:border-ink')
                          }
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-hairline/70 pt-2.5 text-xs text-secondary">
                  <span>
                    Source: {selected.source_appearance?.exam || selected.source_appearance?.paper_id.split('/').pop() || 'MPSC paper'}
                    {promptYearOf(selected) ? ` · ${promptYearOf(selected)}` : ''}
                    {selected.source_appearance?.qnum ? ` · Q${selected.source_appearance.qnum}` : ''}
                  </span>
                  {selected.source_appearance?.source_pdf_url && (
                    <a
                      href={`${selected.source_appearance.source_pdf_url}${
                        selected.source_appearance.page ? `#page=${selected.source_appearance.page}` : ''
                      }`}
                      target="_blank"
                      rel="noreferrer"
                      className="font-semibold text-link underline"
                    >
                      Source PDF ↗
                    </a>
                  )}
                  <Link to={`/bank/${selected.id}`} className="font-semibold text-link underline">
                    Full page →
                  </Link>
                </div>
              </div>

              {/* Word Target Progress Bar */}
              <div className="mt-4 rounded-xl border border-hairline bg-paper px-3.5 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-mono font-bold text-ink">
                    {wordCount.toLocaleString('en-IN')} / {wordGoal.toLocaleString('en-IN')} words ({goalPct}%)
                  </span>
                  <label className="flex items-center gap-1.5 font-mono text-[11px] text-secondary">
                    Target:
                    <select
                      aria-label="Word count target"
                      value={wordGoal}
                      onChange={(e) => setWordGoal(Number(e.target.value))}
                      className="rounded border border-hairline bg-card px-1.5 py-0.5 font-mono text-xs text-ink"
                    >
                      {[...new Set([...WORD_GOALS, wordGoal])].sort((a, b) => a - b).map((g) => (
                        <option key={g} value={g}>
                          {g} words
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-hairline/70">
                  <div
                    className={
                      'h-full rounded-full transition-all duration-300 ' +
                      (goalPct >= 100 ? 'bg-emerald-600' : 'bg-[#8C5C16] dark:bg-amber-400')
                    }
                    style={{ width: `${goalPct}%` }}
                  />
                </div>
              </div>

              {chosenSubtopic && (
                <p className="mt-3 rounded-lg bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-950 dark:text-amber-200">
                  Writing on: <strong>{chosenSubtopic}</strong>
                </p>
              )}

              {/* Structure Guide, Theme Angles & Self-Review Rubric */}
              <details className="mt-3 rounded-xl border border-hairline bg-paper px-3.5 py-2.5 text-xs">
                <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 font-semibold text-ink">
                  <span>🧭 {kindMeta.short} Structure Guide &amp; Self-Check Rubric</span>
                  <span className="font-mono text-[11px] font-semibold text-secondary">
                    {checkedRubricCount}/{blueprint.checklist.length} checks · Expand ▾
                  </span>
                </summary>
                <div className="mt-3 space-y-3 border-t border-hairline/70 pt-3">
                  <ol className="space-y-2">
                    {blueprint.steps.map((step) => (
                      <li key={step.label} className="leading-relaxed text-secondary">
                        <strong className="text-ink">{step.label}:</strong> {step.detail}
                      </li>
                    ))}
                  </ol>

                  {angleHints.length > 0 && (
                    <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-amber-950 dark:text-amber-200">
                      <div className="font-mono text-[10px] font-bold uppercase tracking-[.08em]">
                        Suggested exam angles for this prompt
                      </div>
                      <ul className="mt-1 list-disc space-y-1 pl-4 leading-relaxed">
                        {angleHints.map((tip, i) => (
                          <li key={i}>{tip}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div>
                    <div className="font-mono text-[10px] font-bold uppercase tracking-[.08em] text-secondary">
                      Self-check before finishing ({checkedRubricCount}/{blueprint.checklist.length})
                    </div>
                    <div className="mt-1.5 space-y-1.5">
                      {blueprint.checklist.map((item, idx) => (
                        <label key={item} className="flex cursor-pointer items-start gap-2 text-ink">
                          <input
                            type="checkbox"
                            checked={Boolean(rubricChecks[idx])}
                            onChange={(e) =>
                              setRubricChecks((prev) => ({ ...prev, [idx]: e.target.checked }))
                            }
                            className="mt-0.5 h-3.5 w-3.5 rounded accent-[#8C5C16]"
                          />
                          <span className={rubricChecks[idx] ? 'line-through opacity-70' : ''}>{item}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      if (
                        draft.trim() &&
                        !window.confirm('Replace your current draft with the structure template?')
                      ) {
                        return
                      }
                      setDraft(blueprint.template(chosenSubtopic))
                      setDirty(true)
                      setSaveMessage('Structure template inserted — edit and save')
                    }}
                    className="rounded-pill border border-hairline bg-card px-3 py-1.5 font-mono text-[11px] font-bold text-ink hover:border-ink"
                  >
                    + Insert {kindMeta.short.toLowerCase()} outline template
                  </button>
                </div>
              </details>

              <label htmlFor="essay-draft" className="mt-4 block text-sm font-semibold">
                Your response
              </label>
              <textarea
                id="essay-draft"
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value)
                  setDirty(true)
                  setSaveMessage('Unsaved changes')
                }}
                disabled={draftLoading || saving || sessionLoading}
                maxLength={30000}
                rows={14}
                placeholder={
                  kind === 'letter'
                    ? 'Draft the sender address, date, recipient, subject line, body, and sign-off…'
                    : kind === 'precis'
                      ? 'Title:\n\nWrite a concise one-third summary in your own words…'
                      : 'Plan your introduction, 3–4 core arguments with examples/data, and conclusion…'
                }
                className="mt-2 w-full resize-y rounded-[12px] border border-hairline bg-paper p-4 text-base leading-relaxed text-ink focus:border-ink focus:outline-none disabled:opacity-50"
              />

              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                <span>
                  {wordCount} words · {draft.length.toLocaleString('en-IN')}/30,000 chars
                </span>
                <span role="status" className="font-medium text-secondary">
                  {draftLoading || sessionLoading ? 'Loading saved draft…' : copyMessage || saveMessage}
                </span>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={save}
                  disabled={draftLoading || saving || sessionLoading}
                  className="min-h-11 rounded-pill bg-ink px-5 text-sm font-semibold text-paper transition hover:opacity-90 disabled:opacity-50"
                >
                  {saving ? 'Saving…' : 'Save draft'}
                </button>
                <button
                  type="button"
                  onClick={() => void copyDraft()}
                  disabled={!draft.trim()}
                  className="min-h-11 rounded-pill border border-hairline bg-paper px-4 text-xs font-semibold text-ink hover:border-ink disabled:opacity-40"
                >
                  Copy
                </button>
                <button
                  type="button"
                  onClick={downloadDraft}
                  disabled={!draft.trim()}
                  className="min-h-11 rounded-pill border border-hairline bg-paper px-4 text-xs font-semibold text-ink hover:border-ink disabled:opacity-40"
                >
                  Export .txt
                </button>
              </div>

              <p className="mt-3 text-xs leading-relaxed text-muted">
                {signedIn
                  ? 'Drafts save privately to your account across devices.'
                  : 'Guest drafts save in this browser. Sign in to sync across devices.'}{' '}
                Essays are self-assessed using the structure checklist above and are not automatically scored.
              </p>
            </>
          )}
        </section>
      </div>
    </div>
  )
}
