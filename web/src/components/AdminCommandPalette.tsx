import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ADMIN_SECTIONS,
  PINNED_ADMIN_VIEWS,
  adminTabHref,
  canOpenAdminTab,
  sectionForAdminTab,
  type AdminGrant,
} from '../lib/adminNavigation'
import { reviewRequest } from '../lib/review'

interface LiveSearchPayload {
  questions: { id: string; stem: string; status: string; subject_label: string | null }[]
  papers: { id: string; title: string; year: number | null; paper_subject: string | null }[]
  guides: { slug: string; title: string; status: string; subject_id: string | null }[]
  accounts: { id: string; email: string; handle: string }[]
}

interface PaletteItem {
  id: string
  label: string
  detail: string
  group: string
  to: string
  badge?: string
}

export default function AdminCommandPalette({
  open,
  grants,
  onClose,
}: {
  open: boolean
  grants: readonly AdminGrant[]
  onClose: () => void
}) {
  const navigate = useNavigate()
  const inputRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [liveItems, setLiveItems] = useState<PaletteItem[]>([])

  useEffect(() => {
    if (!open) {
      setLiveItems([])
      return
    }
    const q = query.trim()
    if (q.length < 2) {
      setLiveItems([])
      return
    }
    let alive = true
    const timer = window.setTimeout(() => {
      reviewRequest<LiveSearchPayload>(
        '/admin/cc/search?' + new URLSearchParams({ q, limit: '5' }),
      )
        .then((res) => {
          if (!alive) return
          const out: PaletteItem[] = []
          for (const qu of res.questions || []) {
            out.push({
              id: `q:${qu.id}`,
              label: `${qu.id} · ${qu.stem}`,
              detail: `${qu.subject_label || 'Unclassified'} · ${qu.status}`,
              group: 'Questions',
              to: `/admin/bank?tab=questions&question=${encodeURIComponent(qu.id)}`,
              badge: 'Question',
            })
          }
          for (const acc of res.accounts || []) {
            out.push({
              id: `u:${acc.id}`,
              label: `@${acc.handle}`,
              detail: acc.email,
              group: 'Accounts',
              to: `/admin/bank?tab=users&user=${encodeURIComponent(acc.id)}`,
              badge: 'Account',
            })
          }
          for (const g of res.guides || []) {
            out.push({
              id: `g:${g.slug}`,
              label: g.title,
              detail: `/guides/${g.slug} · ${g.status}`,
              group: 'Content',
              to: '/admin/bank?tab=guides-studio',
              badge: 'Guide',
            })
          }
          for (const p of res.papers || []) {
            out.push({
              id: `p:${p.id}`,
              label: `${p.title}${p.year ? ` (${p.year})` : ''}`,
              detail: p.paper_subject || p.id,
              group: 'Papers',
              to: `/admin/bank?tab=questions&paper=${encodeURIComponent(p.id)}`,
              badge: 'Paper',
            })
          }
          setLiveItems(out)
        })
        .catch(() => {
          if (alive) setLiveItems([])
        })
    }, 220)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [open, query])

  const items = useMemo<PaletteItem[]>(() => {
    const pinned: PaletteItem[] = PINNED_ADMIN_VIEWS.filter((p) =>
      canOpenAdminTab(p.tab, grants),
    ).map((p) => ({
      id: `pin:${p.tab}`,
      label: p.label,
      detail: 'Pinned workspace shortcut',
      group: 'Pinned views',
      to: adminTabHref(p.tab),
      badge: sectionForAdminTab(p.tab).label,
    }))

    const tools: PaletteItem[] = ADMIN_SECTIONS.filter((s) =>
      canOpenAdminTab(s[0], grants),
    ).map((s) => ({
      id: `tab:${s[0]}`,
      label: s[1],
      detail: s[4],
      group: sectionForAdminTab(s[0]).label,
      to: adminTabHref(s[0]),
      badge: s[0],
    }))

    const quick: PaletteItem[] = [
      {
        id: 'site:library',
        label: 'View learner site (Library)',
        detail: 'Leave Control Centre and open the public Library',
        group: 'Navigation',
        to: '/library',
      },
      {
        id: 'site:security',
        label: 'Account security & MFA',
        detail: 'Verify your 15-minute staff authenticator session',
        group: 'Navigation',
        to: '/account/security',
      },
    ]

    return [...pinned, ...tools, ...quick]
  }, [grants])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items.slice(0, 14)
    const navMatches = items
      .filter((item) =>
        `${item.label} ${item.detail} ${item.group} ${item.badge || ''}`
          .toLowerCase()
          .includes(q),
      )
      .slice(0, 12)
    return [...liveItems, ...navMatches].slice(0, 22)
  }, [items, liveItems, query])

  useEffect(() => {
    if (!open) return
    setQuery('')
    setActiveIndex(0)
    const id = window.setTimeout(() => inputRef.current?.focus(), 10)
    return () => window.clearTimeout(id)
  }, [open])

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  if (!open) return null

  function choose(item: PaletteItem) {
    onClose()
    navigate(item.to)
  }

  return (
    <div
      className="cc-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Control centre command search"
        className="cc-palette"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            onClose()
          } else if (e.key === 'ArrowDown' && filtered.length) {
            e.preventDefault()
            setActiveIndex((i) => (i + 1) % filtered.length)
          } else if (e.key === 'ArrowUp' && filtered.length) {
            e.preventDefault()
            setActiveIndex((i) => (i - 1 + filtered.length) % filtered.length)
          } else if (e.key === 'Enter' && filtered[activeIndex]) {
            e.preventDefault()
            choose(filtered[activeIndex])
          }
        }}
      >
        <div className="cc-palette-head">
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to a section, tool, queue, or workspace…"
            aria-label="Search Control Centre tools"
            className="cc-palette-input"
          />
          <button
            type="button"
            className="cc-palette-esc"
            onClick={onClose}
          >
            Esc
          </button>
        </div>
        <div className="cc-palette-list">
          {!filtered.length && (
            <p className="cc-palette-empty">
              No Control Centre tool matches “{query}”.
            </p>
          )}
          {filtered.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              onClick={() => choose(item)}
              onMouseEnter={() => setActiveIndex(idx)}
              className={`cc-palette-item${idx === activeIndex ? ' is-active' : ''}`}
            >
              <span className="cc-palette-main">
                <strong>{item.label}</strong>
                <small>{item.detail}</small>
              </span>
              <span className="cc-palette-badge">{item.group}</span>
            </button>
          ))}
        </div>
        <div className="cc-palette-foot">
          <span>↑↓ navigate</span>
          <span>↵ open</span>
          <span>Esc close</span>
        </div>
      </div>
    </div>
  )
}
