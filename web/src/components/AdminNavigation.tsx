import { Link } from 'react-router-dom'
import {
  PINNED_ADMIN_VIEWS,
  adminTabHref,
  canOpenAdminTab,
  sectionForAdminTab,
  visibleControlCentreSections,
  type AdminGrant,
  type ControlCentreSectionId,
} from '../lib/adminNavigation'

export interface AdminNavCounts {
  today?: number
  questions?: number
  community?: number
  conflicts?: number
}

/** 9-section Finna Admin Control Centre sidebar (Claude Design handoff, Phase 0).
 *  Derives visibility strictly from `canOpenAdminTab` so every existing role grant
 *  and legacy `/admin/bank?tab=...` bookmark keeps working. */
export default function AdminNavigation({
  tab,
  grants,
  counts,
  onNavigate,
  onOpenPalette,
  onPrefetch,
}: {
  tab: string
  grants: AdminGrant[]
  counts?: AdminNavCounts
  onNavigate: (tab: string) => void
  onOpenPalette: () => void
  onPrefetch?: (tab: string) => void
}) {
  const sections = visibleControlCentreSections(grants)
  const activeSection = sectionForAdminTab(tab)
  const pinned = PINNED_ADMIN_VIEWS.filter((p) => canOpenAdminTab(p.tab, grants))

  function countFor(id: ControlCentreSectionId): number {
    if (!counts) return 0
    if (id === 'today') return counts.today || 0
    if (id === 'questions') return counts.questions || 0
    if (id === 'community') return counts.community || 0
    return 0
  }

  return (
    <>
      <div className="cc-search-wrap">
        <button
          type="button"
          onClick={onOpenPalette}
          className="cc-search-trigger"
          aria-label="Search or jump to admin tool"
        >
          <span>Search or jump to…</span>
          <kbd>⌘K</kbd>
        </button>
      </div>

      {/* Compact mobile section switcher (< 1024px) */}
      <div className="p-3 lg:hidden">
        <label className="font-mono text-[10.5px] uppercase tracking-[.08em] text-[#A89F8E]" htmlFor="admin-section">
          Control centre section
        </label>
        <select
          id="admin-section"
          value={sections.length ? tab : ''}
          disabled={!sections.length}
          onChange={(e) => onNavigate(e.target.value)}
          className="mt-1.5 min-h-11 w-full rounded-[8px] border border-[#3A3631] bg-[#141210] px-3 text-sm text-[#F5F0E6]"
        >
          {!sections.length && <option value="">Sign in with admin access</option>}
          {sections.map((section) => (
            <optgroup key={section.id} label={section.label}>
              {section.tabs.map((item) => (
                <option key={item.tab} value={item.tab}>
                  {section.label} › {item.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>

      {/* Desktop 9-section Primary Navigation */}
      <nav aria-label="Primary" className="cc-nav hidden lg:flex">
        {sections.map((section) => {
          const isActive = section.id === activeSection.id
          const targetTab = isActive ? tab : section.tabs[0]?.tab || section.defaultTab
          const badgeCount = countFor(section.id)
          return (
            <Link
              key={section.id}
              to={adminTabHref(targetTab)}
              aria-current={isActive ? 'page' : undefined}
              className={`cc-nav-item${isActive ? ' is-active' : ''}`}
              onPointerEnter={() => onPrefetch?.(targetTab)}
              onFocus={() => onPrefetch?.(targetTab)}
            >
              <span className="cc-nav-bar" aria-hidden="true" />
              <span className="cc-nav-label">{section.label}</span>
              {badgeCount > 0 && (
                <span className="cc-nav-pill">
                  {badgeCount > 999 ? '999+' : badgeCount}
                </span>
              )}
            </Link>
          )
        })}
      </nav>

      {/* Pinned Views */}
      {pinned.length > 0 && (
        <div className="hidden lg:block">
          <div className="cc-rail-kicker">Pinned views</div>
          <nav aria-label="Pinned views" className="cc-pins">
            {pinned.map((pin) => {
              const isCurrent = tab === pin.tab
              return (
                <Link
                  key={pin.tab}
                  to={adminTabHref(pin.tab)}
                  aria-current={isCurrent ? 'page' : undefined}
                  className={`cc-pin-item${isCurrent ? ' is-active' : ''}`}
                  onPointerEnter={() => onPrefetch?.(pin.tab)}
                  onFocus={() => onPrefetch?.(pin.tab)}
                >
                  <span>{pin.label}</span>
                  {pin.tab === 'conflicts' && !!counts?.conflicts && (
                    <span className="cc-pin-count">{counts.conflicts}</span>
                  )}
                </Link>
              )
            })}
          </nav>
        </div>
      )}
    </>
  )
}
