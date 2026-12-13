import { useCallback, useEffect, useMemo, useState } from 'react'
import { clearAdminReadCache, reviewRequest } from '../lib/review'

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']

export interface SolverFilters {
  q: string
  issue: string
  answerStatus: string
  subject: string
  topic: string
  exam: string
  paper: string
  year: string
}

interface PackedQuestion {
  id: string
  appearance_id: string | null
  question: string
  direction?: string | null
  passage?: string | null
  options: (string | null)[]
  current_answer_index: number | null
  current_answer_letter: string | null
  answer_source: string
  answer_status: string | null
  explanation: string
  status: string
  subject_id: string | null
  subject_label: string | null
  topic_label: string | null
  paper_title: string | null
  year: number | null
  qnum: string | null
  page: number | null
  is_official_key: boolean
  blockers: string[]
}

interface ProposedSolution {
  id: string
  answer_index: number | null
  explanation: string
  confidence: 'high' | 'medium' | 'low'
  issue: string | null
  checked: boolean
  preserve_official_key: boolean
}

interface SolverStatus {
  direct_configured: boolean
  provider: string | null
  model: string | null
  chat_batch_ready: boolean
  max_pack: number
  max_direct: number
}

interface ApplyResultRow {
  question_id: string
  status: 'queued' | 'error'
  contribution_id?: string
  publication_id?: string | null
  preserved_official_key?: boolean
  official_key_conflict?: boolean
  message: string
}

/** Robustly parse JSON, fenced JSON, or numbered/ID-based ChatGPT/Gemini chat answers. */
export function parseChatBatchResponse(
  rawText: string,
  packed: PackedQuestion[],
): { matched: Record<string, ProposedSolution>; parseNote: string } {
  const text = rawText.trim()
  if (!text || !packed.length) return { matched: {}, parseNote: '' }

  const byId = new Map<string, PackedQuestion>()
  packed.forEach((q) => byId.set(q.id, q))

  const matched: Record<string, ProposedSolution> = {}

  const addEntry = (
    q: PackedQuestion,
    ansIdx: number | null,
    explanation: string,
    confidence: 'high' | 'medium' | 'low',
    issue: string | null,
  ) => {
    const hardBlockers = q.blockers.filter((b) => b !== 'held')
    const officialConflict =
      q.is_official_key && q.current_answer_index !== null && ansIdx !== null && ansIdx !== q.current_answer_index
    const cleanExplanation = explanation.trim()
    const autoCheck =
      ansIdx !== null &&
      cleanExplanation.length >= 20 &&
      hardBlockers.length === 0 &&
      !issue &&
      !officialConflict &&
      confidence !== 'low'
    matched[q.id] = {
      id: q.id,
      answer_index: ansIdx,
      explanation: cleanExplanation,
      confidence,
      issue,
      checked: autoCheck,
      preserve_official_key: q.is_official_key,
    }
  }

  const parseLetter = (val: unknown, optsLen: number): number | null => {
    if (typeof val === 'number' && Number.isInteger(val) && val >= 0 && val < optsLen) return val
    if (typeof val !== 'string') return null
    const clean = val.trim().toUpperCase()
    if (clean.length === 1 && LETTERS.includes(clean)) {
      const idx = LETTERS.indexOf(clean)
      return idx < optsLen ? idx : null
    }
    const m = clean.match(/(?:OPTION|ANS(?:WER)?|CORRECT)?\s*[:\-–]?\s*\(?([A-H])\)?\b/)
    if (m) {
      const idx = LETTERS.indexOf(m[1])
      return idx >= 0 && idx < optsLen ? idx : null
    }
    return null
  }

  // Strategy 1: JSON array / object (with or without ```json fences)
  let jsonCandidate = text
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fence) jsonCandidate = fence[1].trim()
  let parsedJson: unknown = null
  try {
    parsedJson = JSON.parse(jsonCandidate)
  } catch {
    const arrStart = jsonCandidate.indexOf('[')
    const arrEnd = jsonCandidate.lastIndexOf(']')
    if (arrStart >= 0 && arrEnd > arrStart) {
      try {
        parsedJson = JSON.parse(jsonCandidate.slice(arrStart, arrEnd + 1))
      } catch {
        // fall through to line parser
      }
    }
  }

  if (parsedJson) {
    const arr: unknown[] = Array.isArray(parsedJson)
      ? parsedJson
      : typeof parsedJson === 'object' && parsedJson !== null
        ? Array.isArray((parsedJson as Record<string, unknown>).items)
          ? ((parsedJson as Record<string, unknown>).items as unknown[])
          : Array.isArray((parsedJson as Record<string, unknown>).answers)
            ? ((parsedJson as Record<string, unknown>).answers as unknown[])
            : [parsedJson]
        : []

    arr.forEach((raw, idx) => {
      if (!raw || typeof raw !== 'object') return
      const obj = raw as Record<string, unknown>
      const idStr = String(obj.id || obj.question_id || '').trim()
      const q = (idStr && byId.get(idStr)) || (arr.length === packed.length ? packed[idx] : undefined)
      if (!q) return
      const ansIdx = parseLetter(obj.answer ?? obj.answer_letter ?? obj.answer_index, q.options.length)
      const confRaw = String(obj.confidence || 'medium').toLowerCase()
      const conf: 'high' | 'medium' | 'low' =
        confRaw === 'high' || confRaw === 'low' ? confRaw : 'medium'
      const expl = String(obj.explanation || obj.rationale || obj.reason || '').trim()
      const issueVal = obj.issue && obj.issue !== false ? String(obj.issue).trim() : null
      addEntry(q, ansIdx, expl, conf, issueVal || null)
    })

    const count = Object.keys(matched).length
    if (count > 0) {
      return {
        matched,
        parseNote: `Matched ${count} of ${packed.length} questions from structured JSON.`,
      }
    }
  }

  // Strategy 2: Line / numbered / ID-tagged plain-text fallback
  // e.g. "1. B — Explanation..." or "cq_1234 | B | Explanation..."
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean)
  for (const line of lines) {
    const idMatch = line.match(/(cq_[a-zA-Z0-9_-]+)/)
    let q: PackedQuestion | undefined
    let rest = line
    if (idMatch && byId.has(idMatch[1])) {
      q = byId.get(idMatch[1])
      rest = line.slice(line.indexOf(idMatch[1]) + idMatch[1].length)
    } else {
      const numMatch = line.match(/^(\d{1,2})\s*[.):\-]\s*(.*)$/)
      if (numMatch) {
        const n = Number(numMatch[1]) - 1
        if (n >= 0 && n < packed.length) {
          q = packed[n]
          rest = numMatch[2]
        }
      }
    }
    if (!q) continue
    const ansMatch = rest.match(/(?:answer\s*[:\-]?\s*)?\(?([A-H])\)?(?:\s*[|:\-–—.)]\s*|\s+)(.*)$/i)
    if (!ansMatch) continue
    const ansIdx = LETTERS.indexOf(ansMatch[1].toUpperCase())
    if (ansIdx < 0 || ansIdx >= q.options.length) continue
    addEntry(q, ansIdx, ansMatch[2].trim(), 'medium', null)
  }

  const count = Object.keys(matched).length
  return {
    matched,
    parseNote:
      count > 0
        ? `Matched ${count} of ${packed.length} questions from plain-text chat response.`
        : 'Could not detect question IDs or answers yet — paste the JSON block returned by ChatGPT or Gemini.',
  }
}

