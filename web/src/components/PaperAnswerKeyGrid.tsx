import { useEffect, useMemo, useState } from 'react'
import type { PaperQuestion } from '../lib/api'
import { reviewRequest, reviewSession } from '../lib/review'

export interface GridAnswerEntry {
  canonical_id?: string
  answer_index: number | null
  answer_text: string | null
  answer_source: string
  explanation: string | null
}

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F']

/** Parse either numbered pairs ("1-A 2. B 3:C") or a plain letter sequence ("A B C D ..."). */
export function parsePastedAnswerKey(
  raw: string,
  questions: { qnum: string | null; appearance_id: string; optionCount: number }[],
): Record<string, number> {
  const result: Record<string, number> = {}
  const text = raw.trim()
  if (!text) return result

  // Try numbered format first: "1-A", "1. B", "1) C", "Q1: D", "1 A"
  const numbered = Array.from(text.matchAll(/(?:^|[\s,;|\n])q?(\d{1,3})\s*[:.\-)\s]\s*([a-fA-F])(?=$|[\s,;|\n])/g))
  if (numbered.length >= 2) {
    const byNum = new Map<string, { appearance_id: string; optionCount: number }>()
    questions.forEach((q, idx) => {
      const key = (q.qnum || String(idx + 1)).replace(/\D+/g, '')
      if (key && !byNum.has(key)) byNum.set(key, q)
    })
    for (const m of numbered) {
      const num = String(parseInt(m[1], 10))
      const letterIdx = LETTERS.indexOf(m[2].toUpperCase())
      const target = byNum.get(num)
      if (target && letterIdx >= 0 && letterIdx < target.optionCount) {
        result[target.appearance_id] = letterIdx
      }
    }
    return result
  }

  // Fallback: plain sequence of letters "A B C D ..."
  const tokens = text
    .toUpperCase()
    .split(/[\s,;|]+/)
    .filter((t) => /^[A-F]$/.test(t))
  tokens.forEach((tok, idx) => {
    const target = questions[idx]
    const letterIdx = LETTERS.indexOf(tok)
    if (target && letterIdx >= 0 && letterIdx < target.optionCount) {
      result[target.appearance_id] = letterIdx
    }
  })
  return result
}

