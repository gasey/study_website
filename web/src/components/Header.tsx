import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import {
  getAccountSession,
  getProgressSummary,
  listCollections,
  logoutAccount,
  isLaterExamCollection,
  isSubjectModule,
  moduleHref,
  type AccountSession,
  type Collection,
} from '../lib/api'
import { reviewRequest, reviewSession } from '../lib/review'
import { reviewDestinations, type ReviewAccess } from '../lib/reviewNavigation'
import { useExamScope } from '../lib/examScope'
import { focusedSession, mobileTitle } from '../lib/navigation'
import { destinationPath } from '../lib/siteMap'
import { useStudyTheme } from '../lib/theme'
import {
  BOARDS,
  boardById,
  boardOfExam,
  boardsWithExams,
  chooseBoard,
  examCard,
  examHref,
  useBoard,
} from '../lib/examBoard'
import { examCadre, isLdeExam } from '../lib/examCadre'
import { isTechnicalExam } from '../lib/examTracks'
import { FLAGSHIP_EXAM_IDS } from '../lib/examPresentation'
import { SSC_QUICK_EXAMS } from '../lib/examGuideCatalog'
import { HIDDEN_WRAPPER_EXAMS } from '../lib/examModule'
import { Avatar } from './ui'
import QuickFind from './QuickFind'
import NavIcon from './NavIcon'
import BrowseAllowance from './BrowseAllowance'
import PhoneMenu from './PhoneMenu'
import { useTrackedExamIds } from '../lib/trackedExams'

const HOME_PATH = destinationPath('home')
const INBOX_PATH = destinationPath('inbox')
const PROFILE_PATH = destinationPath('profile')
const EXAMS_PATH = destinationPath('exams')
const LIBRARY_PATH = destinationPath('library')
const PANEL_ROWS = 6

const LIBRARY_GROUPS: { label: string; items: { t: string; d: string; to: string }[] }[] = [
  {
    label: 'Practice tools',
    items: [
      { t: 'Question bank', d: 'Every question, filter by exam and topic', to: '/bank' },
      { t: 'Build a test', d: 'Pick subjects and length, start practising', to: '/practice/build' },
      { t: 'Revise', d: 'Saved questions and mistakes due today', to: '/revise' },
      { t: 'Finna Garden', d: 'Grow each exam section with daily practice', to: '/garden' },
      { t: 'Games', d: 'Daily Five, Speed round, Quest and quick drills', to: '/games' },
      { t: 'Study desk', d: 'Focus timer, personal notes and study groups', to: '/desk' },
    ],
  },
  {
    label: 'Guides',
    items: [
      { t: 'Concept guides', d: 'Edited study guides linked to past questions', to: '/guides' },
      { t: 'Vocabulary', d: 'Exam words, idioms and spaced review decks', to: '/vocabulary' },
      { t: 'Exam calendar', d: 'Notifications, dates and deadlines', to: '/calendar' },
      { t: 'Atlas', d: 'Maps for geography questions', to: '/atlas' },
      { t: 'Chronicle', d: 'Timeline of dates and events', to: '/chronicle' },
      { t: 'Stats', d: "India's ranks, key indicators and the Economic Survey", to: '/stats' },
    ],
  },
  {
    label: 'Community',
    items: [
      { t: 'Study materials', d: 'Notes and sets shared by learners', to: '/materials' },
      { t: 'Create & contribute', d: 'Share your notes and questions', to: '/create' },
      { t: 'Feedback & Support', d: 'Report a bug, complaint, or request a paper', to: '/feedback' },
    ],
  },
]

const ACCOUNT_LINKS: { label: string; to: string }[] = [
  { label: 'Profile & progress', to: PROFILE_PATH },
  { label: 'Revise & saved', to: '/revise' },
  { label: 'Finna Garden', to: '/garden' },
  { label: 'Mock history', to: '/tests' },
  { label: 'Leaderboard', to: '/board' },
  { label: 'Study desk', to: '/desk' },
  { label: 'Games', to: '/games' },
  // Kept from the old account menu, which reached these in one click.
  { label: 'Rewards & avatar', to: '/profile/rewards' },
  { label: 'Plan & billing', to: '/billing' },
  { label: 'Settings', to: '/account/security' },
  { label: 'Feedback & Support', to: '/feedback' },
]

