import { useCallback, useLayoutEffect, useRef } from 'react'

export interface MasonryCheckboxOption {
  id: string
  label: string
  count?: number
}

export function MasonryCheckboxFilter({
  label,
  options,
  selectedIds,
  onToggle,
  compact = false,
  maxVisible,
}: {
  label: string
  options: MasonryCheckboxOption[]
  selectedIds: string[]
  onToggle: (id: string) => void
  compact?: boolean
  maxVisible?: number
}) {
  const itemRefs = useRef<Record<string, HTMLLabelElement | null>>({})
  const prevRects = useRef<Map<string, DOMRect>>(new Map())

  const visible = maxVisible ? options.slice(0, maxVisible) : options

  const capturePositions = useCallback(() => {
    const map = new Map<string, DOMRect>()
    for (const opt of visible) {
      const el = itemRefs.current[opt.id]
      if (el) map.set(opt.id, el.getBoundingClientRect())
    }
    prevRects.current = map
  }, [visible])

  useLayoutEffect(() => {
    if (typeof window === 'undefined') return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const prev = prevRects.current
    if (!prev.size) return
    for (const opt of visible) {
      const el = itemRefs.current[opt.id]
      const before = prev.get(opt.id)
      if (!el || !before) continue
      const after = el.getBoundingClientRect()
      const dx = before.left - after.left
      const dy = before.top - after.top
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        el.animate(
          [
            { transform: `translate(${dx}px, ${dy}px)` },
            { transform: 'translate(0px, 0px)' },
          ],
          {
            duration: 320,
            easing: 'cubic-bezier(0.34, 1.45, 0.64, 1)',
          },
        )
      }
    }
    prevRects.current = new Map()
  }, [selectedIds, visible])

  if (!visible.length) return null

  return (
    <div className={`mcf-wrap${compact ? ' is-compact' : ''}`} role="group" aria-label={label}>
      {visible.map((opt) => {
        const checked = selectedIds.includes(opt.id)
        return (
          <label
            key={opt.id}
            ref={(el) => {
              itemRefs.current[opt.id] = el
            }}
            className={`mcf-pill${checked ? ' is-checked' : ''}`}
          >
            <input
              type="checkbox"
              className="mcf-input"
              checked={checked}
              onChange={() => {
                capturePositions()
                onToggle(opt.id)
              }}
            />
            <span className="mcf-check" aria-hidden="true">
              <svg viewBox="0 0 12 10" width="10" height="8" fill="none">
                <path
                  d="M1.5 5.2L4.4 8L10.5 1.8"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <span className="mcf-label">{opt.label}</span>
            {opt.count !== undefined && <span className="mcf-count">{opt.count}</span>}
          </label>
        )
      })}
    </div>
  )
}
