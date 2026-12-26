import { useEffect, useRef, useState } from 'react'
import type { TimelineEvent } from './types'

interface AtlasTimelineProps {
  events: TimelineEvent[]
  activeEvent: TimelineEvent | null
  onSelect: (event: TimelineEvent | null) => void
}

export default function AtlasTimeline({ events, activeEvent, onSelect }: AtlasTimelineProps) {
  const [playing, setPlaying] = useState(false)
  const timer = useRef<number | null>(null)
  const activeIndex = activeEvent ? events.findIndex((e) => e.id === activeEvent.id) : -1

  useEffect(() => {
    if (!playing) {
      if (timer.current) window.clearTimeout(timer.current)
      return
    }
    const next = activeIndex + 1
    if (next >= events.length) {
      setPlaying(false)
      return
    }
    timer.current = window.setTimeout(
      () => onSelect(events[next]),
      activeIndex === -1 ? 250 : 3400
    )
    return () => {
      if (timer.current) window.clearTimeout(timer.current)
    }
  }, [playing, activeIndex, events, onSelect])

  function togglePlay() {
    if (playing) {
      setPlaying(false)
      return
    }
    if (activeIndex >= events.length - 1) {
      onSelect(null)
    }
    setPlaying(true)
  }

  function step(delta: number) {
    setPlaying(false)
    const next = activeIndex + delta
    if (next < 0) onSelect(null)
    else if (next < events.length) onSelect(events[next])
  }

  return (
    <div className="atlas-timeline" aria-label="Chapter story timeline">
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={togglePlay}
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white shadow-sm transition-transform hover:scale-105 active:scale-95"
          style={{ background: 'var(--atlas-accent)' }}
          aria-label={playing ? 'Pause timeline story' : 'Play timeline story'}
          title={playing ? 'Pause story' : 'Play guided story through events'}
        >
          {playing ? '⏸' : '▶'}
        </button>

        <div className="flex items-center gap-1">
          <button
            type="button"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-hairline bg-card text-xs font-semibold disabled:opacity-40"
            disabled={activeIndex <= -1}
            onClick={() => step(-1)}
            aria-label="Previous event"
            title="Previous event"
          >
            ←
          </button>
          <button
            type="button"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-hairline bg-card text-xs font-semibold disabled:opacity-40"
            disabled={activeIndex >= events.length - 1}
            onClick={() => step(1)}
            aria-label="Next event"
            title="Next event"
          >
            →
          </button>
        </div>

        <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-muted">
          Story · {activeIndex >= 0 ? `${activeIndex + 1}/${events.length}` : `${events.length} events`}
        </span>

        <div className="atlas-timeline-track">
          <div className="atlas-timeline-line" />
          {events.map((evt, idx) => {
            const isActive = idx === activeIndex
            const isPassed = activeIndex >= 0 && idx < activeIndex
            return (
              <button
                key={evt.id}
                type="button"
                className={
                  'atlas-timeline-dot' +
                  (isActive ? ' is-active' : '') +
                  (isPassed ? ' is-passed' : '')
                }
                aria-label={`${evt.date}: ${evt.label}`}
                aria-pressed={isActive}
                title={`${evt.date} · ${evt.label}`}
                onClick={() => {
                  setPlaying(false)
                  onSelect(isActive ? null : evt)
                }}
              >
                <span />
              </button>
            )
          })}
        </div>

        {activeEvent && (
          <button
            type="button"
            className="text-xs font-semibold text-link underline"
            onClick={() => {
              setPlaying(false)
              onSelect(null)
            }}
          >
            Overview
          </button>
        )}
      </div>

      {activeEvent ? (
        <div
          aria-live="polite"
          className="mt-3 rounded-xl border border-hairline bg-canvas/70 px-3.5 py-2.5"
        >
          <div className="flex flex-wrap items-baseline gap-2">
            <span
              className="rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold text-white"
              style={{ background: 'var(--atlas-accent)' }}
            >
              {activeEvent.date}
            </span>
            <strong className="text-sm text-ink">{activeEvent.label}</strong>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-secondary">{activeEvent.description}</p>
        </div>
      ) : (
        <p className="mt-2 text-xs text-muted">
          Press <strong>▶</strong> for a guided fly-through or pick any milestone on the timeline.
        </p>
      )}
    </div>
  )
}