export default function PaperAnswerKeyGrid({
  paperId,
  paperTitle,
  questions,
  initialAnswers,
  onSaved,
  onClose,
}: {
  paperId: string
  paperTitle: string
  questions: PaperQuestion[]
  initialAnswers: Record<string, GridAnswerEntry>
  onSaved: (updatedCount: number, answers: Record<string, GridAnswerEntry>) => void
  onClose: () => void
}) {
  const mcqs = useMemo(
    () => questions.filter((q) => q.type === 'mcq' && q.options.length >= 2),
    [questions],
  )
  const [stored, setStored] = useState<Record<string, GridAnswerEntry>>(initialAnswers)
  const [draft, setDraft] = useState<Record<string, number | null>>({})
  const [answerSource, setAnswerSource] = useState<'official' | 'key' | 'derived'>('official')
  const [missingOnly, setMissingOnly] = useState(false)
  const [pasteOpen, setPasteOpen] = useState(false)
  const [pasteText, setPasteText] = useState('')
  const [loading, setLoading] = useState(Object.keys(initialAnswers).length === 0)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [mfaRequired, setMfaRequired] = useState(false)

  useEffect(() => {
    let live = true
    reviewSession()
      .then((s) => {
        if (live) setMfaRequired(Boolean(s.mfa_required))
      })
      .catch(() => {})

    if (Object.keys(initialAnswers).length > 0) {
      setStored(initialAnswers)
      setLoading(false)
      return () => {
        live = false
      }
    }

    setLoading(true)
    reviewRequest<{ answers: Record<string, GridAnswerEntry> }>(
      `/admin/cc/paper-answers?paper_id=${encodeURIComponent(paperId)}`,
    )
      .then((res) => {
        if (live) setStored(res.answers || {})
      })
      .catch((err) => {
        if (live) setError((err as Error).message || 'Could not load current answers.')
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    return () => {
      live = false
    }
  }, [paperId, initialAnswers])

  const currentVal = (aid: string): number | null => {
    if (aid in draft) return draft[aid]
    return stored[aid]?.answer_index ?? null
  }

  const changedItems = useMemo(() => {
    return mcqs
      .filter((q) => {
        if (!(q.appearance_id in draft)) return false
        const prev = stored[q.appearance_id]?.answer_index ?? null
        return draft[q.appearance_id] !== prev
      })
      .map((q) => ({
        canonical_id: q.id,
        appearance_id: q.appearance_id,
        answer_index: draft[q.appearance_id],
      }))
  }, [mcqs, draft, stored])

  const visibleMcqs = useMemo(() => {
    if (!missingOnly) return mcqs
    return mcqs.filter((q) => (stored[q.appearance_id]?.answer_index ?? null) === null)
  }, [mcqs, missingOnly, stored])

  const missingCount = useMemo(
    () => mcqs.filter((q) => (stored[q.appearance_id]?.answer_index ?? null) === null).length,
    [mcqs, stored],
  )

  function handleApplyPaste() {
    const parsed = parsePastedAnswerKey(
      pasteText,
      mcqs.map((q) => ({
        qnum: q.qnum,
        appearance_id: q.appearance_id,
        optionCount: q.options.length,
      })),
    )
    const count = Object.keys(parsed).length
    if (count === 0) {
      setError('Could not read any answers. Try pasting format like: 1-A 2-B 3-C or A B C D')
      return
    }
    setError('')
    setDraft((prev) => ({ ...prev, ...parsed }))
    setPasteOpen(false)
    setPasteText('')
  }

  async function handleSaveAll() {
    if (!changedItems.length || saving) return
    setSaving(true)
    setError('')
    try {
      const res = await reviewRequest<{
        updated: number
        answers: Record<string, GridAnswerEntry>
      }>('/admin/cc/paper-answers/bulk', {
        paper_id: paperId,
        answer_source: answerSource,
        updates: changedItems,
      })
      const merged = { ...stored, ...(res.answers || {}) }
      setStored(merged)
      setDraft({})
      onSaved(res.updated, merged)
    } catch (err) {
      setError((err as Error).message || 'Could not save answer key.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section
      aria-label="Quick answer key grid"
      className="mt-3 rounded-[14px] border-2 border-ink/80 bg-paper p-3.5 shadow-sm sm:p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-3">
        <div>
          <h2 className="text-sm font-bold text-ink">Quick Answer Key Grid · {paperTitle}</h2>
          <p className="text-xs text-secondary">
            Tap A / B / C / D down the list (or paste an answer key), then click Save once.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPasteOpen((v) => !v)}
            className="min-h-8 rounded-md border border-hairline bg-card px-2.5 text-xs font-semibold text-ink hover:border-ink"
          >
            {pasteOpen ? 'Hide paste box' : 'Paste key'}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-8 rounded-md border border-hairline bg-card px-2.5 text-xs font-medium text-muted hover:text-ink"
          >
            ✕ Close
          </button>
        </div>
      </div>

      {mfaRequired && (
        <div
          role="status"
          className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 text-xs text-amber-950"
        >
          <span>
            <strong>Security check required before saving:</strong> verify in{' '}
            <a href="/account/security" target="_blank" rel="noreferrer" className="font-bold underline">
              Account security ↗
            </a>
            .
          </span>
          <button
            type="button"
            onClick={() => {
              void reviewSession()
                .then((s) => setMfaRequired(Boolean(s.mfa_required)))
                .catch(() => {})
            }}
            className="rounded-md border border-amber-500/60 bg-white px-2.5 py-1 font-semibold"
          >
            Recheck
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-2.5 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-900">
          {error}
          {/authenticator|account security/i.test(error) && (
            <>
              {' '}
              <a href="/account/security" target="_blank" rel="noreferrer" className="font-bold underline">
                Account security ↗
              </a>
            </>
          )}
        </p>
      )}

      {pasteOpen && (
        <div className="mt-2.5 rounded-lg border border-hairline bg-card p-3">
          <label className="block text-xs font-semibold text-ink">
            Paste answer key (e.g. <span className="font-mono font-normal">1-A 2-C 3-B 4-D</span> or{' '}
            <span className="font-mono font-normal">A C B D ...</span>)
            <textarea
              rows={3}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder="1-A 2-B 3-C 4-D..."
              className="mt-1.5 w-full rounded-lg border border-hairline bg-paper px-3 py-2 font-mono text-xs text-ink focus:border-ink focus:outline-none"
            />
          </label>
          <div className="mt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setPasteOpen(false)}
              className="min-h-8 rounded-md border border-hairline bg-paper px-2.5 text-xs text-ink"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleApplyPaste}
              className="min-h-8 rounded-md bg-ink px-3 text-xs font-semibold text-paper"
            >
              Apply to grid
            </button>
          </div>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={!missingOnly}
            onClick={() => setMissingOnly(false)}
            className={`min-h-8 rounded-full border px-3 font-semibold ${
              !missingOnly ? 'border-ink bg-ink text-paper' : 'border-hairline bg-card text-ink'
            }`}
          >
            All MCQs ({mcqs.length})
          </button>
          <button
            type="button"
            aria-pressed={missingOnly}
            onClick={() => setMissingOnly(true)}
            className={`min-h-8 rounded-full border px-3 font-semibold ${
              missingOnly ? 'border-ink bg-ink text-paper' : 'border-hairline bg-card text-ink'
            }`}
          >
            Missing answer ({missingCount})
          </button>
        </div>

        <label className="inline-flex items-center gap-1.5 text-ink">
          <span className="text-muted">Source:</span>
          <select
            value={answerSource}
            onChange={(e) => setAnswerSource(e.target.value as 'official' | 'key' | 'derived')}
            className="min-h-8 rounded-md border border-hairline bg-card px-2 text-xs text-ink"
          >
            <option value="official">Official exam key</option>
            <option value="key">Verified key</option>
            <option value="derived">Solved</option>
          </select>
        </label>
      </div>

      {loading ? (
        <p className="py-6 text-center text-xs text-muted">Loading current paper answers…</p>
      ) : visibleMcqs.length === 0 ? (
        <p className="py-6 text-center text-xs text-secondary">
          Every MCQ in this paper already has an answer key!
        </p>
      ) : (
        <div className="mt-3 grid max-h-[380px] gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
          {visibleMcqs.map((q, idx) => {
            const val = currentVal(q.appearance_id)
            const orig = stored[q.appearance_id]?.answer_index ?? null
            const isDirty = q.appearance_id in draft && draft[q.appearance_id] !== orig
            const maxOpts = Math.min(q.options.length, LETTERS.length)
            return (
              <div
                key={q.appearance_id}
                className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 ${
                  isDirty
                    ? 'border-amber-500 bg-amber-50/70'
                    : val !== null
                      ? 'border-hairline bg-card'
                      : 'border-dashed border-amber-400 bg-paper'
                }`}
              >
                <span className="min-w-[38px] font-mono text-xs font-bold text-ink" title={q.question}>
                  Q{q.qnum || idx + 1}
                </span>
                <div className="flex items-center gap-1">
                  {Array.from({ length: maxOpts }, (_, i) => {
                    const active = val === i
                    return (
                      <button
                        key={i}
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            [q.appearance_id]: i,
                          }))
                        }
                        className={`inline-flex h-8 w-8 items-center justify-center rounded-md font-mono text-xs font-bold transition ${
                          active
                            ? isDirty
                              ? 'bg-ink text-paper shadow-sm'
                              : 'bg-emerald-600 text-white'
                            : 'border border-hairline bg-paper text-ink hover:border-ink'
                        }`}
                      >
                        {LETTERS[i]}
                      </button>
                    )
                  })}
                  {val !== null && (
                    <button
                      type="button"
                      title="Clear answer"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          [q.appearance_id]: null,
                        }))
                      }
                      className="inline-flex h-8 w-6 items-center justify-center rounded-md text-xs text-muted hover:text-rose-700"
                    >
                      —
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-3">
        <span className="text-xs font-medium text-secondary">
          {changedItems.length === 0
            ? 'No unsaved changes yet.'
            : `${changedItems.length} unsaved answer change${changedItems.length === 1 ? '' : 's'}`}
        </span>
        <div className="flex items-center gap-2">
          {changedItems.length > 0 && (
            <button
              type="button"
              onClick={() => setDraft({})}
              className="min-h-9 rounded-lg border border-hairline bg-card px-3 text-xs font-semibold text-ink hover:border-ink"
            >
              Reset
            </button>
          )}
          <button
            type="button"
            disabled={!changedItems.length || saving}
            onClick={() => void handleSaveAll()}
            className="min-h-9 rounded-lg bg-ink px-4 text-xs font-semibold text-paper shadow-sm hover:opacity-90 disabled:opacity-40"
          >
            {saving
              ? 'Saving…'
              : changedItems.length > 0
                ? `Save ${changedItems.length} change${changedItems.length === 1 ? '' : 's'}`
                : 'Save changes'}
          </button>
        </div>
      </div>
    </section>
  )
}
