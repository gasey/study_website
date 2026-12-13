import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { reviewRequest } from '../lib/review'

type ThemeId = 'balanced' | 'gk' | 'english' | 'maths' | 'computer'

interface ThemeOption {
  id: ThemeId
  label: string
  short: string
  description: string
}

interface QuestionPreview {
  position: number
  id: string
  question: string
  options: string[]
  answer_text: string | null
  pillar: string
  pillar_label: string
  exam_name: string | null
  year: number | null
}

interface PickedSet {
  kind: 'daily' | 'cup'
  id: string
  opens_at: string
  closes_at: string
  status: 'scheduled' | 'live' | 'closed'
  entries: number
  locked: boolean
  question_count: number
  pillar_counts: Record<string, number>
  questions: QuestionPreview[]
}

interface UpcomingResponse {
  as_of: string
  timezone: string
  no_repeat_daily_days: number
  no_repeat_cup_days: number
  themes: ThemeOption[]
  dailies: PickedSet[]
  cups: PickedSet[]
}

function fmtIst(iso: string): string {
  try {
    return (
      new Date(iso).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        dateStyle: 'medium',
        timeStyle: 'short',
      }) + ' IST'
    )
  } catch {
    return iso
  }
}

function dayParts(iso: string): { dow: string; day: string; label: string } {
  try {
    const d = new Date(iso)
    const dow = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      weekday: 'short',
    }).format(d)
    const day = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
    }).format(d)
    const label = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    }).format(d)
    return { dow, day, label }
  } catch {
    return { dow: 'DAY', day: '—', label: iso }
  }
}

