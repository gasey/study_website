import { useEffect, useState } from 'react'
import { reviewRequest } from '../lib/review'
import type { QuickFixQuestion } from './QuickFixCardEditor'

interface RecentEditRow {
  id: number
  canonical_id: string
  appearance_id: string | null
  revision_no: number
  prev_revision_no: number | null
  stem: string
  answer_index: number | null
  basis: string
  reason: string
  actor: string
  paper_title: string | null
  qnum: string | null
  created_at: string | null
}

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']

function formatWhen(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const mins = Math.round((Date.now() - d.getTime()) / 60000)
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.round(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

export default function RecentEditsModal({
  onClose,
  onReverted,
}: {
  onClose: () => void
  onReverted?: (item: QuickFixQuestion, appearanceId: string | null) => void
}) {
  const [items, setItems] = useState<RecentEditRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [revertingId, setRevertingId] = useState<number | null>(null)
  const [notice, setNotice] = useState('')

  async function load() {
    setLoading(true)
    setError('')
    try {
      const res = await reviewRequest<{ items: RecentEditRow[] }>('/admin/cc/recent-edits?limit=50')
      setItems(res.items || [])
    } catch (err) {
      setError((err as Error).message || 'Could not load recent edits.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  async function handleUndo(row: RecentEditRow) {
    if (!row.prev_revision_no || revertingId !== null) return
    setRevertingId(row.id)
    setError('')
    setNotice('')
    try {
      const res = await reviewRequest<{ item: QuickFixQuestion }>(
        `/admin/cc/questions/${encodeURIComponent(row.canonical_id)}/revert-revision`,
        { revision_no: row.prev_revision_no, appearance_id: row.appearance_id || null },
      )
      onReverted?.(res.item, row.appearance_id)
      setNotice(`Restored Q${row.qnum || ''} to its previous version.`)
      await load()
    } catch (err) {
      setError((err as Error).message || 'Could not undo this edit.')
    } finally {
      setRevertingId(null)
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Recent edits"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3 sm:p-5"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-[14px] border border-hairline bg-paper shadow-xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-hairline bg-card px-4 py-3">
          <div>
            <h2 className="text-base font-bold text-ink">Recent edits</h2>
            <p className="text-xs text-secondary">
              Latest saved fixes across the team — click Undo on any edit to roll it back.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void load()}
              className="min-h-8 rounded-md border border-hairline bg-paper px-2.5 text-xs font-medium text-ink hover:border-ink"
            >
              Refresh
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-8 rounded-md border border-hairline bg-paper px-2.5 text-xs font-semibold text-ink hover:border-ink"
            >
              ✕ Close
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {notice && (
            <p role="status" className="mb-3 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-950">
              ✓ {notice}
            </p>
          )}
          {error && (
            <p role="alert" className="mb-3 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-900">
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

          {loading ? (
            <p className="py-8 text-center text-xs text-muted">Loading recent edits…</p>
          ) : items.length === 0 ? (
            <p className="py-8 text-center text-sm text-secondary">
              No edits recorded yet. Any question or answer fix you save will appear here.
            </p>
          ) : (
            <div className="space-y-2.5">
              {items.map((row) => (
                <div
                  key={row.id}
                  className="rounded-[10px] border border-hairline bg-card p-3 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {row.qnum && (
                          <span className="rounded bg-ink px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-paper">
                            Q{row.qnum}
                          </span>
                        )}
                        {row.answer_index !== null && (
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-emerald-900">
                            Ans {LETTERS[row.answer_index] || row.answer_index + 1}
                          </span>
                        )}
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10.5px] font-semibold ${
                            row.basis === 'admin-revert'
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-paper text-secondary'
                          }`}
                        >
                          {row.basis === 'admin-revert' ? 'Undone / Restored' : 'Edited'}
                        </span>
                        <span className="text-muted">· {row.actor}</span>
                        {row.created_at && <span className="text-muted">· {formatWhen(row.created_at)}</span>}
                      </div>

                      {row.paper_title && (
                        <p className="mt-1 truncate text-[11px] font-medium text-secondary">
                          {row.paper_title}
                        </p>
                      )}
                      <p className="mt-1 line-clamp-2 text-sm text-ink">{row.stem}</p>
                      {row.reason && (
                        <p className="mt-1 text-[11px] text-muted">Note: {row.reason}</p>
                      )}
                    </div>

                    {row.prev_revision_no !== null && (
                      <button
                        type="button"
                        disabled={revertingId !== null}
                        onClick={() => void handleUndo(row)}
                        className="min-h-8 shrink-0 rounded-md border border-hairline bg-paper px-2.5 text-xs font-semibold text-ink hover:border-ink disabled:opacity-40"
                      >
                        {revertingId === row.id ? 'Undoing…' : 'Undo'}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
