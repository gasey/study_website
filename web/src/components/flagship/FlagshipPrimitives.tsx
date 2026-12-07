import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'

/* ── 1. Geometric Sunburst Hero-as-First-Card (CodePen Cards Grid inspired) ── */
export interface SunburstMetric {
  value: string
  label: string
}

export function SunburstHeroCard({
  badge,
  title,
  subtitle,
  accent,
  backgroundImage,
  topSlot,
  metrics,
  primaryCta,
  secondaryCta,
}: {
  badge: string
  title: string
  subtitle: string
  accent: string
  backgroundImage?: string
  topSlot?: ReactNode
  metrics: SunburstMetric[]
  primaryCta: { label: string; to?: string; onClick?: () => void }
  secondaryCta: { label: string; to?: string; onClick?: () => void }
}) {
  return (
    <article
      className="fm-card fm-sunburst-hero"
      style={{
        ['--fm-accent' as string]: accent,
        ...(backgroundImage
          ? {
              backgroundImage: `radial-gradient(circle at 20% 20%, rgba(11, 17, 32, 0.93) 0%, rgba(11, 17, 32, 0.78) 58%, rgba(11, 17, 32, 0.64) 100%), repeating-conic-gradient(from 0deg at 86% 18%, rgba(255, 255, 255, 0.06) 0deg 8deg, rgba(255, 255, 255, 0.01) 8deg 10deg), url(${backgroundImage})`,
              backgroundSize: 'cover',
              backgroundPosition: 'center',
            }
          : {}),
      }}
    >
      <div className="fm-sunburst-inner">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="fm-sunburst-badge">{badge}</span>
            {topSlot}
          </div>
          <h2 className="fm-sunburst-title">{title}</h2>
          <p className="fm-sunburst-sub">{subtitle}</p>
        </div>

        <div className="space-y-3">
          <div className="fm-sunburst-metrics">
            {metrics.map((m) => (
              <div key={m.label} className="fm-sunburst-metric">
                <strong>{m.value}</strong>
                <span>{m.label}</span>
              </div>
            ))}
          </div>

          <div className="fm-sunburst-actions">
            {primaryCta.onClick ? (
              <button type="button" onClick={primaryCta.onClick} className="fm-btn-light">
                {primaryCta.label}
              </button>
            ) : (
              <Link to={primaryCta.to || '#'} className="fm-btn-light">
                {primaryCta.label}
              </Link>
            )}
            {secondaryCta.onClick ? (
              <button type="button" onClick={secondaryCta.onClick} className="fm-btn-glass">
                {secondaryCta.label}
              </button>
            ) : (
              <Link to={secondaryCta.to || '#'} className="fm-btn-glass">
                {secondaryCta.label}
              </Link>
            )}
          </div>
        </div>
      </div>
    </article>
  )
}

/* ── 2. 3D Perspective Accordion Gallery (React Bits inspired) ───────────── */
export interface AccordionSlide {
  id: string
  indexLabel: string
  title: string
  shortLabel: string
  weightLabel: string
  countLabel: string
  description: string
  image: string
  accent: string
  subtopics: string[]
  practiceHref: string
  browseHref: string
  primaryLabel?: string
  secondaryLabel?: string
  onPrimaryClick?: () => void
  onSecondaryClick?: () => void
}

