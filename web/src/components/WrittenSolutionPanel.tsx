import { useState } from 'react'
import { getWrittenSolution, type WrittenModelSolution } from '../lib/api'

interface Props {
  questionId: string
  hasSolution?: boolean
  compact?: boolean
}

/**
 * On-demand reveal card for published written worked solutions.
 * Learners draft or think first, then click to inspect the worked answer.
 * Copy strictly follows `docs/HUMAN-VOICE-GUARDRAIL.md` (natural textbook voice,
 * zero internal tooling or automation references).
 */
export function WrittenSolutionPanel({ questionId, hasSolution, compact = false }: Props) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [solution, setSolution] = useState<WrittenModelSolution | null>(null)

  if (!hasSolution) return null

  async function toggle() {
    if (open) {
      setOpen(false)
      return
    }
    setOpen(true)
    if (solution || loading) return
    setLoading(true)
    setError(null)
    try {
      const data = await getWrittenSolution(questionId)
      setSolution(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the worked solution right now.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className={compact ? 'mt-2.5' : 'mt-3'}>
      <button
        type="button"
        onClick={() => void toggle()}
        aria-expanded={open}
        className="inline-flex min-h-10 items-center gap-2 rounded-pill border border-emerald-600/40 bg-emerald-500/10 px-4 py-2 text-xs font-semibold text-emerald-900 transition hover:bg-emerald-500/15 dark:text-emerald-200"
      >
        <span>{open ? '▾ Hide Worked Solution' : '✓ Show Worked Solution'}</span>
      </button>

      {open && (
        <div
          className="mt-2.5 rounded-xl border border-emerald-600/30 bg-card p-4 text-sm text-ink shadow-sm"
          role="region"
          aria-label="Worked solution"
        >
          {loading && <p className="text-xs text-muted">Loading worked solution…</p>}
          {error && <p className="text-xs text-mypick">{error}</p>}
          {solution && (
            <div className="space-y-3">
              <div className="rounded-lg border border-emerald-600/25 bg-emerald-500/10 px-3.5 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-900 dark:text-emerald-200">
                    Answer
                  </span>
                  {solution.verified && (
                    <span className="rounded-pill bg-emerald-600/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-900 dark:text-emerald-200">
                      ✓ Reviewed
                    </span>
                  )}
                </div>
                <p className="mt-1 whitespace-pre-line font-semibold leading-relaxed text-ink">
                  {solution.final_answer}
                </p>
              </div>

              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-muted">
                  Working
                </div>
                <div className="mt-1 whitespace-pre-line leading-relaxed text-secondary">
                  {solution.worked_steps}
                </div>
              </div>

              {solution.key_note && (
                <div className="rounded-lg border border-hairline bg-paper px-3 py-2 text-xs leading-relaxed text-secondary">
                  <strong className="text-ink">Note:</strong> {solution.key_note}
                </div>
              )}

              <p className="border-t border-hairline pt-2 text-[11px] leading-relaxed text-muted">
                Worked solution for study reference — compare against your own attempt. Written papers do not carry an official answer key.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
