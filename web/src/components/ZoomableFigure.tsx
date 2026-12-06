import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

export interface ZoomableFigureProps {
  src: string
  alt?: string
  caption?: string
  className?: string
  imgClassName?: string
  eager?: boolean
}

const MIN_ZOOM = 1
const MAX_ZOOM = 4
const ZOOM_STEP = 0.5

export function ZoomableFigure({
  src,
  alt = 'Original scanned figure or chart for this question',
  caption,
  className = 'mb-3 block max-w-2xl overflow-hidden rounded-[9px] border border-hairline bg-paper',
  imgClassName = 'max-h-[360px] w-full object-contain',
  eager = false,
}: ZoomableFigureProps) {
  const [open, setOpen] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const dragOrigin = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null)
  const movedRef = useRef(false)

  function openModal() {
    setZoom(1)
    setPan({ x: 0, y: 0 })
    setOpen(true)
  }

  function closeModal() {
    setOpen(false)
    setDragging(false)
    dragOrigin.current = null
  }

  function clampZoom(next: number) {
    const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(next * 100) / 100))
    if (clamped <= 1) setPan({ x: 0, y: 0 })
    setZoom(clamped)
  }

  useEffect(() => {
    if (!open) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        closeModal()
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault()
        setZoom((z) => Math.min(MAX_ZOOM, Math.round((z + ZOOM_STEP) * 100) / 100))
      } else if (e.key === '-') {
        e.preventDefault()
        setZoom((z) => {
          const next = Math.max(MIN_ZOOM, Math.round((z - ZOOM_STEP) * 100) / 100)
          if (next <= 1) setPan({ x: 0, y: 0 })
          return next
        })
      } else if (e.key === '0') {
        e.preventDefault()
        setZoom(1)
        setPan({ x: 0, y: 0 })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (zoom <= 1) return
    e.currentTarget.setPointerCapture(e.pointerId)
    dragOrigin.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y }
    movedRef.current = false
    setDragging(true)
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!dragOrigin.current) return
    const dx = e.clientX - dragOrigin.current.x
    const dy = e.clientY - dragOrigin.current.y
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) movedRef.current = true
    setPan({ x: dragOrigin.current.panX + dx, y: dragOrigin.current.panY + dy })
  }

  function handlePointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (dragOrigin.current) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId)
      } catch {
        // Ignore if pointer capture already released
      }
    }
    dragOrigin.current = null
    setDragging(false)
  }

  function handleImageClick(e: React.MouseEvent) {
    e.stopPropagation()
    if (movedRef.current) {
      movedRef.current = false
      return
    }
    if (zoom < 2) {
      clampZoom(2)
    } else {
      clampZoom(1)
    }
  }

  function handleWheel(e: React.WheelEvent) {
    e.preventDefault()
    const delta = e.deltaY < 0 ? 0.25 : -0.25
    clampZoom(zoom + delta)
  }

  return (
    <>
      <figure className={className}>
        <button
          type="button"
          onClick={openModal}
          className="group relative block w-full cursor-zoom-in bg-white text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-link"
          aria-label="Zoom question figure"
        >
          <img
            src={src}
            loading={eager ? 'eager' : 'lazy'}
            decoding="async"
            alt={alt}
            className={imgClassName}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute right-2 top-2 rounded-full border border-hairline bg-paper/95 px-2.5 py-1 font-mono text-[11px] font-medium text-ink shadow-sm transition group-hover:border-link group-hover:text-link"
          >
            🔍 Zoom
          </span>
        </button>
        <figcaption className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline px-3 py-2 font-mono text-xs uppercase tracking-wide text-muted">
          <button
            type="button"
            onClick={openModal}
            className="cursor-zoom-in text-left hover:text-ink"
          >
            {caption ? `${caption} · click to zoom` : 'Original source figure · click to zoom'}
          </button>
          <a
            href={src}
            target="_blank"
            rel="noreferrer"
            className="text-link hover:underline"
            onClick={(e) => e.stopPropagation()}
          >
            Open tab ↗
          </a>
        </figcaption>
      </figure>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Zoomed question figure"
            className="fixed inset-0 z-[1000] flex flex-col bg-black/85 backdrop-blur-sm"
            onClick={closeModal}
          >
            <div
              className="flex flex-wrap items-center justify-between gap-2 border-b border-white/15 bg-black/60 px-4 py-2.5 text-white"
              onClick={(e) => e.stopPropagation()}
            >
              <span className="truncate font-mono text-xs uppercase tracking-wide text-white/80">
                {caption || 'Question figure'} · click image or scroll to zoom
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => clampZoom(zoom - ZOOM_STEP)}
                  disabled={zoom <= MIN_ZOOM}
                  className="rounded-md border border-white/25 bg-white/10 px-2.5 py-1 font-mono text-xs text-white hover:bg-white/20 disabled:opacity-40"
                  aria-label="Zoom out"
                >
                  −
                </button>
                <span className="min-w-[3.4rem] text-center font-mono text-xs tabular-nums text-white">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => clampZoom(zoom + ZOOM_STEP)}
                  disabled={zoom >= MAX_ZOOM}
                  className="rounded-md border border-white/25 bg-white/10 px-2.5 py-1 font-mono text-xs text-white hover:bg-white/20 disabled:opacity-40"
                  aria-label="Zoom in"
                >
                  +
                </button>
                <button
                  type="button"
                  onClick={() => clampZoom(1)}
                  className="rounded-md border border-white/25 bg-white/10 px-2.5 py-1 font-mono text-xs text-white hover:bg-white/20"
                >
                  Fit
                </button>
                <button
                  type="button"
                  onClick={() => clampZoom(2)}
                  className="rounded-md border border-white/25 bg-white/10 px-2.5 py-1 font-mono text-xs text-white hover:bg-white/20"
                >
                  2×
                </button>
                <a
                  href={src}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-md border border-white/25 bg-white/10 px-2.5 py-1 font-mono text-xs text-white hover:bg-white/20"
                >
                  New tab ↗
                </a>
                <button
                  type="button"
                  onClick={closeModal}
                  className="ml-1 rounded-md bg-white px-3 py-1 font-mono text-xs font-semibold text-black hover:bg-white/90"
                  aria-label="Close zoomed figure"
                >
                  Close ✕
                </button>
              </div>
            </div>

            <div
              className={
                'relative flex flex-1 items-center justify-center overflow-hidden p-4 select-none ' +
                (zoom > 1 ? (dragging ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-zoom-in')
              }
              onWheel={handleWheel}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
            >
              <div
                onClick={handleImageClick}
                style={{
                  transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                  transition: dragging ? 'none' : 'transform 140ms ease-out',
                }}
                className="max-h-full max-w-full rounded-lg bg-white p-3 shadow-2xl"
              >
                <img
                  src={src}
                  alt={alt}
                  draggable={false}
                  className="max-h-[82vh] max-w-[92vw] object-contain"
                />
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  )
}
