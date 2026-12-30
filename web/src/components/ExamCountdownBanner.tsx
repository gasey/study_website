import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Collection } from '../lib/api'
import {
  calendarUpcoming,
  dateLabel,
  exportPersonalExamIcs,
  googlePersonalExamUrl,
  type CalendarEvent,
} from '../lib/calendar'
import {
  DEFAULT_DAILY_GOAL,
  DEFAULT_MILESTONES,
  addDaysIso,
  computeStudyPace,
  daysUntilExam,
  hydratePersonalExamTargetsFromServer,
  nextMilestoneLabel,
  removePersonalExamTarget,
  savePersonalExamTarget,
  syncAllNativeExamReminders,
  todayIndiaIso,
  usePersonalExamTargets,
  type PersonalExamTarget,
} from '../lib/examDates'
import {
  NATIVE_NOTIFICATION_PERMISSION_EVENT,
  getNativeNotificationPermission,
  hasNativeReminders,
  registerBackHandler,
  requestNativeNotificationPermission,
  type NativeNotificationPermissionStatus,
} from '../lib/nativeBridge'
import { useTrackedExamIds } from '../lib/trackedExams'
import './ExamCountdownBanner.css'

const STAGE1_EXAM_OPTIONS: readonly { id: string; title: string }[] = [
  { id: 'group-b-gazetted', title: 'Group B · Gazetted' },
  { id: 'group-b-non-gazetted', title: 'Group B · Non-Gazetted' },
  { id: 'combined-prelims', title: 'MCS Combined Prelims' },
  { id: 'ldc', title: 'LDC' },
  { id: 'udc', title: 'UDC' },
  { id: 'assistant', title: 'Assistant Grade' },
  { id: 'aao-t-w-aaao-field-facilitator-2', title: 'Assistant Accounts Officer (AAO)' },
  { id: 'junior-accounts-officer', title: 'Junior Accounts Officer (JAO)' },
  { id: 'cooperative-audit-officer', title: 'Cooperative Audit Officer (CAO)' },
  { id: 'mes', title: 'Mizoram Engineering Service (MES)' },
]

const PACE_OPTIONS = [20, 40, 60, 100] as const
const MILESTONE_CHOICES: readonly { days: number; label: string }[] = [
  { days: 30, label: '30d' },
  { days: 14, label: '14d' },
  { days: 7, label: '7d' },
  { days: 3, label: '3d' },
  { days: 1, label: '1d' },
  { days: 0, label: 'Exam morning' },
]

export interface ExamCountdownBannerProps {
  variant: 'home' | 'exam'
  exams?: Collection[]
  upcoming?: CalendarEvent[]
  examId?: string
  examTitle?: string
  signedIn?: boolean
}

function countdownBadgeText(daysLeft: number): string {
  if (daysLeft < 0) return `${Math.abs(daysLeft)}d ago`
  if (daysLeft === 0) return 'Exam today'
  if (daysLeft === 1) return '1 day left'
  return `${daysLeft} days left`
}

function countdownTone(daysLeft: number): 'past' | 'urgent' | 'soon' | 'steady' {
  if (daysLeft < 0) return 'past'
  if (daysLeft <= 7) return 'urgent'
  if (daysLeft <= 30) return 'soon'
  return 'steady'
}