const USERS_ICON =
  'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75'

type MenuId = 'exams' | 'library' | 'account'

function Chevron() {
  return (
    <svg className="fh-chevron" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 6l4 4 4-4" />
    </svg>
  )
}

/** One-row desktop header (design_handoff_finna_redesign → Global header)
 *  and the existing compact phone bar. */
export default function Header() {
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  const scope = useExamScope()
  const board = useBoard()
  const [theme, , cycleTheme] = useStudyTheme()
  const [access, setAccess] = useState<ReviewAccess>({ grants: [], assigned: false })
  const [account, setAccount] = useState<AccountSession>({ authenticated: false })
  const [unread, setUnread] = useState<number | null>(null)
  const [streak, setStreak] = useState<number | null>(null)
  const [exams, setExams] = useState<Collection[]>([])
  const [subjectModules, setSubjectModules] = useState<Collection[]>([])
  const [menu, setMenu] = useState<MenuId | null>(null)
  const [signingOut, setSigningOut] = useState(false)
  const [phoneMenu, setPhoneMenu] = useState(false)
  const closePhoneMenu = useCallback(() => setPhoneMenu(false), [])
  const trackedIds = useTrackedExamIds()

  const shell = useRef<HTMLElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const triggers = useRef<Partial<Record<MenuId, HTMLButtonElement | null>>>({})

  useEffect(() => {
    let live = true
    let version = 0
    let lastFocusRefresh = 0
    const load = (reset = false, forceSession = false) => {
      const run = ++version
      if (reset) {
        setUnread(null)
        setStreak(null)
        setAccess({ grants: [], assigned: false })
        setAccount({ authenticated: false })
      }
      getAccountSession(forceSession)
        .then(async (a) => {
          if (!live || run !== version) return
          setAccount(a)
          if (!a.authenticated) {
            setStreak(null)
            setUnread(null)
            setAccess({ grants: [], assigned: false })
            return
          }
          getProgressSummary()
            .then((p) => {
              if (live && run === version) setStreak(p.current_streak)
            })
            .catch(() => {})
          const s = await reviewSession()
          if (!live || run !== version) return
          setAccess({
            grants: s.grants,
            assigned: s.grants.length
              ? false
              : (
                  await reviewRequest<{ items: { state: string }[] }>('/editorial/assignments')
                ).items.some((x) => x.state === 'active' || x.state === 'pending'),
          })
          reviewRequest<{ unread: number }>('/inbox/unread')
            .then((r) => {
              if (live && run === version) setUnread(r.unread)
            })
            .catch(() => {})
        })
        .catch(() => {})
    }
    const onAuthChange = () => load(true, false)
    const onAvatarChange = () => load(false, true)
    const onSoftRefresh = () => load(false, false)
    const onFocus = () => {
      const now = Date.now()
      if (now - lastFocusRefresh < 45_000) return
      lastFocusRefresh = now
      load(false, false)
    }
    load(false, false)
    window.addEventListener('ism-auth-change', onAuthChange)
    window.addEventListener('ism-avatar-change', onAvatarChange)
    window.addEventListener('ism-notifications-change', onSoftRefresh)
    window.addEventListener('focus', onFocus)
    return () => {
      live = false
      window.removeEventListener('ism-auth-change', onAuthChange)
      window.removeEventListener('ism-avatar-change', onAvatarChange)
      window.removeEventListener('ism-notifications-change', onSoftRefresh)
      window.removeEventListener('focus', onFocus)
    }
  }, [])

  useEffect(() => {
    let live = true
    listCollections(scope === 'ssc' ? 'mizoram-recruitment' : undefined)
      .then((rows) => {
        if (!live) return
        setExams(rows.filter((c) => c.kind === 'exam' && !isLaterExamCollection(c)))
        setSubjectModules(rows.filter(isSubjectModule))
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [scope])

  // Any navigation closes every menu.
  useEffect(() => {
    setMenu(null)
    setPhoneMenu(false)
  }, [pathname, search])

  // Escape closes (focus returns to the trigger); a pointerdown outside the header closes.
  useEffect(() => {
    if (!menu) return
    const onPointerDown = (e: PointerEvent) => {
      if (!shell.current?.contains(e.target as Node)) setMenu(null)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      const prev = menu
      setMenu(null)
      triggers.current[prev]?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [menu])

  const toggle = (id: MenuId) => setMenu((cur) => (cur === id ? null : id))
  const openAndFocus = (id: MenuId) => {
    setMenu(id)
    requestAnimationFrame(() => {
      panel.current?.querySelector<HTMLElement>('a,button:not([disabled])')?.focus()
    })
  }
  const triggerKeys = (id: MenuId) => (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      openAndFocus(id)
    }
  }
  const onPanelKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const items = Array.from(panel.current?.querySelectorAll<HTMLElement>('a,button:not([disabled])') || [])
    if (!items.length) return
    e.preventDefault()
    const idx = items.indexOf(document.activeElement as HTMLElement)
    const next = e.key === 'ArrowDown' ? (idx + 1) % items.length : (idx - 1 + items.length) % items.length
    items[next]?.focus()
  }
  const closeMenu = () => setMenu(null)

  async function handleLogout() {
    if (signingOut) return
    setSigningOut(true)
    try {
      await logoutAccount()
      setMenu(null)
      window.dispatchEvent(new Event('ism-auth-change'))
      window.location.assign('/home')
    } catch {
      setSigningOut(false)
    }
  }

  const focused = focusedSession(pathname, search)
  const openFind = () => window.dispatchEvent(new Event('finna-open-find'))
  const staff = reviewDestinations(access)
  const current = boardById(board)
  const liveBoards = useMemo(() => boardsWithExams(exams), [exams])
  const examGroups = useMemo(() => {
    const flagshipOrder = [...FLAGSHIP_EXAM_IDS]
    const rank = (c: Collection) => {
      const idx = flagshipOrder.indexOf(c.id as (typeof FLAGSHIP_EXAM_IDS)[number])
      return idx >= 0 ? idx : 100
    }
    const visible = exams
      .filter((e) => boardOfExam(e) === board && !HIDDEN_WRAPPER_EXAMS.has(e.id))
      .sort((a, b) => rank(a) - rank(b) || b.questions - a.questions || a.title.localeCompare(b.title))
    const direct = visible.filter((e) => !isLdeExam(e.id, e.title))
    const groups = [
      {
        id: 'gazetted',
        label: 'Gazetted · Non-Technical',
        moreTo: '/exams?track=non-technical&exam_filter=gazetted',
        moreLabel: 'All Gazetted',
        cards: direct
          .filter((e) => !isTechnicalExam(e.id, e.title) && examCadre(e.id, e.title) === 'gazetted')
          .map(examCard),
      },
      {
        id: 'non-gazetted',
        label: 'Non-Gazetted · Non-Technical',
        moreTo: '/exams?track=non-technical&exam_filter=non-gazetted',
        moreLabel: 'All Non-Gazetted',
        cards: direct
          .filter((e) => !isTechnicalExam(e.id, e.title) && examCadre(e.id, e.title) === 'non-gazetted')
          .map(examCard),
      },
      {
        id: 'technical',
        label: 'Technical',
        moreTo: '/exams?track=technical',
        moreLabel: 'All Technical',
        cards: direct.filter((e) => isTechnicalExam(e.id, e.title)).map(examCard),
      },
      {
        id: 'lde',
        label: 'Departmental (LDE)',
        moreTo: '/exams?exam_filter=lde',
        moreLabel: 'All Departmental',
        cards: visible.filter((e) => isLdeExam(e.id, e.title)).map(examCard),
      },
    ]
    return groups.filter((g) => g.cards.length > 0)
  }, [exams, board])
  const subjects = board === 'mpsc'
    ? subjectModules
    : subjectModules.filter((s) => s.id !== 'subject-mizo')
  const onCommunity = /^\/community(\/|$)/.test(pathname)
  const wide = !(pathname === '/home' || pathname === '/')
  const themeLabel = theme === 'library' ? 'Library' : theme === 'night' ? 'Dark' : 'Light'

  return (
    <header ref={shell} data-app-header className={'finna-shell' + (focused ? ' finna-focused' : '')}>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-2 focus:z-[80] focus:rounded-lg focus:bg-card focus:p-3 focus:text-ink"
      >
        Skip to content
      </a>

      {/* Mobile-web header (Dec 2026 handoff, Phone navigation W1–W4): logo, search,
          community, inbox, avatar and ☰. There is no bottom bar on mobile web. */}
      {!focused && (
        <div className="finna-phone-header fph">
          {pathname !== HOME_PATH && pathname !== '/' && (
            <button
              type="button"
              onClick={() => {
                const canStepBack =
                  typeof window !== 'undefined' &&
                  window.history.state &&
                  typeof window.history.state.idx === 'number' &&
                  window.history.state.idx > 0
                if (canStepBack) {
                  navigate(-1)
                  return
                }
                navigate(
                  /^\/(bank|exams)\//.test(pathname)
                    ? EXAMS_PATH
                    : pathname.startsWith('/library/') || pathname.startsWith('/subjects/')
                      ? LIBRARY_PATH
                      : pathname.startsWith('/games/')
                        ? '/games'
                        : HOME_PATH,
                )
              }}
              aria-label="Go back"
              className="fph-back"
            >
              ‹
            </button>
          )}
          <Link to={HOME_PATH} className="fph-logo" aria-label="Finna home">
            Finna<i>.</i>
          </Link>
          <span className="sr-only">{mobileTitle(pathname)}</span>
          <nav aria-label="Phone quick actions" className="fph-actions">
            <button type="button" onClick={openFind} aria-label="Search" aria-haspopup="dialog">
              <NavIcon name="search" />
            </button>
            <Link to="/community" aria-label="Community" aria-current={onCommunity ? 'page' : undefined}>
              <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d={USERS_ICON} />
              </svg>
            </Link>
            {account.authenticated && (
              <Link to={INBOX_PATH} aria-label={unread ? 'Inbox, ' + unread + ' unread' : 'Inbox'}>
                <span aria-hidden="true">✉</span>
                {unread !== null && unread > 0 && <span className="finna-phone-unread">{unread > 99 ? '99+' : unread}</span>}
              </Link>
            )}
            {account.authenticated ? (
              <Link to={PROFILE_PATH} aria-label="Profile" className="fph-avatar">
                <Avatar look={account.avatar} initials={account.email?.slice(0, 2).toUpperCase() || 'Me'} />
              </Link>
            ) : (
              <Link to={'/login?next=' + encodeURIComponent(pathname + search)} className="fph-signin">
                Sign in
              </Link>
            )}
            <button type="button" onClick={() => setPhoneMenu(true)} aria-label="Menu" aria-haspopup="dialog" aria-expanded={phoneMenu}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
            </button>
          </nav>
          <PhoneMenu
            open={phoneMenu}
            onClose={closePhoneMenu}
            exams={exams}
            trackedIds={trackedIds}
            themeLabel={themeLabel}
            onCycleTheme={cycleTheme}
            signedIn={account.authenticated}
          />
        </div>
      )}

      <div className="finna-brand-row fh-row">
        <div className={'fh-inner' + (wide ? ' fh-inner--wide' : '')}>
          <Link to={HOME_PATH} className="fh-brand" aria-label="Finna home" onClick={closeMenu}>
            <span className="fh-brand-word">
              Finna<i>.</i>
            </span>
            <small className="fh-brand-tag">{current.tag}</small>
          </Link>

          {!focused && (
            <>
              <div className="fh-menu-pair">
                <button
                  ref={(el) => {
                    triggers.current.exams = el
                  }}
                  type="button"
                  className={'fh-menu-btn' + (menu === 'exams' ? ' is-open' : '')}
                  aria-haspopup="true"
                  aria-expanded={menu === 'exams'}
                  aria-controls={menu === 'exams' ? 'fh-panel' : undefined}
                  onClick={() => toggle('exams')}
                  onKeyDown={triggerKeys('exams')}
                >
                  Exams
                  <Chevron />
                </button>
                <button
                  ref={(el) => {
                    triggers.current.library = el
                  }}
                  type="button"
                  className={'fh-menu-btn' + (menu === 'library' ? ' is-open' : '')}
                  aria-haspopup="true"
                  aria-expanded={menu === 'library'}
                  aria-controls={menu === 'library' ? 'fh-panel' : undefined}
                  onClick={() => toggle('library')}
                  onKeyDown={triggerKeys('library')}
                >
                  Library
                  <Chevron />
                </button>
              </div>

              <button
                type="button"
                className="fh-search"
                onClick={() => {
                  closeMenu()
                  openFind()
                }}
                aria-label="Search"
                aria-haspopup="dialog"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <circle cx="11" cy="11" r="7" />
                  <path d="m20 20-3.5-3.5" />
                </svg>
                <span>Search</span>
                <kbd>Ctrl K</kbd>
              </button>

              {staff.length > 0 && (
                <Link to={staff[0].to} className="fh-staff" onClick={closeMenu}>
                  {staff[0].label}
                </Link>
              )}

              <Link
                to="/community"
                className={'fh-icon-btn' + (onCommunity ? ' is-active' : '')}
                aria-label="Community"
                title="Community"
                aria-current={onCommunity ? 'page' : undefined}
                onClick={closeMenu}
              >
                <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d={USERS_ICON} />
                </svg>
              </Link>

              {account.authenticated && (
                <Link
                  to={INBOX_PATH}
                  className="fh-icon-btn fh-inbox"
                  aria-label={unread ? 'Inbox, ' + unread + ' unread' : 'Inbox'}
                  title="Inbox"
                  onClick={closeMenu}
                >
                  <span aria-hidden="true">✉</span>
                  {unread !== null && unread > 0 && <span className="fh-badge">{unread > 99 ? '99+' : unread}</span>}
                </Link>
              )}
            </>
          )}

          {focused && (
            <Link to={HOME_PATH} className="ml-auto text-sm font-semibold text-link">
              Home →
            </Link>
          )}

          {!focused &&
            (account.authenticated ? (
              <div className="fh-account">
                <button
                  ref={(el) => {
                    triggers.current.account = el
                  }}
                  type="button"
                  className={'fh-avatar-btn' + (menu === 'account' ? ' is-open' : '')}
                  aria-label="Account menu"
                  aria-haspopup="menu"
                  aria-expanded={menu === 'account'}
                  onClick={() => toggle('account')}
                  onKeyDown={triggerKeys('account')}
                >
                  <Avatar look={account.avatar} initials={account.email?.slice(0, 2).toUpperCase() || 'Me'} />
                  <Chevron />
                </button>
                {menu === 'account' && (
                  <div ref={panel} className="fh-account-menu" role="menu" aria-label="Account" onKeyDown={onPanelKeyDown}>
                    {/* Salvaged from the old header: who is signed in, plan and streak. */}
                    <div className="fh-account-head">
                      <span className="fh-account-email">{account.email || 'Signed in'}</span>
                      <span className="fh-account-chips">
                        <span className="fh-account-chip">
                          {account.plan_status === 'active' || account.plan_code === 'pro'
                            ? '★ Pro'
                            : account.plan_status === 'trialing'
                              ? 'Trial'
                              : 'Free'}
                        </span>
                        {streak !== null && streak > 0 && (
                          <span className="fh-account-chip is-streak">{'★ ' + streak + 'd streak'}</span>
                        )}
                      </span>
                    </div>
                    {ACCOUNT_LINKS.map((l) => (
                      <Link key={l.to} to={l.to} role="menuitem" className="fh-account-item" onClick={closeMenu}>
                        {l.label}
                      </Link>
                    ))}
                    <button type="button" role="menuitem" className="fh-account-item" onClick={cycleTheme}>
                      Theme: {themeLabel}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="fh-account-item"
                      onClick={() => {
                        closeMenu()
                        window.dispatchEvent(new CustomEvent('finna-open-help'))
                      }}
                    >
                      Shortcuts &amp; Help
                    </button>
                    {staff.length > 0 && (
                      <Link to={staff[0].to} role="menuitem" className="fh-account-item" onClick={closeMenu}>
                        {staff[0].label}
                      </Link>
                    )}
                    <div className="fh-account-sep" />
                    <button
                      type="button"
                      role="menuitem"
                      disabled={signingOut}
                      className="fh-account-item fh-account-out"
                      onClick={() => void handleLogout()}
                    >
                      {signingOut ? 'Signing out…' : 'Sign out'}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <Link to={'/login?next=' + encodeURIComponent(pathname + search)} className="fh-signin" onClick={closeMenu}>
                Sign in
              </Link>
            ))}

          {menu === 'exams' && (
            <div id="fh-panel" ref={panel} className="fh-panel fh-panel--exams" role="region" aria-label="Exams" onKeyDown={onPanelKeyDown}>
              <div className="fh-panel-boards">
                {BOARDS.map((b) => {
                  const disabled = !liveBoards.has(b.id)
                  return (
                    <button
                      key={b.id}
                      type="button"
                      disabled={disabled}
                      aria-pressed={b.id === board}
                      className={'fh-board-pill' + (b.id === board ? ' is-active' : '')}
                      onClick={() => {
                        chooseBoard(b.id)
                      }}
                    >
                      {b.label}
                      {disabled && <span className="fh-soon">soon</span>}
                    </button>
                  )
                })}
                <Link
                  to={board === 'ssc' ? '/exams/ssc' : EXAMS_PATH}
                  className="fh-panel-more"
                  style={{ marginLeft: 'auto', marginTop: 0 }}
                  onClick={closeMenu}
                >
                  {board === 'ssc' ? 'Open full SSC Guide →' : 'Browse all MPSC exams →'}
                </Link>
              </div>
              {board === 'ssc' ? (
                <>
                  <div className="fh-panel-col">
                    <span className="fh-eyebrow">SSC Graduate &amp; 10+2</span>
                    {SSC_QUICK_EXAMS.filter((x) => x.id === 'cgl' || x.id === 'chsl' || x.id === 'cpo').map((item) => (
                      <Link key={item.id} to={item.to} className="fh-exam-row" onClick={closeMenu}>
                        <span className={'fh-stamp fh-slot-' + item.slot}>{item.short}</span>
                        <span className="fh-exam-title">{item.title}</span>
                      </Link>
                    ))}
                    <Link to="/exams/ssc?branch=cgl-jso" className="fh-exam-row" onClick={closeMenu}>
                      <span className="fh-stamp fh-slot-1">JSO</span>
                      <span className="fh-exam-title">SSC CGL — Junior Statistical Officer</span>
                    </Link>
                  </div>
                  <div className="fh-panel-col">
                    <span className="fh-eyebrow">SSC 10th, Technical &amp; Skill</span>
                    {SSC_QUICK_EXAMS.filter((x) => x.id === 'mts' || x.id === 'gd' || x.id === 'je-civil' || x.id === 'steno').map((item) => (
                      <Link key={item.id} to={item.to} className="fh-exam-row" onClick={closeMenu}>
                        <span className={'fh-stamp fh-slot-' + item.slot}>{item.short}</span>
                        <span className="fh-exam-title">{item.title}</span>
                      </Link>
                    ))}
                  </div>
                  <div className="fh-panel-col">
                    <span className="fh-eyebrow">SSC Resources</span>
                    <Link to="/exams/ssc-general-awareness?exam_scope=ssc" className="fh-exam-row" onClick={closeMenu}>
                      <span className="fh-stamp fh-slot-0">GA</span>
                      <span className="fh-exam-title">SSC General Awareness PYQ Bank</span>
                    </Link>
                    <Link to="/exams/ssc" className="fh-exam-row" onClick={closeMenu}>
                      <span className="fh-stamp fh-slot-1">SSC</span>
                      <span className="fh-exam-title">Official Schemes &amp; Syllabus (10 tracks)</span>
                    </Link>
                    <Link to="/exams/ssc?view=topics" className="fh-exam-row" onClick={closeMenu}>
                      <span className="fh-stamp fh-slot-0">CHK</span>
                      <span className="fh-exam-title">Syllabus Revision Checklists</span>
                    </Link>
                    <Link to="/exams/ssc?view=practice&practice_mode=recall" className="fh-exam-row" onClick={closeMenu}>
                      <span className="fh-stamp fh-slot-5">RCL</span>
                      <span className="fh-exam-title">Syllabus Recall Prompts</span>
                    </Link>
                    <Link to="/materials" className="fh-exam-row" onClick={closeMenu}>
                      <span className="fh-stamp fh-slot-3">PYQ</span>
                      <span className="fh-exam-title">SSC PYQ Revision Sheets</span>
                    </Link>
                  </div>
                </>
              ) : (
                <>
                  {examGroups.map((g) => (
                    <div key={g.id} className="fh-panel-col">
                      <span className="fh-eyebrow">{g.label}</span>
                      {g.cards.slice(0, PANEL_ROWS).map((c) => (
                        <Link key={c.exam.id} to={examHref(c.exam)} className="fh-exam-row" onClick={closeMenu}>
                          <span className={'fh-stamp fh-slot-' + c.slot}>{c.short}</span>
                          <span className="fh-exam-title">{c.exam.title}</span>
                        </Link>
                      ))}
                      <Link to={g.moreTo} className="fh-panel-more" onClick={closeMenu}>
                        {`${g.moreLabel} (${g.cards.length}) →`}
                      </Link>
                    </div>
                  ))}
                  {examGroups.length === 0 && <p className="fh-panel-empty">Loading exams…</p>}
                </>
              )}
            </div>
          )}

          {menu === 'library' && (
            <div id="fh-panel" ref={panel} className="fh-panel fh-panel--library" role="region" aria-label="Library" onKeyDown={onPanelKeyDown}>
              <div className="fh-panel-col">
                <span className="fh-eyebrow">{'Subjects · ' + current.label}</span>
                {subjects.map((s) => (
                  <Link key={s.id} to={moduleHref(s)} className="fh-lib-subject" onClick={closeMenu}>
                    {s.title}
                  </Link>
                ))}
                <Link to={LIBRARY_PATH} className="fh-panel-more" onClick={closeMenu}>
                  All subjects &amp; shelves →
                </Link>
              </div>
              {LIBRARY_GROUPS.map((g) => (
                <div key={g.label} className="fh-panel-col">
                  <span className="fh-eyebrow">{g.label}</span>
                  {g.items.map((i) => (
                    <Link key={i.to} to={i.to} className="fh-lib-item" onClick={closeMenu}>
                      <span className="fh-lib-title">{i.t}</span>
                      <span className="fh-lib-desc">{i.d}</span>
                    </Link>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {!focused && <QuickFind access={access} trigger={false} />}
      {!focused &&
        (/^\/(?:bank|exams|library|subjects|practice|english|arithmetic|group-b|past-papers)(?:\/|$)/.test(pathname) ||
          (scope === 'all' && /^\/desk(?:\/|$)/.test(pathname))) && <BrowseAllowance />}
    </header>
  )
}