/** Extract answer index + explanation from a free-form ChatGPT/Gemini reply for a SINGLE question. */
export function parseSingleChatReply(
  rawText: string,
  optionCount: number,
): { answerIndex: number | null; explanation: string } {
  const text = rawText.trim()
  if (!text) return { answerIndex: null, explanation: '' }

  // Try JSON first
  let jsonCandidate = text
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fence) jsonCandidate = fence[1].trim()
  try {
    const parsed = JSON.parse(jsonCandidate)
    const obj = Array.isArray(parsed) ? parsed[0] : parsed
    if (obj && typeof obj === 'object') {
      const rec = obj as Record<string, unknown>
      const rawAns = String(rec.answer ?? rec.answer_letter ?? '').trim().toUpperCase()
      const idx =
        typeof rec.answer_index === 'number'
          ? rec.answer_index
          : LETTERS.indexOf(rawAns.replace(/[^A-H]/g, '').slice(0, 1))
      return {
        answerIndex: idx >= 0 && idx < optionCount ? idx : null,
        explanation: String(rec.explanation || '').trim(),
      }
    }
  } catch {
    // Plain-text extraction
  }

  const explicit =
    text.match(/(?:correct\s+)?(?:answer|option)\s*(?:is|:|\-)\s*\*?\*?\(?([A-H])\)?\*?\*?/i) ||
    text.match(/^\s*\*?\*?\(?([A-H])\)?\*?\*?(?:\s*[:.\-–—)]|\s)/)
  let answerIndex: number | null = null
  if (explicit) {
    const idx = LETTERS.indexOf(explicit[1].toUpperCase())
    if (idx >= 0 && idx < optionCount) answerIndex = idx
  }
  const cleanedExplanation = text
    .replace(/```[\s\S]*?```/g, '')
    .replace(/\*\*/g, '')
    .trim()
  return { answerIndex, explanation: cleanedExplanation }
}