export default function ExamCountdownBanner({
  variant,
  exams = [],
  upcoming,
  examId,
  examTitle,
  signedIn = false,
}: ExamCountdownBannerProps) {
  const targets = usePersonalExamTargets()
  const trackedIds = useTrackedExamIds()
  const today = todayIndiaIso()

  const [selectedId, setSelectedId] = useState<string>(examId || '')
  const [modalOpen, setModalOpen] = useState(false)
  const [fetchedUpcoming, setFetchedUpcoming] = useState<CalendarEvent[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [statusMsg, setStatusMsg] = useState('')
  const nativeRemindersAvailable = hasNativeReminders()
  const [notifPerm, setNotifPerm] = useState<NativeNotificationPermissionStatus>(() =>
    nativeRemindersAvailable ? getNativeNotificationPermission() : 'unsupported',
  )
  const [enablingAlerts, setEnablingAlerts] = useState(false)

  // Editor form state
  const [formExamId, setFormExamId] = useState<string>(examId || STAGE1_EXAM_OPTIONS[0].id)
  const [formDate, setFormDate] = useState<string>(() => addDaysIso(today, 60))
  const [formGoal, setFormGoal] = useState<number>(DEFAULT_DAILY_GOAL)
  const [formMilestones, setFormMilestones] = useState<number[]>([...DEFAULT_MILESTONES])
  const [formNote, setFormNote] = useState<string>('')

  useEffect(() => {
    if (!signedIn) return
    void hydratePersonalExamTargetsFromServer()
  }, [signedIn])

  useEffect(() => {
    if (!nativeRemindersAvailable || typeof window === 'undefined') return
    const onPermEvent = (ev: Event) => {
      const detailStatus = (ev as CustomEvent<{ status?: unknown }>)?.detail?.status
      const nextStatus: NativeNotificationPermissionStatus =
        detailStatus === 'granted' ? 'granted' : getNativeNotificationPermission()
      setNotifPerm(nextStatus)
      if (nextStatus === 'granted') {
        syncAllNativeExamReminders()
      }
    }
    window.addEventListener(NATIVE_NOTIFICATION_PERMISSION_EVENT, onPermEvent)
    return () => window.removeEventListener(NATIVE_NOTIFICATION_PERMISSION_EVENT, onPermEvent)
  }, [nativeRemindersAvailable])

  useEffect(() => {
    if (!modalOpen || !nativeRemindersAvailable) return
    setNotifPerm(getNativeNotificationPermission())
  }, [modalOpen, nativeRemindersAvailable])

  useEffect(() => {
    if (!modalOpen || upcoming !== undefined || fetchedUpcoming !== null) return
    let live = true
    calendarUpcoming('exam', 25)
      .then((res) => {
        if (live) setFetchedUpcoming(res.items || [])
      })
      .catch(() => {
        if (live) setFetchedUpcoming([])
      })
    return () => {
      live = false
    }
  }, [modalOpen, upcoming, fetchedUpcoming])

  useEffect(() => {
    if (!modalOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModalOpen(false)
    }
    window.addEventListener('keydown', onKey)
    const unregisterBack = registerBackHandler(() => {
      setModalOpen(false)
      return true
    })
    return () => {
      window.removeEventListener('keydown', onKey)
      unregisterBack()
    }
  }, [modalOpen])

  const effectiveUpcoming = upcoming ?? fetchedUpcoming ?? []

  const examOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const item of STAGE1_EXAM_OPTIONS) {
      map.set(item.id, item.title)
    }
    const byId = new Map(exams.map((e) => [e.id, e.title]))
    for (const tid of trackedIds) {
      const title = byId.get(tid)
      if (title && !map.has(tid)) map.set(tid, title)
    }
    for (const e of exams) {
      if (!map.has(e.id)) map.set(e.id, e.title)
    }
    if (examId && examTitle && !map.has(examId)) {
      map.set(examId, examTitle)
    }
    return Array.from(map.entries()).map(([id, title]) => ({ id, title }))
  }, [exams, trackedIds, examId, examTitle])

  const examTitleFor = (id: string) =>
    (id === examId && examTitle) ||
    examOptions.find((o) => o.id === id)?.title ||
    targets.find((t) => t.examId === id)?.examTitle ||
    id

  const examTarget = useMemo(
    () => (examId ? targets.find((t) => t.examId === examId) || null : null),
    [targets, examId],
  )

  const orderedHomeTargets = useMemo(() => {
    const upcomingOnes = targets.filter((t) => daysUntilExam(t.examDate, today) >= 0)
    const pastOnes = targets.filter((t) => daysUntilExam(t.examDate, today) < 0)
    return [...upcomingOnes, ...pastOnes]
  }, [targets, today])

  const activeHomeTarget = useMemo(() => {
    if (!orderedHomeTargets.length) return null
    if (selectedId) {
      const found = orderedHomeTargets.find((t) => t.examId === selectedId)
      if (found) return found
    }
    return orderedHomeTargets[0]
  }, [orderedHomeTargets, selectedId])

  const officialMatch = useMemo(() => {
    const targetExamId = variant === 'exam' ? examId : formExamId
    if (!targetExamId) return null
    return (
      effectiveUpcoming.find(
        (ev) =>
          ev.collection_id === targetExamId &&
          ev.starts_on &&
          ev.starts_on >= today &&
          (!ev.date_precision || ev.date_precision === 'exact'),
      ) || null
    )
  }, [effectiveUpcoming, variant, examId, formExamId, today])

  function openEditor(existing?: PersonalExamTarget | null) {
    setStatusMsg('')
    if (existing) {
      setFormExamId(existing.examId)
      setFormDate(existing.examDate)
      setFormGoal(existing.dailyGoal || DEFAULT_DAILY_GOAL)
      setFormMilestones([...existing.milestones])
      setFormNote(existing.note || '')
    } else {
      const defaultExamId =
        variant === 'exam' && examId
          ? examId
          : trackedIds.find((tid) => !targets.some((t) => t.examId === tid)) ||
            STAGE1_EXAM_OPTIONS.find((o) => !targets.some((t) => t.examId === o.id))?.id ||
            STAGE1_EXAM_OPTIONS[0].id
      const already = targets.find((t) => t.examId === defaultExamId)
      setFormExamId(defaultExamId)
      if (already) {
        setFormDate(already.examDate)
        setFormGoal(already.dailyGoal)
        setFormMilestones([...already.milestones])
        setFormNote(already.note || '')
      } else {
        const officialForDefault = effectiveUpcoming.find(
          (ev) =>
            ev.collection_id === defaultExamId &&
            ev.starts_on &&
            ev.starts_on >= today &&
            (!ev.date_precision || ev.date_precision === 'exact'),
        )
        setFormDate(officialForDefault?.starts_on || addDaysIso(today, 60))
        setFormGoal(DEFAULT_DAILY_GOAL)
        setFormMilestones([...DEFAULT_MILESTONES])
        setFormNote('')
      }
    }
    setModalOpen(true)
  }

  function handleExamSelectChange(nextId: string) {
    setFormExamId(nextId)
    const existing = targets.find((t) => t.examId === nextId)
    if (existing) {
      setFormDate(existing.examDate)
      setFormGoal(existing.dailyGoal)
      setFormMilestones([...existing.milestones])
      setFormNote(existing.note || '')
    }
  }

  function toggleMilestone(days: number) {
    setFormMilestones((prev) =>
      prev.includes(days) ? prev.filter((d) => d !== days) : [...prev, days].sort((a, b) => b - a),
    )
  }

  const editingTarget = targets.find((t) => t.examId === (variant === 'exam' && examId ? examId : formExamId)) || null
  const previewExamId = variant === 'exam' && examId ? examId : formExamId
  const previewTitle = examTitleFor(previewExamId)
  const previewDaysLeft = daysUntilExam(formDate, today)
  const previewPace = computeStudyPace(previewDaysLeft, formGoal)
  const previewDraft = {
    examId: previewExamId,
    examTitle: previewTitle,
    examDate: formDate,
    dailyGoal: formGoal,
    milestones: formMilestones,
    note: formNote.trim() || undefined,
  }

  async function handleEnableDeviceAlerts() {
    if (!nativeRemindersAvailable) return
    setEnablingAlerts(true)
    setStatusMsg('')
    try {
      const nextStatus = await requestNativeNotificationPermission()
      setNotifPerm(nextStatus)
      if (nextStatus === 'granted') {
        syncAllNativeExamReminders()
        setStatusMsg('On-device Android alerts enabled for your saved exam reminders.')
      } else {
        setStatusMsg('Notifications are off in Android settings. You can still use .ics calendar alarms.')
      }
    } finally {
      setEnablingAlerts(false)
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (!previewExamId || !/^\d{4}-\d{2}-\d{2}$/.test(formDate)) return
    setBusy(true)
    setStatusMsg('')
    try {
      const saved = await savePersonalExamTarget(previewDraft, signedIn)
      setSelectedId(saved.examId)
      setStatusMsg(signedIn ? 'Saved & synced to your Finna calendar.' : 'Saved on this device.')
      setModalOpen(false)
    } finally {
      setBusy(false)
    }
  }

  async function handleRemove() {
    if (!previewExamId) return
    setBusy(true)
    try {
      await removePersonalExamTarget(previewExamId, signedIn)
      if (selectedId === previewExamId) setSelectedId('')
      setModalOpen(false)
    } finally {
      setBusy(false)
    }
  }

  const modal = modalOpen ? (
    <div
      className="fecd-scrim"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) setModalOpen(false)
      }}
    >
      <div
        className="fecd-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="fecd-modal-title"
      >
        <div className="fecd-modal-head">
          <div>
            <span className="fecd-eyebrow">Personal Exam Target</span>
            <h2 id="fecd-modal-title" className="fecd-modal-title">
              {editingTarget ? 'Edit exam date & reminders' : 'Set your exam date & reminders'}
            </h2>
          </div>
          <button
            type="button"
            className="fecd-close"
            aria-label="Close exam date editor"
            onClick={() => setModalOpen(false)}
          >
            ×
          </button>
        </div>

        <form className="fecd-form" onSubmit={(e) => void handleSave(e)}>
          <label className="fecd-field">
            <span className="fecd-label">Target exam</span>
            {variant === 'exam' && examId ? (
              <div className="fecd-locked-exam">{examTitle || examId}</div>
            ) : (
              <select
                className="fecd-input"
                value={formExamId}
                onChange={(e) => handleExamSelectChange(e.target.value)}
              >
                {examOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.title}
                  </option>
                ))}
              </select>
            )}
          </label>

          {officialMatch && officialMatch.starts_on && (
            <div className="fecd-official-chip-row">
              <button
                type="button"
                className="fecd-official-chip"
                onClick={() => setFormDate(officialMatch.starts_on!)}
              >
                <span>Official MPSC date: {dateLabel(officialMatch.starts_on)}</span>
                <strong>Use date</strong>
              </button>
            </div>
          )}

          <div className="fecd-field">
            <label htmlFor="fecd-date-input" className="fecd-label">
              Exam date
            </label>
            <div className="fecd-date-row">
              <input
                id="fecd-date-input"
                type="date"
                required
                min="2020-01-01"
                max="2035-12-31"
                className="fecd-input"
                value={formDate}
                onChange={(e) => setFormDate(e.target.value)}
              />
              <div className="fecd-shortcuts" role="group" aria-label="Quick date shortcuts">
                {[30, 60, 90].map((d) => (
                  <button
                    key={d}
                    type="button"
                    className="fecd-shortcut-btn"
                    onClick={() => setFormDate(addDaysIso(today, d))}
                  >
                    +{d} days
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="fecd-field">
            <span className="fecd-label">Daily study pace</span>
            <div className="fecd-pace-pills" role="group" aria-label="Daily question goal">
              {PACE_OPTIONS.map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={formGoal === n}
                  className={'fecd-pill' + (formGoal === n ? ' is-on' : '')}
                  onClick={() => setFormGoal(n)}
                >
                  {n} Qs/day
                </button>
              ))}
            </div>
            <div className="fecd-pace-preview">
              <strong>
                {countdownBadgeText(previewDaysLeft)} · {previewPace.phaseLabel}
              </strong>
              <span>
                {previewDaysLeft >= 0
                  ? `At ${formGoal} Qs/day → ~${previewPace.totalQuestions.toLocaleString('en-IN')} Qs before exam. ${previewPace.phaseTip}`
                  : previewPace.phaseTip}
              </span>
            </div>
          </div>

          <div className="fecd-field">
            <span className="fecd-label">
              {nativeRemindersAvailable
                ? 'Reminder milestones (Android device alerts & .ics alarms)'
                : 'Reminder milestones (included in .ics alarms)'}
            </span>
            <div className="fecd-milestones">
              {MILESTONE_CHOICES.map((m) => {
                const checked = formMilestones.includes(m.days)
                return (
                  <label key={m.days} className={'fecd-check-chip' + (checked ? ' is-on' : '')}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleMilestone(m.days)}
                    />
                    <span>{m.label}</span>
                  </label>
                )
              })}
            </div>

            {nativeRemindersAvailable && notifPerm === 'granted' && (
              <div className="fecd-native-alert-row is-granted">
                <span className="fecd-native-alert-pill">
                  ✓ On-device Android alerts active for selected milestones
                </span>
              </div>
            )}

            {nativeRemindersAvailable && (notifPerm === 'prompt' || notifPerm === 'denied') && (
              <div className="fecd-native-alert-row">
                <div className="fecd-native-alert-copy">
                  <strong>Android device alerts</strong>
                  <span>
                    {notifPerm === 'denied'
                      ? 'Turn on notifications in Android settings to receive 9:00 AM milestone alerts.'
                      : 'Get 9:00 AM countdown alerts on this device for your selected milestones.'}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={enablingAlerts}
                  className="fecd-mini-action is-strong"
                  onClick={() => void handleEnableDeviceAlerts()}
                >
                  {enablingAlerts ? 'Checking…' : 'Enable device alerts'}
                </button>
              </div>
            )}
          </div>

          <label className="fecd-field">
            <span className="fecd-label">Personal note (optional)</span>
            <input
              type="text"
              maxLength={200}
              className="fecd-input"
              value={formNote}
              onChange={(e) => setFormNote(e.target.value)}
              placeholder="e.g. Finish Paper I PYQs before May, keep Sundays for full mocks"
            />
          </label>

          <div className="fecd-modal-actions">
            <button type="submit" disabled={busy} className="fecd-btn is-primary">
              {busy ? 'Saving…' : signedIn ? 'Save & sync reminder' : 'Save date & reminders'}
            </button>
            <button
              type="button"
              className="fecd-btn"
              onClick={() => {
                exportPersonalExamIcs(previewDraft)
                setStatusMsg('Calendar file (.ics) with reminders downloaded.')
              }}
            >
              Download .ics with alarms
            </button>
            <a
              href={googlePersonalExamUrl(previewDraft)}
              target="_blank"
              rel="noreferrer"
              className="fecd-btn"
            >
              Add to Google Calendar ↗
            </a>
            {editingTarget && (
              <button
                type="button"
                disabled={busy}
                className="fecd-btn is-danger"
                onClick={() => void handleRemove()}
              >
                Remove date
              </button>
            )}
          </div>

          {!signedIn && (
            <p className="fecd-signin-hint">
              Saved on this device. <Link to="/login">Sign in</Link> to sync your exam countdown and inbox reminders across devices.
            </p>
          )}
          {statusMsg && (
            <p role="status" className="fecd-status">
              {statusMsg}
            </p>
          )}
        </form>
      </div>
    </div>
  ) : null

  if (variant === 'exam') {
    if (!examId) return null
    if (!examTarget) {
      return (
        <>
          <div className="fecd-exam-bar is-empty">
            <button
              type="button"
              className="fecd-exam-trigger"
              onClick={() => openEditor(null)}
            >
              <span aria-hidden="true">📅</span>
              <span>+ Set exam date &amp; reminder</span>
            </button>
          </div>
          {modal}
        </>
      )
    }

    const daysLeft = daysUntilExam(examTarget.examDate, today)
    const pace = computeStudyPace(daysLeft, examTarget.dailyGoal)
    const tone = countdownTone(daysLeft)

    return (
      <>
        <div className={`fecd-exam-bar is-${tone}`}>
          <button
            type="button"
            className="fecd-exam-pill"
            onClick={() => openEditor(examTarget)}
            title={`Exam date: ${dateLabel(examTarget.examDate)} · ${pace.phaseLabel}`}
          >
            <span aria-hidden="true">📅</span>
            <strong>{countdownBadgeText(daysLeft)}</strong>
            <span className="fecd-exam-sep" aria-hidden="true">·</span>
            <span>{dateLabel(examTarget.examDate)}</span>
            <span className="fecd-exam-sep" aria-hidden="true">·</span>
            <span className="fecd-exam-edit">Edit</span>
          </button>
          <span className="fecd-exam-pace">
            {daysLeft >= 0
              ? `At ${examTarget.dailyGoal} Qs/day → ~${pace.totalQuestions.toLocaleString('en-IN')} Qs · ${pace.phaseLabel}`
              : pace.phaseLabel}
          </span>
          <div className="fecd-exam-quick-links">
            <button
              type="button"
              className="fecd-mini-action"
              onClick={() => exportPersonalExamIcs(examTarget)}
            >
              .ics alarm
            </button>
            <a
              href={googlePersonalExamUrl(examTarget)}
              target="_blank"
              rel="noreferrer"
              className="fecd-mini-action"
            >
              Google Cal ↗
            </a>
          </div>
        </div>
        {modal}
      </>
    )
  }

  // variant === 'home'
  if (!activeHomeTarget) {
    return (
      <>
        <section className="fecd-home-cta" aria-label="Personal exam countdown and reminders">
          <div className="fecd-home-cta-copy">
            <span className="fecd-home-cta-title">
              <span aria-hidden="true">📅</span> Set your exam date &amp; reminders
            </span>
            <span className="fecd-home-cta-sub">
              Get a live days-left countdown, daily question pace, and one-tap calendar alarms.
            </span>
          </div>
          <button
            type="button"
            className="fecd-btn is-primary"
            onClick={() => openEditor(null)}
          >
            Set exam date →
          </button>
        </section>
        {modal}
      </>
    )
  }

  const daysLeft = daysUntilExam(activeHomeTarget.examDate, today)
  const pace = computeStudyPace(daysLeft, activeHomeTarget.dailyGoal)
  const tone = countdownTone(daysLeft)
  const milestoneText = nextMilestoneLabel(daysLeft, activeHomeTarget.milestones)

  return (
    <>
      <section className={`fecd-home-card is-${tone}`} aria-labelledby="fecd-home-heading">
        <div className="fecd-home-top">
          <div className="fecd-home-title-wrap">
            <span className="fecd-eyebrow">My Exam Countdown &amp; Reminders</span>
            <div className="fecd-home-headline">
              <h2 id="fecd-home-heading" className="fecd-home-exam">
                <Link to={'/exams/' + encodeURIComponent(activeHomeTarget.examId)}>
                  {activeHomeTarget.examTitle}
                </Link>
              </h2>
              <span className={`fecd-days-badge is-${tone}`}>
                {countdownBadgeText(daysLeft)}
              </span>
              <span className="fecd-date-tag">{dateLabel(activeHomeTarget.examDate)}</span>
            </div>
          </div>

          <div className="fecd-home-top-actions">
            <button
              type="button"
              className="fecd-mini-action"
              onClick={() => openEditor(null)}
            >
              + Add exam
            </button>
            <button
              type="button"
              className="fecd-mini-action is-strong"
              onClick={() => openEditor(activeHomeTarget)}
            >
              Edit date &amp; reminders
            </button>
          </div>
        </div>

        {orderedHomeTargets.length > 1 && (
          <div className="fecd-target-tabs" role="tablist" aria-label="Your target exam dates">
            {orderedHomeTargets.map((t) => {
              const d = daysUntilExam(t.examDate, today)
              const active = t.examId === activeHomeTarget.examId
              return (
                <button
                  key={t.examId}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={'fecd-target-tab' + (active ? ' is-on' : '')}
                  onClick={() => setSelectedId(t.examId)}
                >
                  <span>{t.examTitle}</span>
                  <strong>{countdownBadgeText(d)}</strong>
                </button>
              )
            })}
          </div>
        )}

        <div className="fecd-pace-strip">
          <div className="fecd-pace-main">
            <span className="fecd-phase-pill">{pace.phaseLabel}</span>
            <strong className="fecd-pace-figure">
              {daysLeft >= 0
                ? `At ${activeHomeTarget.dailyGoal} Qs/day → ~${pace.totalQuestions.toLocaleString('en-IN')} Qs before exam`
                : 'Target date passed — set your next exam date'}
            </strong>
          </div>
          <p className="fecd-pace-tip">{pace.phaseTip}</p>
          {activeHomeTarget.note && (
            <p className="fecd-user-note">Note: {activeHomeTarget.note}</p>
          )}
        </div>

        <div className="fecd-home-foot">
          <div className="fecd-badges">
            {milestoneText && <span className="fecd-reminder-badge">🔔 {milestoneText}</span>}
            {signedIn && activeHomeTarget.serverId && (
              <span className="fecd-sync-badge">✓ Synced to calendar</span>
            )}
          </div>
          <div className="fecd-home-actions">
            <button
              type="button"
              className="fecd-action-btn"
              onClick={() => exportPersonalExamIcs(activeHomeTarget)}
            >
              Add to Calendar (.ics)
            </button>
            <a
              href={googlePersonalExamUrl(activeHomeTarget)}
              target="_blank"
              rel="noreferrer"
              className="fecd-action-btn"
            >
              Google Calendar ↗
            </a>
            <Link
              to={'/exams/' + encodeURIComponent(activeHomeTarget.examId)}
              className="fecd-action-btn is-primary"
            >
              Practise now →
            </Link>
          </div>
        </div>
      </section>
      {modal}
    </>
  )
}