/** Exact Control Centre Events workspace wired to live /admin/leaderboard-picker endpoints. */
export default function LeaderboardPickerAdmin() {
  const [data, setData] = useState<UpcomingResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [theme, setTheme] = useState<ThemeId>('balanced')
  const [selectedKey, setSelectedKey] = useState<string>('')
  const [previewOpen, setPreviewOpen] = useState(false)
  const [voidTarget, setVoidTarget] = useState<{ set: PickedSet; q: QuestionPreview } | null>(null)
  const [voidReason, setVoidReason] = useState('')
  const [voidedKeys, setVoidedKeys] = useState<Record<string, boolean>>({})
  const [toast, setToast] = useState('')
  const toastTimer = useRef<number | undefined>(undefined)

  const showToast = useCallback((text: string) => {
    window.clearTimeout(toastTimer.current)
    setToast(text)
    toastTimer.current = window.setTimeout(() => setToast(''), 5000)
  }, [])

  useEffect(() => () => window.clearTimeout(toastTimer.current), [])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await reviewRequest<UpcomingResponse>(
        '/admin/leaderboard-picker/upcoming?days_ahead=6',
      )
      setData(res)
    } catch (e) {
      setError((e as Error).message || 'Could not load scheduled leaderboard sets.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const allSets = useMemo(() => {
    if (!data) return []
    const combined = [...data.dailies, ...data.cups]
    combined.sort((a, b) => new Date(a.opens_at).getTime() - new Date(b.opens_at).getTime())
    return combined
  }, [data])

  const activeSet = useMemo(() => {
    if (!allSets.length) return null
    return (
      allSets.find((s) => `${s.kind}:${s.id}` === selectedKey) ||
      allSets.find((s) => !s.locked) ||
      allSets[0]
    )
  }, [allSets, selectedKey])

  async function runEnsure() {
    setBusyKey('ensure')
    setError('')
    try {
      const res = await reviewRequest<{
        run: { dailies: { created: boolean }[]; cups: { created: boolean }[] }
        upcoming: UpcomingResponse
      }>('/admin/leaderboard-picker/ensure', {
        days_ahead: 6,
        daily_theme: theme,
        cup_theme: theme,
      })
      setData(res.upcoming)
      const newD = res.run.dailies.filter((d) => d.created).length
      const newC = res.run.cups.filter((c) => c.created).length
      showToast(`Pre-picker ran (${theme}): ${newD} Daily set(s), ${newC} Weekly Cup set(s) created`)
    } catch (e) {
      setError((e as Error).message || 'Could not pre-pick upcoming sets.')
    } finally {
      setBusyKey(null)
    }
  }

  async function regenerate(item: PickedSet) {
    const key = `regen:${item.kind}:${item.id}`
    setBusyKey(key)
    setError('')
    try {
      const res = await reviewRequest<{ upcoming: UpcomingResponse }>(
        '/admin/leaderboard-picker/regenerate',
        { kind: item.kind, set_id: item.id, theme },
      )
      setData(res.upcoming)
      showToast(
        `Re-picked ${item.kind === 'daily' ? 'Daily Five' : 'Weekly Cup'} (${item.id}) · theme: ${theme}`,
      )
    } catch (e) {
      setError((e as Error).message || 'Could not regenerate this set.')
    } finally {
      setBusyKey(null)
    }
  }

  async function swapSlot(item: PickedSet, position: number) {
    const key = `swap:${item.kind}:${item.id}:${position}`
    setBusyKey(key)
    setError('')
    try {
      const res = await reviewRequest<{ upcoming: UpcomingResponse }>(
        '/admin/leaderboard-picker/swap',
        { kind: item.kind, set_id: item.id, position, theme },
      )
      setData(res.upcoming)
      showToast(`Swapped Q${position + 1} in ${item.id}`)
    } catch (e) {
      setError((e as Error).message || 'Could not swap question.')
    } finally {
      setBusyKey(null)
    }
  }

  const themeOptions: ThemeOption[] = data?.themes?.length
    ? data.themes
    : [
        { id: 'balanced', label: 'Balanced', short: 'Balanced', description: 'Mix across pillars' },
        { id: 'gk', label: 'GK Focus', short: 'GK', description: 'General knowledge heavy' },
        { id: 'english', label: 'English', short: 'English', description: 'Grammar & vocab' },
        { id: 'maths', label: 'Maths', short: 'Maths', description: 'Arithmetic & aptitude' },
        { id: 'computer', label: 'Computer', short: 'Computer', description: 'Computer awareness' },
      ]

  const activeKey = activeSet ? `${activeSet.kind}:${activeSet.id}` : ''
  const activeParts = activeSet ? dayParts(activeSet.opens_at) : null

  return (
    <section className="cc-events-wrap">
      {/* Left 7-day Schedule Column */}
      <div className="cc-events-left">
        <div className="flex items-baseline justify-between gap-2">
          <strong className="text-[15px] font-extrabold">Upcoming · next 7 days</strong>
          <button
            type="button"
            disabled={busyKey === 'ensure'}
            onClick={() => void runEnsure()}
            className="cc-link-inline text-xs"
          >
            {busyKey === 'ensure' ? 'Picking…' : 'Pick missing sets'}
          </button>
        </div>

        {error && (
          <div role="alert" className="cc-alert is-bad">
            {error}
          </div>
        )}
        {loading && !data && (
          <div className="cc-sub-card text-sm text-secondary">Loading scheduled sets…</div>
        )}

        <div className="flex flex-col gap-2">
          {allSets.map((item) => {
            const k = `${item.kind}:${item.id}`
            const on = k === activeKey
            const parts = dayParts(item.opens_at)
            const statusTone =
              item.status === 'live'
                ? 'is-ok'
                : item.status === 'scheduled'
                  ? 'is-info'
                  : 'is-muted'
            return (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setSelectedKey(k)
                  setPreviewOpen(false)
                }}
                className={`cc-ev-card${on ? ' is-active' : ''}`}
              >
                <div className="cc-ev-date">
                  <div className="cc-ev-dow">{parts.dow}</div>
                  <div className="cc-ev-day">{parts.day}</div>
                </div>
                <div className="min-w-0 flex-1 text-left">
                  <div className="text-[14px] font-bold">
                    {item.kind === 'daily' ? 'Daily Five' : 'Weekly Cup'}
                  </div>
                  <div className="mt-0.5 text-[12px] text-[#4A443A]">
                    {item.question_count} questions ·{' '}
                    {item.entries > 0
                      ? `${item.entries.toLocaleString('en-IN')} entries`
                      : item.locked
                        ? 'Locked'
                        : 'Editable'}
                  </div>
                </div>
                <span className={`cc-kind-pill ${statusTone}`}>{item.status}</span>
              </button>
            )
          })}
          {!loading && allSets.length === 0 && (
            <div className="cc-sub-card text-sm text-secondary">
              No upcoming sets picked yet. Click <strong>Pick missing sets</strong> above to
              generate Daily Five and Weekly Cup sets.
            </div>
          )}
        </div>
      </div>

      {/* Right Event Set Detail */}
      <div className="cc-events-right">
        {activeSet && activeParts ? (
          <>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <div
                  className="font-mono text-[11px] uppercase tracking-wider"
                  style={{ color: '#7E4800' }}
                >
                  {activeSet.kind === 'daily' ? 'Daily Five' : 'Weekly 25-Q Cup'} · {activeSet.id}
                </div>
                <h2 className="mt-1 font-display text-[28px] font-medium leading-tight">
                  {activeParts.label} · {activeSet.kind === 'daily' ? 'Daily Five' : 'Weekly Cup'}
                </h2>
                <div className="mt-1 text-[13px] text-[#4A443A]">
                  {fmtIst(activeSet.opens_at)} → {fmtIst(activeSet.closes_at)} ·{' '}
                  {activeSet.question_count} questions
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewOpen((v) => !v)}
                  className="cc-outline-btn"
                >
                  {previewOpen ? 'Back to set list' : 'Preview as player'}
                </button>
                {activeSet.locked ? (
                  <Link to="/board" className="cc-primary-btn">
                    View live leaderboard →
                  </Link>
                ) : (
                  <button
                    type="button"
                    disabled={busyKey === `regen:${activeSet.kind}:${activeSet.id}`}
                    onClick={() => void regenerate(activeSet)}
                    className="cc-primary-btn"
                  >
                    {busyKey === `regen:${activeSet.kind}:${activeSet.id}`
                      ? 'Re-picking…'
                      : 'Re-pick set'}
                  </button>
                )}
              </div>
            </div>

            <div
              className="rounded-[8px] px-3.5 py-2.5 text-[13px] leading-relaxed"
              style={{
                background: activeSet.locked ? '#F9EBD0' : '#DEF3E5',
                color: activeSet.locked ? '#7E4800' : '#185A30',
              }}
            >
              {activeSet.locked
                ? `Locked — ${activeSet.entries.toLocaleString('en-IN')} learner ${activeSet.entries === 1 ? 'entry has' : 'entries have'} started or finished this set. Questions stay frozen so leaderboard results stay fair.`
                : 'Editable — 0 entries so far. Pick a theme, re-pick the whole set, or swap any individual question slot before it goes live.'}
            </div>

            {!activeSet.locked && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[12.5px] font-bold mr-1">Theme</span>
                {themeOptions.map((t) => {
                  const on = theme === t.id
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTheme(t.id)}
                      className={`cc-pill-btn${on ? ' is-active' : ''}`}
                      title={t.description}
                    >
                      {t.short || t.label}
                    </button>
                  )
                })}
                <button
                  type="button"
                  disabled={!!busyKey}
                  onClick={() => void regenerate(activeSet)}
                  className="cc-link-inline ml-2 text-[12.5px]"
                >
                  Re-pick all
                </button>
              </div>
            )}

            {previewOpen ? (
              <div className="flex flex-col gap-3">
                {activeSet.questions.map((q) => (
                  <div key={q.id} className="cc-sub-card p-4">
                    <div className="cc-mono-eyebrow">
                      Q{q.position + 1} · {q.pillar_label}
                      {q.exam_name ? ` · ${q.exam_name}${q.year ? ` ${q.year}` : ''}` : ''}
                    </div>
                    <div className="mt-1.5 font-display text-[17px] leading-snug">{q.question}</div>
                    <div className="mt-2.5 grid gap-1.5 sm:grid-cols-2">
                      {q.options.map((opt, idx) => {
                        const isAns = q.answer_text && opt === q.answer_text
                        return (
                          <div
                            key={idx}
                            className="rounded-lg px-3 py-2 text-[13px]"
                            style={{
                              border: `1px solid ${isAns ? '#248046' : '#E2D9C5'}`,
                              background: isAns ? '#DEF3E5' : '#FBF8F1',
                            }}
                          >
                            <span className="font-mono text-[11px] font-bold mr-2">
                              {String.fromCharCode(65 + idx)}
                            </span>
                            {opt}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="cc-table-card">
                {activeSet.questions.map((q) => {
                  const swapKey = `swap:${activeSet.kind}:${activeSet.id}:${q.position}`
                  const isSwapping = busyKey === swapKey
                  return (
                    <div key={q.id} className="cc-ev-q-row">
                      <span className="font-mono text-[12px] text-[#6B6356]">
                        {String(q.position + 1).padStart(2, '0')}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-[13.5px] font-medium" title={q.question}>
                          {q.question}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-[#6B6356]">
                          <Link
                            to={`/admin/bank?tab=questions&question=${encodeURIComponent(q.id)}`}
                            className="hover:underline"
                          >
                            {q.id}
                          </Link>
                          {q.exam_name ? ` · ${q.exam_name}` : ''}
                          {q.year ? ` ${q.year}` : ''}
                          {!q.answer_text && (
                            <span className="ml-2 font-sans font-bold text-[#99291A]">
                              Missing answer
                            </span>
                          )}
                        </div>
                      </div>
                      <span className="text-[12px] text-[#4A443A]">{q.pillar_label}</span>
                      {activeSet.locked ? (
                        voidedKeys[`${activeSet.kind}:${activeSet.id}:${q.position}`] ? (
                          <span className="cc-kind-pill is-bad">Voided</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setVoidTarget({ set: activeSet, q })
                              setVoidReason('')
                            }}
                            className="text-[12px] font-bold text-[#99291A] hover:underline"
                          >
                            Void…
                          </button>
                        )
                      ) : (
                        <button
                          type="button"
                          disabled={!!busyKey}
                          onClick={() => void swapSlot(activeSet, q.position)}
                          className="cc-link-inline text-[12px]"
                        >
                          {isSwapping ? 'Swapping…' : 'Swap'}
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[
                [
                  'No-repeat window',
                  `Daily Five avoids repeats for ${data?.no_repeat_daily_days ?? 45} days; Weekly Cup avoids repeats for ${data?.no_repeat_cup_days ?? 90} days.`,
                ],
                [
                  'Pillar balance',
                  Object.entries(activeSet.pillar_counts || {})
                    .map(([k, v]) => `${k}: ${v}`)
                    .join(' · ') || 'Balanced across core subjects.',
                ],
                [
                  'Locking & fairness',
                  'Sets freeze automatically on the first learner entry. Swaps and theme re-picks only apply before lock.',
                ],
                [
                  'Timezone',
                  `${data?.timezone || 'Asia/Kolkata'} (IST) daily & weekend boundaries.`,
                ],
              ].map(([k, v]) => (
                <div key={k} className="cc-sub-card">
                  <div className="text-[12px] font-extrabold">{k}</div>
                  <div className="mt-1 text-[12.5px] leading-relaxed text-[#4A443A]">{v}</div>
                </div>
              ))}
            </div>
          </>
        ) : (
          !loading && (
            <div className="cc-sub-card p-6 text-sm text-secondary">
              Select a scheduled event on the left to inspect or swap its questions.
            </div>
          )
        )}
      </div>

      {voidTarget && (
        <>
          <div className="cc-drawer-backdrop" onClick={() => setVoidTarget(null)} />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Void live event question"
            className="fixed left-1/2 top-1/2 z-[90] w-[min(520px,94vw)] -translate-x-1/2 -translate-y-1/2 rounded-[14px] bg-[#FFFDF9] p-5 shadow-2xl flex flex-col gap-3"
          >
            <div className="text-[17px] font-extrabold">
              Void Q{voidTarget.q.position + 1} in {voidTarget.set.id}
            </div>
            <p className="text-[13.5px] leading-relaxed text-[#4A443A]">
              This set is already locked ({voidTarget.set.entries} entries). Voiding records an
              immutable exclusion for this slot and preserves the pre-correction snapshot.
            </p>
            <div className="rounded-lg border border-[#EFE8D9] bg-[#FBF7EE] p-3 text-xs">
              <strong>{voidTarget.q.id}</strong> · {voidTarget.q.question}
            </div>
            <label className="cc-select-label">
              Reason (required, ≥ 10 characters)
              <textarea
                rows={3}
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="Explain why this live question must be voided (e.g., ambiguous wording or answer conflict)…"
                className="cc-expl-input"
              />
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setVoidTarget(null)} className="cc-text-btn">
                Cancel
              </button>
              <button
                type="button"
                disabled={voidReason.trim().length < 10 || busyKey === 'void'}
                onClick={async () => {
                  setBusyKey('void')
                  setError('')
                  try {
                    await reviewRequest('/admin/cc/events/void', {
                      kind: voidTarget.set.kind,
                      set_id: voidTarget.set.id,
                      position: voidTarget.q.position,
                      canonical_id: voidTarget.q.id,
                      reason: voidReason.trim(),
                    })
                    const vk = `${voidTarget.set.kind}:${voidTarget.set.id}:${voidTarget.q.position}`
                    setVoidedKeys((prev) => ({ ...prev, [vk]: true }))
                    showToast(`Voided Q${voidTarget.q.position + 1} in ${voidTarget.set.id}`)
                    setVoidTarget(null)
                  } catch (e) {
                    setError(e instanceof Error ? e.message : 'Could not void question')
                  } finally {
                    setBusyKey(null)
                  }
                }}
                className="cc-primary-btn"
                style={{ background: '#C43C29' }}
              >
                {busyKey === 'void' ? 'Voiding…' : 'Confirm void'}
              </button>
            </div>
          </div>
        </>
      )}

      {toast && (
        <div role="status" className="cc-toast">
          <span>{toast}</span>
        </div>
      )}
    </section>
  )
}