export default function ControlCentreQuickSolver({
  open,
  selectedIds,
  filters,
  mfaRequired,
  onClose,
  onApplied,
}: {
  open: boolean
  selectedIds: string[]
  filters: SolverFilters
  mfaRequired: boolean
  onClose: () => void
  onApplied: (summary: string) => void
}) {
  const [status, setStatus] = useState<SolverStatus | null>(null)
  const [batchSize, setBatchSize] = useState<10 | 25 | 50>(25)
  const [batchOffset, setBatchOffset] = useState(0)
  const [customInstruction, setCustomInstruction] = useState('')
  const [packing, setPacking] = useState(false)
  const [packError, setPackError] = useState('')
  const [packed, setPacked] = useState<PackedQuestion[]>([])
  const [promptText, setPromptText] = useState('')
  const [copied, setCopied] = useState(false)

  const [pasteInput, setPasteInput] = useState('')
  const [parseNote, setParseNote] = useState('')
  const [proposals, setProposals] = useState<Record<string, ProposedSolution>>({})
  const [directBusy, setDirectBusy] = useState(false)
  const [directError, setDirectError] = useState('')
  const [showApiTip, setShowApiTip] = useState(false)

  const [releaseHolds, setReleaseHolds] = useState(false)
  const [applying, setApplying] = useState(false)
  const [applyError, setApplyError] = useState('')
  const [applyResults, setApplyResults] = useState<{
    applied: number
    errors: number
    total: number
    results: ApplyResultRow[]
  } | null>(null)

  useEffect(() => {
    if (!open) return
    let live = true
    reviewRequest<SolverStatus>('/admin/cc/solver/status')
      .then((s) => {
        if (live) setStatus(s)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [open])

  const loadBatch = useCallback(
    async (size: number, offsetVal: number) => {
      setPacking(true)
      setPackError('')
      setDirectError('')
      setApplyError('')
      setApplyResults(null)
      setPasteInput('')
      setParseNote('')
      setProposals({})
      try {
        const payload: Record<string, unknown> = {
          limit: size,
          offset: offsetVal,
          custom_instruction: customInstruction.trim(),
        }
        if (selectedIds.length > 0) {
          payload.question_ids = selectedIds.slice(0, 50)
        } else {
          payload.q = filters.q
          const validIssues = ['all', 'missing', 'disputed', 'missing-explanation', 'defect', 'held', 'unverified']
          payload.issue = validIssues.includes(filters.issue) ? filters.issue : 'all'
          if (filters.answerStatus) payload.answer_status = filters.answerStatus
          if (filters.subject) payload.subject_id = filters.subject
          if (filters.topic) payload.topic_id = filters.topic
          if (filters.exam) payload.exam_id = filters.exam
          if (filters.paper) payload.paper_id = filters.paper
          if (/^\d{4}$/.test(filters.year)) payload.year = Number(filters.year)
        }
        const res = await reviewRequest<{ count: number; items: PackedQuestion[]; prompt: string }>(
          '/admin/cc/solver/pack',
          payload,
        )
        setPacked(res.items || [])
        setPromptText(res.prompt || '')
      } catch (e) {
        setPackError(e instanceof Error ? e.message : 'Could not load questions for batch solving')
      } finally {
        setPacking(false)
      }
    },
    [selectedIds, filters, customInstruction],
  )

  useEffect(() => {
    if (!open) return
    setBatchOffset(0)
    void loadBatch(selectedIds.length > 0 ? Math.min(50, selectedIds.length) : batchSize, 0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  function handlePasteChange(val: string) {
    setPasteInput(val)
    if (!val.trim()) {
      setProposals({})
      setParseNote('')
      return
    }
    const { matched, parseNote: note } = parseChatBatchResponse(val, packed)
    setProposals(matched)
    setParseNote(note)
  }

  async function handleCopyPrompt() {
    if (!promptText) return
    try {
      await navigator.clipboard.writeText(promptText)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2500)
    } catch {
      setPackError('Clipboard blocked by browser — select the prompt text below manually.')
    }
  }

  async function handleDirectSolve() {
    if (!packed.length || directBusy) return
    setDirectBusy(true)
    setDirectError('')
    try {
      const targetIds = packed.slice(0, 25).map((q) => q.id)
      const res = await reviewRequest<{
        provider: string
        model: string
        solved: number
        requested: number
        items: {
          id: string
          answer_index: number | null
          explanation: string
          confidence: 'high' | 'medium' | 'low'
          issue: string | null
        }[]
      }>('/admin/cc/solver/direct', {
        question_ids: targetIds,
        custom_instruction: customInstruction.trim(),
      })
      const byId = new Map(packed.map((q) => [q.id, q]))
      const next: Record<string, ProposedSolution> = {}
      for (const item of res.items || []) {
        const q = byId.get(item.id)
        if (!q) continue
        const hardBlockers = q.blockers.filter((b) => b !== 'held')
        const officialConflict =
          q.is_official_key &&
          q.current_answer_index !== null &&
          item.answer_index !== null &&
          item.answer_index !== q.current_answer_index
        next[q.id] = {
          id: q.id,
          answer_index: item.answer_index,
          explanation: (item.explanation || '').trim(),
          confidence: item.confidence,
          issue: item.issue,
          checked:
            item.answer_index !== null &&
            (item.explanation || '').trim().length >= 20 &&
            hardBlockers.length === 0 &&
            !item.issue &&
            !officialConflict &&
            item.confidence !== 'low',
          preserve_official_key: q.is_official_key,
        }
      }
      setProposals(next)
      setParseNote(
        `Solved ${res.solved} of ${res.requested} questions directly via ${res.provider} (${res.model}). Review below and publish.`,
      )
    } catch (e) {
      setDirectError(e instanceof Error ? e.message : 'Direct AI solve failed')
    } finally {
      setDirectBusy(false)
    }
  }

  const matchedList = useMemo(
    () => packed.filter((q) => Boolean(proposals[q.id])).map((q) => ({ q, p: proposals[q.id] })),
    [packed, proposals],
  )

  const checkedList = useMemo(
    () =>
      matchedList.filter(
        ({ p }) => p.checked && p.answer_index !== null && p.explanation.trim().length >= 20,
      ),
    [matchedList],
  )

  const heldInPacked = useMemo(() => packed.filter((q) => q.status === 'held').length, [packed])
  const officialInPacked = useMemo(() => packed.filter((q) => q.is_official_key).length, [packed])
  const conflictCount = useMemo(
    () =>
      matchedList.filter(
        ({ q, p }) =>
          q.is_official_key &&
          q.current_answer_index !== null &&
          p.answer_index !== null &&
          p.answer_index !== q.current_answer_index,
      ).length,
    [matchedList],
  )

  function toggleProposal(id: string, patch: Partial<ProposedSolution>) {
    setProposals((prev) => (prev[id] ? { ...prev, [id]: { ...prev[id], ...patch } } : prev))
  }

  function selectAllClean(onlyHigh = false) {
    setProposals((prev) => {
      const next = { ...prev }
      for (const q of packed) {
        const p = next[q.id]
        if (!p) continue
        const hardBlockers = q.blockers.filter((b) => (releaseHolds ? b !== 'held' : true))
        const ok =
          p.answer_index !== null &&
          p.explanation.trim().length >= 20 &&
          hardBlockers.length === 0 &&
          !p.issue &&
          (!onlyHigh || p.confidence === 'high')
        next[q.id] = { ...p, checked: ok }
      }
      return next
    })
  }

  async function handlePublishBatch() {
    if (!checkedList.length || applying) return
    setApplying(true)
    setApplyError('')
    setApplyResults(null)
    try {
      const payload = {
        items: checkedList.map(({ q, p }) => ({
          question_id: q.id,
          appearance_id: q.appearance_id,
          answer_index: p.answer_index!,
          explanation: p.explanation.trim(),
          preserve_official_key: p.preserve_official_key,
          release_hold: releaseHolds && q.status === 'held',
          reason: 'Owner-reviewed AI-assisted solution verified in Control Centre batch solver',
        })),
      }
      const res = await reviewRequest<{
        applied: number
        errors: number
        total: number
        results: ApplyResultRow[]
      }>('/admin/cc/solver/apply', payload)
      setApplyResults(res)
      clearAdminReadCache()
      if (res.applied > 0) {
        onApplied(
          `Queued ${res.applied} verified ${res.applied === 1 ? 'answer' : 'answers'} for publication` +
            (res.errors ? ` (${res.errors} skipped — see drawer)` : ''),
        )
      }
    } catch (e) {
      setApplyError(e instanceof Error ? e.message : 'Batch publish failed')
    } finally {
      setApplying(false)
    }
  }

  if (!open) return null

  return (
    <div className="cc-drawer-backdrop" role="dialog" aria-modal="true" aria-label="AI Solve & Chat Batch Workbench">
      <div className="cc-drawer" style={{ width: 'min(920px, 96vw)' }}>
        <div className="cc-drawer-head">
          <div>
            <strong>AI Solve &amp; ChatGPT / Gemini Batch Workbench</strong>
            <div className="mt-0.5 text-xs text-[#6B6356]">
              Solve 10–50 questions at once via ChatGPT/Gemini copy-paste or built-in AI API, review diffs, and publish through Finna&apos;s audited pipeline.
            </div>
          </div>
          <button type="button" className="cc-ghost-btn" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="cc-drawer-body space-y-4">
          {mfaRequired && (
            <div className="rounded-[8px] border border-[#B86B00] bg-[#FFF8EA] p-3 text-xs text-[#5B3D08]">
              Staff MFA verification is needed before publishing. You can still pack &amp; solve questions right now, then verify in Account security to publish.
            </div>
          )}

          {/* Step 1: Pack controls */}
          <div className="rounded-[10px] border border-[#E2D9C5] bg-[#FFFDF9] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[11px] uppercase tracking-wider text-[#6B6356]">
                  1. Batch Source
                </span>
                {selectedIds.length > 0 ? (
                  <span className="rounded-full bg-[#E4ECFF] px-2.5 py-0.5 text-xs font-semibold text-[#1A3FA3]">
                    {Math.min(50, selectedIds.length)} checked rows
                  </span>
                ) : (
                  <div className="flex items-center gap-1">
                    {([10, 25, 50] as const).map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => {
                          setBatchSize(sz)
                          setBatchOffset(0)
                          void loadBatch(sz, 0)
                        }}
                        className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                          batchSize === sz
                            ? 'bg-[#1D1B18] text-[#F5F0E6]'
                            : 'border border-[#D8CEBA] bg-[#FBF7EE] text-[#4A443A]'
                        }`}
                      >
                        {sz} Qs
                      </button>
                    ))}
                    <button
                      type="button"
                      disabled={packing}
                      onClick={() => {
                        const nextOffset = batchOffset + batchSize
                        setBatchOffset(nextOffset)
                        void loadBatch(batchSize, nextOffset)
                      }}
                      className="ml-1 rounded-full border border-[#D8CEBA] bg-[#FFFDF9] px-2.5 py-1 text-xs font-semibold text-[#1C1915]"
                    >
                      Next {batchSize} →
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs text-[#6B6356]">
                {packing ? (
                  <span>Packing questions…</span>
                ) : (
                  <>
                    <strong>{packed.length} MCQs ready</strong>
                    {heldInPacked > 0 && <span>· {heldInPacked} held</span>}
                    {officialInPacked > 0 && <span>· {officialInPacked} official keys protected</span>}
                  </>
                )}
              </div>
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={customInstruction}
                onChange={(e) => setCustomInstruction(e.target.value)}
                placeholder="Optional solver note (e.g. Focus on MPSC syllabus, keep explanations concise 2 sentences)"
                className="min-w-[260px] flex-1 rounded-[7px] border border-[#D8CEBA] bg-[#FBF8F1] px-2.5 py-1.5 text-xs"
              />
              <button
                type="button"
                disabled={packing}
                onClick={() =>
                  void loadBatch(
                    selectedIds.length > 0 ? Math.min(50, selectedIds.length) : batchSize,
                    batchOffset,
                  )
                }
                className="rounded-[7px] border border-[#D8CEBA] bg-[#FBF7EE] px-3 py-1.5 text-xs font-semibold text-[#1C1915]"
              >
                ↻ Rebuild prompt
              </button>
            </div>

            {packError && <p className="mt-2 text-xs font-semibold text-[#99291A]">{packError}</p>}
          </div>

          {/* Step 2: Solve via ChatGPT/Gemini Copy-Paste OR Built-in API */}
          <div className="grid gap-3 md:grid-cols-2">
            {/* Path A: Copy/Paste ChatGPT or Gemini */}
            <div className="rounded-[10px] border border-[#E2D9C5] bg-[#FFFDF9] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="font-mono text-[10.5px] uppercase tracking-wider text-[#185A30]">
                    Mode A · Works Now (Free)
                  </span>
                  <h3 className="text-sm font-bold text-[#1C1915]">ChatGPT / Gemini Copy-Paste</h3>
                </div>
                <button
                  type="button"
                  disabled={!promptText || packing}
                  onClick={() => void handleCopyPrompt()}
                  className="rounded-[8px] bg-[#1D1B18] px-3 py-2 text-xs font-semibold text-[#FFC83D] disabled:opacity-40"
                >
                  {copied ? '✓ Copied Prompt!' : `Copy Prompt (${packed.length} Qs)`}
                </button>
              </div>
              <p className="mt-1.5 text-xs text-[#6B6356]">
                1) Click <strong>Copy Prompt</strong> → 2) Paste into ChatGPT or Gemini chat → 3) Paste the reply below.
              </p>
              <textarea
                rows={5}
                value={pasteInput}
                onChange={(e) => handlePasteChange(e.target.value)}
                placeholder='Paste ChatGPT or Gemini response here (JSON block or numbered answers like "1. B — explanation...")'
                className="mt-2 w-full rounded-[8px] border border-[#CFC5B2] bg-[#FBF8F1] p-2.5 font-mono text-xs leading-relaxed"
              />
              {parseNote && (
                <div className="mt-1.5 text-xs font-medium text-[#1A3FA3]">{parseNote}</div>
              )}
            </div>

            {/* Path B: Built-In 1-Click AI API */}
            <div className="rounded-[10px] border border-[#E2D9C5] bg-[#FBF7EE] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="font-mono text-[10.5px] uppercase tracking-wider text-[#7E4800]">
                    Mode B · 1-Click Built-In API
                  </span>
                  <h3 className="text-sm font-bold text-[#1C1915]">Direct Server AI Solve</h3>
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                    status?.direct_configured
                      ? 'bg-[#DEF3E5] text-[#185A30]'
                      : 'bg-[#EBE3D3] text-[#6B6356]'
                  }`}
                >
                  {status?.direct_configured ? `${status.provider} ready` : 'API key not set'}
                </span>
              </div>

              <p className="mt-1.5 text-xs text-[#6B6356]">
                {status?.direct_configured
                  ? `Connected to ${status.provider} (${status.model}). Solves up to 25 questions in one click right inside Finna.`
                  : 'Add one Gemini or OpenAI key on Oracle to enable zero-copy-paste 1-click solving inside Finna.'}
              </p>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!status?.direct_configured || !packed.length || directBusy}
                  onClick={() => void handleDirectSolve()}
                  className="rounded-[8px] bg-[#FFC83D] px-3.5 py-2 text-xs font-bold text-[#1D1B18] disabled:opacity-40"
                >
                  {directBusy
                    ? 'Solving via AI…'
                    : `Auto-Solve ${Math.min(25, packed.length)} Qs via API`}
                </button>
                {!status?.direct_configured && (
                  <button
                    type="button"
                    onClick={() => setShowApiTip((v) => !v)}
                    className="text-xs font-semibold text-[#2557D6] underline"
                  >
                    {showApiTip ? 'Hide setup' : 'How to enable 1-click API'}
                  </button>
                )}
              </div>

              {directError && (
                <p className="mt-2 text-xs font-semibold text-[#99291A]">{directError}</p>
              )}

              {showApiTip && !status?.direct_configured && (
                <pre className="mt-2.5 overflow-x-auto rounded-[7px] bg-[#1D1B18] p-2.5 font-mono text-[11px] text-[#F5F0E6]">
{`# Add to /etc/mpsc/db.env on Oracle, then restart ism-api:
SOLVER_GEMINI_API_KEY=your_gemini_key
SOLVER_GEMINI_MODEL=gemini-2.5-flash`}
                </pre>
              )}

              {promptText && (
                <details className="mt-3">
                  <summary className="cursor-pointer text-xs font-semibold text-[#6B6356]">
                    Preview generated prompt ({promptText.length.toLocaleString()} chars)
                  </summary>
                  <pre className="mt-1.5 max-h-40 overflow-auto rounded-[7px] border border-[#E2D9C5] bg-[#FFFDF9] p-2 font-mono text-[10.5px] whitespace-pre-wrap text-[#1C1915]">
                    {promptText}
                  </pre>
                </details>
              )}
            </div>
          </div>

          {/* Step 3: Side-by-Side Diff & Verification Table */}
          {matchedList.length > 0 && (
            <div className="rounded-[10px] border border-[#E2D9C5] bg-[#FFFDF9] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFE8D9] pb-2.5">
                <div>
                  <span className="font-mono text-[11px] uppercase tracking-wider text-[#6B6356]">
                    2. Review &amp; Approve ({checkedList.length} of {matchedList.length} selected)
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => selectAllClean(false)}
                    className="rounded-full border border-[#D8CEBA] bg-[#FBF7EE] px-2.5 py-1 font-semibold text-[#1C1915]"
                  >
                    Select all clean
                  </button>
                  <button
                    type="button"
                    onClick={() => selectAllClean(true)}
                    className="rounded-full border border-[#D8CEBA] bg-[#FBF7EE] px-2.5 py-1 font-semibold text-[#185A30]"
                  >
                    High confidence only
                  </button>
                  {conflictCount > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setProposals((prev) => {
                          const next = { ...prev }
                          for (const q of packed) {
                            const p = next[q.id]
                            if (!p) continue
                            const isConflict =
                              q.is_official_key &&
                              q.current_answer_index !== null &&
                              p.answer_index !== null &&
                              p.answer_index !== q.current_answer_index
                            if (isConflict && p.explanation.trim().length >= 20) {
                              next[q.id] = { ...p, checked: true, preserve_official_key: true }
                            }
                          }
                          return next
                        })
                      }
                      className="rounded-full border border-[#B86B00] bg-[#FFF8EA] px-2.5 py-1 font-semibold text-[#7E4800]"
                    >
                      Approve provisional on conflicts ({conflictCount})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setProposals((prev) => {
                        const next = { ...prev }
                        for (const k of Object.keys(next)) next[k] = { ...next[k], checked: false }
                        return next
                      })
                    }
                    className="rounded-full border border-[#D8CEBA] px-2.5 py-1 text-[#6B6356]"
                  >
                    Clear
                  </button>
                  {heldInPacked > 0 && (
                    <label className="ml-2 flex items-center gap-1.5 font-medium text-[#7E4800]">
                      <input
                        type="checkbox"
                        checked={releaseHolds}
                        onChange={(e) => setReleaseHolds(e.target.checked)}
                      />
                      Auto-release holds
                    </label>
                  )}
                </div>
              </div>

              <div className="mt-3 max-h-[380px] space-y-2.5 overflow-y-auto pr-1">
                {matchedList.map(({ q, p }) => {
                  const proposedLetter =
                    p.answer_index !== null && p.answer_index < LETTERS.length
                      ? LETTERS[p.answer_index]
                      : '?'
                  const officialConflict =
                    q.is_official_key &&
                    q.current_answer_index !== null &&
                    p.answer_index !== null &&
                    p.answer_index !== q.current_answer_index
                  const explShort = p.explanation.trim().length < 20
                  return (
                    <div
                      key={q.id}
                      className={`rounded-[9px] border p-3 ${
                        p.checked
                          ? 'border-[#248046] bg-[#F7FBF8]'
                          : 'border-[#E2D9C5] bg-[#FFFDF9]'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <label className="flex flex-1 cursor-pointer items-start gap-2.5">
                          <input
                            type="checkbox"
                            className="mt-1"
                            checked={p.checked}
                            onChange={(e) => toggleProposal(q.id, { checked: e.target.checked })}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-[#6B6356]">
                              <strong>{q.id}</strong>
                              {q.paper_title && <span>· {q.paper_title}</span>}
                              {q.year && <span>({q.year})</span>}
                              <span
                                className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                                  p.confidence === 'high'
                                    ? 'bg-[#DEF3E5] text-[#185A30]'
                                    : p.confidence === 'medium'
                                      ? 'bg-[#E4ECFF] text-[#1A3FA3]'
                                      : 'bg-[#F9EBD0] text-[#7E4800]'
                                }`}
                              >
                                {p.confidence}
                              </span>
                              {q.status === 'held' && (
                                <span className="rounded-full bg-[#FBE3DE] px-1.5 py-0.5 text-[10px] font-semibold text-[#99291A]">
                                  HELD
                                </span>
                              )}
                              {officialConflict && (
                                <span className="rounded-full bg-[#FFF8EA] px-1.5 py-0.5 text-[10px] font-semibold text-[#B86B00]">
                                  OFFICIAL KEY CONFLICT
                                </span>
                              )}
                            </div>
                            <p className="mt-1 text-xs font-medium text-[#1C1915]">
                              {q.question.slice(0, 180)}
                              {q.question.length > 180 ? '…' : ''}
                            </p>
                          </div>
                        </label>

                        {/* Current -> Proposed answer selector */}
                        <div className="flex items-center gap-1">
                          <span className="font-mono text-[11px] text-[#6B6356]">
                            {q.current_answer_letter || '—'} →
                          </span>
                          {q.options.map((opt, idx) => {
                            const letter = LETTERS[idx] || String(idx + 1)
                            const active = p.answer_index === idx
                            return (
                              <button
                                key={letter}
                                type="button"
                                title={opt || ''}
                                onClick={() => toggleProposal(q.id, { answer_index: idx })}
                                className={`h-7 w-7 rounded-full font-mono text-xs font-bold ${
                                  active
                                    ? 'bg-[#248046] text-white'
                                    : 'border border-[#CFC5B2] bg-[#FBF7EE] text-[#4A443A]'
                                }`}
                              >
                                {letter}
                              </button>
                            )
                          })}
                        </div>
                      </div>

                      {p.answer_index !== null && q.options[p.answer_index] && (
                        <div className="mt-1.5 pl-6 text-xs text-[#185A30]">
                          Selected ({proposedLetter}): <strong>{q.options[p.answer_index]}</strong>
                        </div>
                      )}

                      {officialConflict && (
                        <div className="mt-1.5 rounded-[7px] border border-[#E6B86A] bg-[#FFF8EA] px-2.5 py-1.5 pl-6 text-[11.5px] text-[#5B3D08]">
                          <strong>Official key ({q.current_answer_letter}) differs from provisional solution ({proposedLetter}).</strong>{' '}
                          Keeping <em>Preserve official examiner key</em> checked retains the official key untouched, publishes your provisional worked solution alongside it, and holds the question from auto-scoring.
                        </div>
                      )}

                      {q.blockers.length > 0 && (
                        <div className="mt-1.5 pl-6 text-[11px] font-medium text-[#99291A]">
                          Pre-check flags: {q.blockers.join(', ')}
                        </div>
                      )}

                      {p.issue && (
                        <div className="mt-1.5 rounded bg-[#FFF8EA] px-2.5 py-1 pl-6 text-[11px] text-[#7E4800]">
                          AI flagged issue: {p.issue}
                        </div>
                      )}

                      <div className="mt-2 pl-6">
                        <textarea
                          rows={2}
                          value={p.explanation}
                          onChange={(e) => toggleProposal(q.id, { explanation: e.target.value })}
                          className="w-full rounded-[6px] border border-[#D8CEBA] bg-white p-2 text-xs leading-relaxed"
                          placeholder="Worked explanation (minimum 20 characters)…"
                        />
                        <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <span className={explShort ? 'font-semibold text-[#99291A]' : 'text-[#6B6356]'}>
                            {explShort
                              ? `Needs at least 20 characters (${p.explanation.trim().length}/20)`
                              : `${p.explanation.trim().length} chars`}
                          </span>
                          {q.is_official_key && (
                            <label className="flex items-center gap-1 text-[#7E4800]">
                              <input
                                type="checkbox"
                                checked={p.preserve_official_key}
                                onChange={(e) =>
                                  toggleProposal(q.id, { preserve_official_key: e.target.checked })
                                }
                              />
                              Preserve official examiner key
                            </label>
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* Publish receipts */}
          {applyError && (
            <div className="rounded-[8px] border border-[#E5A59A] bg-[#FBE3DE] p-3 text-xs font-semibold text-[#99291A]">
              {applyError}
            </div>
          )}
          {applyResults && (
            <div className="rounded-[10px] border border-[#8CB89A] bg-[#DEF3E5] p-3.5 text-xs text-[#185A30]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong>
                  Published batch: {applyResults.applied} queued · {applyResults.errors} skipped/errors
                </strong>
                {selectedIds.length === 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const nextOffset = batchOffset + batchSize
                      setBatchOffset(nextOffset)
                      void loadBatch(batchSize, nextOffset)
                    }}
                    className="rounded-full bg-[#1D1B18] px-3 py-1 font-semibold text-[#FFC83D]"
                  >
                    Load next {batchSize} questions →
                  </button>
                )}
              </div>
              {applyResults.results.some((r) => r.status === 'error') && (
                <ul className="mt-2 list-disc space-y-1 pl-4 text-[#99291A]">
                  {applyResults.results
                    .filter((r) => r.status === 'error')
                    .map((r) => (
                      <li key={r.question_id}>
                        <code>{r.question_id}</code>: {r.message}
                      </li>
                    ))}
                </ul>
              )}
            </div>
          )}
        </div>

        <div className="cc-drawer-foot">
          <button type="button" className="cc-ghost-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            disabled={!checkedList.length || applying || mfaRequired}
            onClick={() => void handlePublishBatch()}
            className="rounded-[8px] bg-[#1D1B18] px-4 py-2 text-xs font-bold text-[#FFC83D] disabled:opacity-40"
          >
            {applying
              ? `Publishing ${checkedList.length}…`
              : `Publish ${checkedList.length} verified ${checkedList.length === 1 ? 'answer' : 'answers'}`}
          </button>
        </div>
      </div>
    </div>
  )
}
