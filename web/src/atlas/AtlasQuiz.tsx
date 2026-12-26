import { useState } from 'react'
import type { Chapter, QuizItem } from './types'
import { distanceKm, readAtlasQuizProgress, recordAtlasQuizAttempt } from './geo'

interface AtlasQuizProps {
  chapter: Chapter
  mapClick: { lat: number; lng: number } | null
  onClearClick: () => void
  onAnswerState: (state: {
    active: boolean
    needsMapClick: boolean
    answerMarker: { lat: number; lng: number; toleranceKm: number; label?: string } | null
  }) => void
  onExit: () => void
}

export default function AtlasQuiz({
  chapter,
  mapClick,
  onClearClick,
  onAnswerState,
  onExit,
}: AtlasQuizProps) {
  const items = chapter.quiz ?? []
  const [index, setIndex] = useState(0)
  const [selected, setSelected] = useState<number | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [lastCorrect, setLastCorrect] = useState<boolean | null>(null)
  const [lastDistKm, setLastDistKm] = useState<number | null>(null)
  const [sessionScore, setSessionScore] = useState(0)

  const item: QuizItem | undefined = items[index]
  const total = items.length

  if (!total) {
    return (
      <div className="space-y-3 py-2">
        <p className="text-sm text-secondary">No interactive quiz questions are attached to this chapter yet.</p>
        <button
          type="button"
          onClick={onExit}
          className="min-h-10 rounded-lg border border-hairline bg-card px-4 text-xs font-semibold"
        >
          Back to study notes
        </button>
      </div>
    )
  }

  function handleSubmit() {
    if (!item || submitted) return
    let correct = false
    let dist: number | null = null

    if (item.type === 'mcq') {
      if (selected === null) return
      correct = selected === item.answerIndex
    } else {
      if (!mapClick) return
      dist = Math.round(distanceKm(mapClick, { lat: item.answer.lat, lng: item.answer.lng }))
      correct = dist <= item.answer.toleranceKm
    }

    setLastCorrect(correct)
    setLastDistKm(dist)
    setSubmitted(true)
    if (correct) setSessionScore((s) => s + 1)
    recordAtlasQuizAttempt(chapter.id, item.id, correct)

    if (item.type === 'map_click') {
      onAnswerState({
        active: true,
        needsMapClick: false,
        answerMarker: {
          lat: item.answer.lat,
          lng: item.answer.lng,
          toleranceKm: item.answer.toleranceKm,
          label: correct ? `Correct (${dist} km)` : `Target (${dist} km away)`,
        },
      })
    }
  }

  function handleNext() {
    const nextIdx = index + 1
    setIndex(nextIdx)
    setSelected(null)
    setSubmitted(false)
    setLastCorrect(null)
    setLastDistKm(null)
    onClearClick()
    const nextItem = items[nextIdx]
    onAnswerState({
      active: !!nextItem,
      needsMapClick: nextItem?.type === 'map_click',
      answerMarker: null,
    })
  }

  function handleRestart() {
    setIndex(0)
    setSelected(null)
    setSubmitted(false)
    setLastCorrect(null)
    setLastDistKm(null)
    setSessionScore(0)
    onClearClick()
    onAnswerState({
      active: true,
      needsMapClick: items[0]?.type === 'map_click',
      answerMarker: null,
    })
  }

  // Completed summary
  if (!item) {
    const saved = readAtlasQuizProgress()[chapter.id]
    const mastered = saved ? items.filter((q) => saved.completed.includes(q.id)).length : sessionScore
    const pct = Math.round((sessionScore / total) * 100)
    const radius = 34
    const circumference = 2 * Math.PI * radius
    return (
      <div className="flex flex-col items-center py-6 text-center">
        <div className="atlas-anim-correct relative mb-4 h-24 w-24">
          <svg viewBox="0 0 80 80" className="h-24 w-24 -rotate-90">
            <circle cx="40" cy="40" r={radius} fill="none" stroke="var(--border)" strokeWidth="7" />
            <circle
              cx="40"
              cy="40"
              r={radius}
              fill="none"
              stroke="var(--atlas-accent)"
              strokeWidth="7"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={circumference * (1 - pct / 100)}
            />
          </svg>
          <div className="absolute inset-0 flex items-center justify-center font-display text-xl font-bold">
            {pct}%
          </div>
        </div>
        <h3 className="font-display text-lg font-bold">Chapter quiz complete</h3>
        <p className="mt-1 text-sm text-secondary">
          {sessionScore} of {total} right this round · {mastered}/{total} mastered overall.
        </p>
        <p className="mt-2 text-xs text-muted">
          Practice quiz · saved locally on this device (0 XP · use bank questions below for scored practice).
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2.5">
          <button
            type="button"
            onClick={handleRestart}
            className="min-h-10 rounded-pill border border-hairline bg-card px-4 text-xs font-semibold"
          >
            Retake quiz
          </button>
          <button
            type="button"
            onClick={onExit}
            className="min-h-10 rounded-pill px-4 text-xs font-semibold text-white"
            style={{ background: 'var(--atlas-accent)' }}
          >
            Back to study notes
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div>
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-mono font-semibold uppercase tracking-wider text-muted">
            Q{index + 1} / {total} · {item.type === 'map_click' ? 'Pin on map' : 'MCQ'}
          </span>
          <button type="button" onClick={onExit} className="font-semibold text-link underline">
            Exit quiz
          </button>
        </div>
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-canvas">
          <div
            className="h-full rounded-full transition-all duration-300"
            style={{
              width: `${((index + (submitted ? 1 : 0)) / total) * 100}%`,
              background: 'var(--atlas-accent)',
            }}
          />
        </div>
      </div>

      <p className="text-sm font-semibold leading-snug text-ink">{item.question}</p>

      {item.type === 'mcq' ? (
        <div className="space-y-2">
          {item.options.map((opt, idx) => {
            const isSel = selected === idx
            const isRight = submitted && idx === item.answerIndex
            const isWrong = submitted && isSel && idx !== item.answerIndex
            return (
              <button
                key={idx}
                type="button"
                disabled={submitted}
                onClick={() => setSelected(idx)}
                className={
                  'flex min-h-11 w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left text-xs leading-relaxed transition-colors ' +
                  (isRight
                    ? 'border-[#0f7a57] bg-[#d5f2e5]/60 font-semibold text-ink'
                    : isWrong
                      ? 'border-[#c0301e] bg-[#fbddd7]/60 text-ink'
                      : isSel
                        ? 'border-[var(--atlas-accent)] bg-canvas font-semibold text-ink'
                        : 'border-hairline bg-card text-ink hover:bg-canvas')
                }
              >
                <span className="mt-0.5 shrink-0 font-mono text-[11px] font-bold text-muted">
                  {String.fromCharCode(65 + idx)}
                </span>
                <span>{opt}</span>
              </button>
            )
          })}
        </div>
      ) : (
        <div className="rounded-xl border border-hairline bg-canvas/70 p-3 text-xs">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-muted">
            Tap on the map
          </p>
          {mapClick ? (
            <p className="mt-1 text-ink">
              Pin placed at{' '}
              <span className="font-mono font-semibold">
                {mapClick.lat.toFixed(2)}°N, {mapClick.lng.toFixed(2)}°E
              </span>
              {!submitted && ' — tap elsewhere to adjust, then submit.'}
            </p>
          ) : (
            <p className="mt-1 text-secondary">
              Study overlays are temporarily hidden. Click directly on the map where you think this feature is located.
            </p>
          )}
        </div>
      )}

      {submitted && (
        <div
          role="status"
          className={
            'rounded-xl border p-3 text-xs leading-relaxed ' +
            (lastCorrect ? 'atlas-anim-correct border-[#0f7a57] bg-[#d5f2e5]/45' : 'atlas-anim-shake border-[#c0301e] bg-[#fbddd7]/45')
          }
        >
          <p className="font-bold" style={{ color: lastCorrect ? '#0f7a57' : '#c0301e' }}>
            {lastCorrect ? '✓ Correct!' : '✕ Not quite.'}
            {lastDistKm !== null && ` (${lastDistKm} km from target · tolerance ${item.type === 'map_click' ? item.answer.toleranceKm : 0} km)`}
          </p>
          <p className="mt-1 text-ink">{item.explanation}</p>
        </div>
      )}

      <div className="pt-1">
        {!submitted ? (
          <button
            type="button"
            disabled={item.type === 'mcq' ? selected === null : !mapClick}
            onClick={handleSubmit}
            className="min-h-11 w-full rounded-pill px-4 text-xs font-bold text-white transition-opacity disabled:opacity-40"
            style={{ background: 'var(--atlas-accent)' }}
          >
            Check answer
          </button>
        ) : (
          <button
            type="button"
            onClick={handleNext}
            className="min-h-11 w-full rounded-pill px-4 text-xs font-bold text-white"
            style={{ background: 'var(--atlas-accent)' }}
          >
            {index + 1 < total ? 'Next question →' : 'See results'}
          </button>
        )}
      </div>

      <p className="text-[11px] leading-relaxed text-muted">
        Practice quiz · saved locally (0 XP). Use &ldquo;Asked from this map&rdquo; below for scored MPSC bank questions.
      </p>
    </div>
  )
}