export function ExamAccordionGallery({
  eyebrow,
  heading,
  hint = 'Hover, tap, or use ←/→ keys',
  slides,
  rightSlot,
}: {
  eyebrow: string
  heading: string
  hint?: string
  slides: AccordionSlide[]
  rightSlot?: ReactNode
}) {
  const [activeIndex, setActiveIndex] = useState(0)
  const safeActive = activeIndex < slides.length ? activeIndex : 0

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>, idx: number) {
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((idx + 1) % slides.length)
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((idx - 1 + slides.length) % slides.length)
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      setActiveIndex(idx)
    }
  }

  if (!slides.length) return null

  return (
    <section aria-label={heading}>
      <div className="fm-section-head">
        <div>
          <span className="fm-card-kicker">{eyebrow}</span>
          <h2>{heading}</h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {rightSlot}
          <span className="text-xs font-medium text-secondary">{hint}</span>
        </div>
      </div>

      <div className="fm-ag-stage" role="list">
        {slides.map((slide, idx) => {
          const isActive = idx === safeActive
          const offset = Math.max(-1.5, Math.min(1.5, safeActive - idx))
          const tiltClass = isActive ? 'is-active' : idx < safeActive ? 'is-before' : 'is-after'
          return (
            <div
              key={slide.id}
              role="listitem"
              tabIndex={0}
              aria-current={isActive ? 'true' : undefined}
              className={`fm-ag-panel ${tiltClass}`}
              style={{
                ['--fm-panel-accent' as string]: slide.accent,
                ['--fm-parallax' as string]: `${Math.round(offset * 18)}px`,
              }}
              onMouseEnter={() => setActiveIndex(idx)}
              onFocus={() => setActiveIndex(idx)}
              onClick={() => setActiveIndex(idx)}
              onKeyDown={(e) => onKeyDown(e, idx)}
            >
              <img
                src={slide.image}
                alt=""
                aria-hidden="true"
                loading="lazy"
                decoding="async"
                fetchPriority={isActive ? 'auto' : 'low'}
                className="fm-ag-bg"
              />
              <div className="fm-ag-scrim" aria-hidden="true" />

              <div className="fm-ag-rail" aria-hidden={isActive}>
                <span className="fm-ag-rail-index">{slide.indexLabel}</span>
                <span className="fm-ag-rail-label">{slide.shortLabel}</span>
                <span className="fm-ag-rail-count">{slide.countLabel}</span>
              </div>

              <div className="fm-ag-content">
                <div className="fm-ag-top-row">
                  <span className="fm-ag-weight">{slide.weightLabel}</span>
                  <span className="fm-ag-weight">{slide.countLabel}</span>
                </div>

                <div>
                  <div className="fm-ag-caption-wrap">
                    <span className="fm-ag-bar" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <h3 className="fm-ag-title">{slide.title}</h3>
                      <p className="fm-ag-desc">{slide.description}</p>
                    </div>
                  </div>

                  {slide.subtopics.length > 0 && (
                    <div className="fm-ag-chips">
                      {slide.subtopics.slice(0, 3).map((t) => (
                        <span key={t} className="fm-ag-subchip">
                          {t}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="fm-ag-actions">
                    {slide.onPrimaryClick ? (
                      <button
                        type="button"
                        className="fm-btn-light"
                        onClick={(e) => {
                          e.stopPropagation()
                          slide.onPrimaryClick?.()
                        }}
                      >
                        {slide.primaryLabel || 'Practice →'}
                      </button>
                    ) : (
                      <Link
                        to={slide.practiceHref}
                        className="fm-btn-light"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {slide.primaryLabel || 'Practice →'}
                      </Link>
                    )}
                    {slide.onSecondaryClick ? (
                      <button
                        type="button"
                        className="fm-btn-glass"
                        onClick={(e) => {
                          e.stopPropagation()
                          slide.onSecondaryClick?.()
                        }}
                      >
                        {slide.secondaryLabel || 'Browse'}
                      </button>
                    ) : (
                      <Link
                        to={slide.browseHref}
                        className="fm-btn-glass"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {slide.secondaryLabel || 'Browse'}
                      </Link>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}

/* ── 3. Spring Masonry Checkboxes (Jon Kantner FLIP reflow inspired) ─────── */
export interface MasonryOption {
  id: string
  label: string
  count?: number
  subjectId?: string
  topicId?: string
  paperId?: string
  mode?: 'unseen' | 'wrong' | 'written'
}

export function MasonryFilterCloud({
  eyebrow,
  heading,
  description,
  options,
  selectedIds,
  onToggle,
  onClear,
  footerSummary,
  actions,
  headerRight,
}: {
  eyebrow: string
  heading: string
  description: string
  options: MasonryOption[]
  selectedIds: string[]
  onToggle: (id: string) => void
  onClear: () => void
  footerSummary: string
  actions: ReactNode
  headerRight?: ReactNode
}) {
  const itemRefs = useRef<Record<string, HTMLLabelElement | null>>({})
  const prevRects = useRef<Map<string, DOMRect>>(new Map())

  const capturePositions = useCallback(() => {
    const map = new Map<string, DOMRect>()
    for (const opt of options) {
      const el = itemRefs.current[opt.id]
      if (el) map.set(opt.id, el.getBoundingClientRect())
    }
    prevRects.current = map
  }, [options])

  useLayoutEffect(() => {
    if (typeof window === 'undefined') return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const prev = prevRects.current
    if (!prev.size) return
    for (const opt of options) {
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
            duration: 380,
            easing: 'cubic-bezier(0.34, 1.45, 0.64, 1)',
          },
        )
      }
    }
    prevRects.current = new Map()
  }, [selectedIds, options])

  return (
    <section className="fm-masonry-card" aria-label={heading}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <span className="fm-card-kicker">{eyebrow}</span>
          <h3 className="fm-card-title mt-0.5">{heading}</h3>
          <p className="fm-card-copy mt-1">{description}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {headerRight}
          {selectedIds.length > 0 && (
            <button type="button" onClick={() => { capturePositions(); onClear() }} className="fm-queue-btn">
              Reset ({selectedIds.length})
            </button>
          )}
        </div>
      </div>

      <div className="fm-masonry-cloud" role="group" aria-label={heading}>
        {options.map((opt) => {
          const checked = selectedIds.includes(opt.id)
          return (
            <label
              key={opt.id}
              ref={(node) => {
                itemRefs.current[opt.id] = node
              }}
              className="fm-chip"
              data-checked={checked ? 'true' : 'false'}
            >
              <input
                type="checkbox"
                className="fm-chip-input"
                checked={checked}
                onChange={() => {
                  capturePositions()
                  onToggle(opt.id)
                }}
              />
              <span>{opt.label}</span>
              {typeof opt.count === 'number' && (
                <span className="fm-chip-count">{opt.count.toLocaleString('en-IN')}</span>
              )}
              <span className="fm-chip-slot" aria-hidden="true">
                <svg className="fm-chip-svg" viewBox="0 0 20 20" fill="none">
                  <circle cx="10" cy="10" r="9" fill="currentColor" fillOpacity="0.18" />
                  <path
                    d="M6.2 10.3L8.8 12.9L14 7.4"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
            </label>
          )
        })}
      </div>

      <div className="fm-masonry-foot">
        <span className="text-xs font-semibold text-secondary">{footerSummary}</span>
        <div className="flex flex-wrap gap-2">{actions}</div>
      </div>
    </section>
  )
}

/* ── 4. Element-Scoped View Transition Reorderable Queue (Bramus inspired) ─ */
export interface QueueItem {
  id: string
  title: string
  subtitle: string
  count: number
  href: string
  ctaLabel?: string
  gradA: string
  gradB: string
}

type DocWithVT = Document & {
  startViewTransition?: (cb: () => void) => { finished: Promise<void> }
}

type ElemWithVT = HTMLElement & {
  startViewTransition?: (cb: () => void) => { finished: Promise<void> }
}

export function StudyQueueDeck({
  storageKey,
  eyebrow,
  heading,
  items,
  popoverTitle,
  popoverLines,
  headerRight,
}: {
  storageKey: string
  eyebrow: string
  heading: string
  items: QueueItem[]
  popoverTitle: string
  popoverLines: string[]
  headerRight?: ReactNode
}) {
  const listRef = useRef<HTMLUListElement | null>(null)
  const [popoverOpen, setPopoverOpen] = useState(false)
  const [order, setOrder] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || '[]')
      if (Array.isArray(saved) && saved.length) return saved.map(String)
    } catch {
      /* ignore */
    }
    return items.map((i) => i.id)
  })

  const orderedItems = [
    ...order
      .map((id) => items.find((i) => i.id === id))
      .filter((x): x is QueueItem => Boolean(x)),
    ...items.filter((i) => !order.includes(i.id)),
  ]

  function commitOrder(nextIds: string[]) {
    const apply = () => {
      setOrder(nextIds)
      try {
        localStorage.setItem(storageKey, JSON.stringify(nextIds))
      } catch {
        /* ignore */
      }
    }

    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reduced) {
      apply()
      return
    }

    const listEl = listRef.current as ElemWithVT | null
    if (listEl && typeof listEl.startViewTransition === 'function') {
      listEl.startViewTransition(apply)
      return
    }

    const doc = document as DocWithVT
    if (typeof doc.startViewTransition === 'function') {
      doc.startViewTransition(apply)
      return
    }

    apply()
  }

  function shuffle() {
    const ids = orderedItems.map((i) => i.id)
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[ids[i], ids[j]] = [ids[j], ids[i]]
    }
    commitOrder(ids)
  }

  function reverse() {
    commitOrder([...orderedItems.map((i) => i.id)].reverse())
  }

  function sortByWeight() {
    commitOrder([...items].sort((a, b) => b.count - a.count).map((i) => i.id))
  }

  function move(idx: number, delta: -1 | 1) {
    const target = idx + delta
    if (target < 0 || target >= orderedItems.length) return
    const ids = orderedItems.map((i) => i.id)
    ;[ids[idx], ids[target]] = [ids[target], ids[idx]]
    commitOrder(ids)
  }

  return (
    <section className="fm-queue-card" aria-label={heading}>
      <div className="fm-queue-toolbar">
        <div>
          <span className="fm-card-kicker">{eyebrow}</span>
          <h3 className="fm-card-title mt-0.5">{heading}</h3>
        </div>
        <div className="fm-queue-controls">
          {headerRight}
          <button type="button" onClick={shuffle} className="fm-shuffle-btn">
            ⇄ Shuffle
          </button>
          <button type="button" onClick={sortByWeight} className="fm-queue-btn">
            High-yield
          </button>
          <button type="button" onClick={reverse} className="fm-queue-btn">
            ⇅ Reverse
          </button>
          <button
            type="button"
            aria-expanded={popoverOpen}
            onClick={() => setPopoverOpen((v) => !v)}
            className="fm-queue-btn"
          >
            {popoverOpen ? 'Close blueprint' : 'Blueprint ⓘ'}
          </button>
        </div>
      </div>

      <div className="fm-queue-stage">
        {popoverOpen && (
          <aside role="dialog" aria-label={popoverTitle} className="fm-queue-popover">
            <div className="flex items-start justify-between gap-2">
              <strong className="text-sm font-bold text-ink">{popoverTitle}</strong>
              <button
                type="button"
                onClick={() => setPopoverOpen(false)}
                className="text-xs font-semibold text-secondary underline"
              >
                Close
              </button>
            </div>
            <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-secondary">
              {popoverLines.map((line) => (
                <li key={line}>• {line}</li>
              ))}
            </ul>
          </aside>
        )}

        <ul ref={listRef} className="fm-queue-list">
          {orderedItems.map((item, idx) => (
            <li
              key={item.id}
              className="fm-queue-row"
              style={{
                viewTransitionName: `fm-q-${storageKey.replace(/[^a-z0-9]/gi, '')}-${item.id.replace(/[^a-z0-9]/gi, '')}`,
                ['--fm-row-a' as string]: item.gradA,
                ['--fm-row-b' as string]: item.gradB,
              }}
            >
              <span className="fm-queue-badge">{String(idx + 1).padStart(2, '0')}</span>
              <div className="fm-queue-meta">
                <strong>{item.title}</strong>
                <span>{item.subtitle}</span>
              </div>
              <div className="fm-queue-row-actions">
                <button
                  type="button"
                  aria-label={`Move ${item.title} up`}
                  disabled={idx === 0}
                  onClick={() => move(idx, -1)}
                  className="fm-arrow-btn"
                >
                  ↑
                </button>
                <button
                  type="button"
                  aria-label={`Move ${item.title} down`}
                  disabled={idx === orderedItems.length - 1}
                  onClick={() => move(idx, 1)}
                  className="fm-arrow-btn"
                >
                  ↓
                </button>
                <Link
                  to={item.href}
                  className="inline-flex min-h-8 items-center rounded-pill border border-ink bg-ink px-3 text-xs font-semibold text-paper hover:opacity-90"
                >
                  {item.ctaLabel || 'Study →'}
                </Link>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
