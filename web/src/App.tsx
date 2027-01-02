import { mobileScreen } from './lib/navigation'
import { lazy, Suspense, useEffect, useState } from 'react'
import { Link, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom'
import SessionNotice from './components/SessionNotice'
import SiteNotice from './components/SiteNotice'
import { AudienceNotice } from './components/AgeCategoryCheck'
import MaterialReadingPanel from './components/MaterialReadingPanel'
import SelectionTray from './components/SelectionTray'
import { routeModules, warmRoute } from './lib/routeModules'
import { RouteNavigation, RouteErrorBoundary, WorkspaceLoading } from './components/RouteWorkspace'
import { useExamScope, syncExamScope } from './lib/examScope'
import { hydrateDesk } from './lib/desk'
import { flushWebAnalyticsEngagement, trackWebPageview } from './lib/webAnalytics'
import Footer from './components/Footer'
import Header from './components/Header'
import RouteBackBar from './components/RouteBackBar'
import PendingMockBar from './components/PendingMockBar'
import OfflineBanner from './components/OfflineBanner'
import HelpDrawer from './components/HelpDrawer'
import { Card } from './components/ui'

const ResumedPractice = lazy(() => import('./components/ResumedPractice'))
const SiteIndex = lazy(() => import('./screens/SiteIndex'))
const Guides = lazy(() => import('./screens/Guides'))
const PersonalVault = lazy(() => import('./screens/PersonalVault'))
const Practice = lazy(() => import('./screens/Practice'))
const SharedTests = lazy(() => import('./screens/SharedTests'))
const TestMaker = lazy(() => import('./screens/TestMaker'))
const GoogleFinish = lazy(() => import('./screens/GoogleFinish'))
const AccountHub = lazy(() => import('./screens/AccountHub'))
const PolicyPages = lazy(() => import('./screens/PolicyPages'))
const Bank = lazy(routeModules.Bank)
const ExamModule = lazy(routeModules.ExamModule)
const SscGuide = lazy(() => import('./screens/SscGuide'))
const SubjectModule = lazy(routeModules.SubjectModule)
const Exams = lazy(routeModules.Exams)
const Papers = lazy(() => import('./screens/Papers'))
const Chronicle = lazy(() => import('./screens/Chronicle'))
const Onboarding = lazy(() => import('./screens/Onboarding'))
const Revise = lazy(() => import('./screens/Revise'))
const MockRunner = lazy(routeModules.MockRunner)
const Results = lazy(routeModules.Results)
const QuestionDetail = lazy(routeModules.QuestionDetail)
const StudyDesk = lazy(() => import('./screens/StudyDesk'))
const Feed = lazy(routeModules.Feed)
const Community = lazy(routeModules.Community)
const StudyHome = lazy(routeModules.StudyHome)
const CreateHub = lazy(routeModules.CreateHub)
const Library = lazy(routeModules.Library)
const LibrarySubject = lazy(routeModules.LibrarySubject)
const LibraryShelf = lazy(() => import('./screens/LibraryShelf'))
const Atlas = lazy(() => import('./screens/Atlas'))
const BankAdmin = lazy(() => import('./screens/BankAdmin'))
const ContributionEditor = lazy(() => import('./screens/ContributionEditor'))
const ContributionDetail = lazy(() => import('./screens/ContributionDetail'))
const Contribute = lazy(() => import('./screens/Contribute'))
const Inbox = lazy(() => import('./screens/Inbox'))
const CommunityQuestions = lazy(() => import('./screens/CommunityQuestions'))
const Profile = lazy(routeModules.Profile)
const LearnerProfile = lazy(() => import('./screens/LearnerProfile'))
const Games = lazy(() => import('./screens/Games'))
const GamePlayer = lazy(() => import('./screens/Games').then((m) => ({ default: m.GamePlayer })))
const QuestGame = lazy(() => import('./screens/QuestGame'))
const BlockBlastGame = lazy(() => import('./screens/BlockBlastGame'))
const TopicTrail = lazy(() => import('./screens/TopicTrail'))
const Stats = lazy(() => import('./screens/Stats'))
const Garden = lazy(routeModules.Garden)
const DailyBrief = lazy(() => import('./screens/DailyBrief'))
const GlobalSearch = lazy(() => import('./screens/GlobalSearch'))
const ExamCalendar = lazy(() => import('./screens/ExamCalendar'))
const AvatarEditor = lazy(() => import('./screens/AvatarEditor'))
const PaperViewer = lazy(routeModules.PaperViewer)
const AccountForm = lazy(routeModules.AccountForm)
const Billing = lazy(routeModules.Billing)
const Plans = lazy(routeModules.Plans)
const Rewards = lazy(() => import('./screens/Rewards'))
const Leaderboard = lazy(() => import('./screens/Leaderboard'))
const CreatorProfile = lazy(() => import('./screens/Creators'))
const CreatorDirectory = lazy(() => import('./screens/Creators').then((m) => ({ default: m.CreatorDirectory })))
const CreatorSettings = lazy(() => import('./screens/Creators').then((m) => ({ default: m.CreatorSettings })))
const Materials = lazy(() => import('./screens/Materials'))
const MaterialReader = lazy(() => import('./screens/Materials').then((m) => ({ default: m.MaterialReader })))
const ContentEditor = lazy(() => import('./screens/ContentStudio'))
const CreatorHome = lazy(() => import('./screens/ContentStudio').then((m) => ({ default: m.CreatorHome })))
const Vocabulary = lazy(() => import('./screens/Vocabulary'))
const Essay = lazy(() => import('./screens/Essay'))
const ContributorBoard = lazy(() => import('./screens/ContributorBoard'))
const Arithmetic = lazy(() => import('./screens/Arithmetic'))
const English = lazy(() => import('./screens/English'))
const Mizo = lazy(() => import('./screens/Mizo'))
const Feedback = lazy(() => import('./screens/Feedback'))

function NotFound() {
  return (
    <div className="mx-auto max-w-[850px] px-6 py-16">
      <Card className="max-w-xl p-8">
        <div className="font-mono text-xs uppercase tracking-[0.1em] text-muted">404 · Not found</div>
        <h1 className="mt-2 text-xl font-bold text-ink">Page not found</h1>
        <p className="mt-2 text-base leading-relaxed text-secondary">
          That route does not exist or may have moved. Jump back to your study home or browse every active page.
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Link to="/home" className="finna-btn">
            Go to Study Home →
          </Link>
          <Link to="/index" className="finna-btn finna-btn-quiet">
            Browse all pages
          </Link>
        </div>
      </Card>
    </div>
  )
}

function PracticeRoute() {
  const { mode } = useParams()
  if (mode === 'build') return <TestMaker />
  if (!mode) return <Practice />
  return <NotFound />
}

function BankRoute() {
  const { id } = useParams()
  return id ? <QuestionDetail /> : <Bank />
}

function MaterialsRoute() {
  const { id } = useParams()
  return id ? <MaterialReader /> : <Materials />
}

/** `/news` was the notices view of the calendar. V.14 deleted that route, and
 *  `notices` is a prop nothing passed — so the notices view became unreachable
 *  rather than consolidated. It is now a query mode on `/calendar`. */
function CalendarRoute() {
  const { search } = useLocation()
  return <ExamCalendar notices={new URLSearchParams(search).get('view') === 'notices'} />
}

/** Topic Trail folded into the one Play hub (§0.12). Both `/games?mode=trail`
 *  (pack chooser) and `/games/:id?mode=trail` (active run) render TopicTrail. */
function GamesRoute() {
  const { id } = useParams()
  const { search } = useLocation()
  if (new URLSearchParams(search).get('mode') === 'trail') return <TopicTrail />
  if (!id) return <Games />
  return <GamePlayer />
}

function CreatorsRoute() {
  const { id } = useParams()
  if (!id) return <CreatorDirectory />
  if (id === 'settings') return <CreatorSettings />
  return <CreatorProfile />
}

function StudioRoute() {
  const { id } = useParams()
  return id ? <ContentEditor /> : <CreatorHome />
}

function CommunityRoute() {
  const { sub } = useParams()
  if (!sub) return <Community />
  if (sub === 'feed') return <Feed />
  if (sub === 'questions') return <CommunityQuestions />
  if (sub === 'contributors') return <ContributorBoard />
  return <NotFound />
}

function ProfileRoute() {
  const { section } = useParams()
  if (!section) return <Profile />
  if (section === 'avatar') return <AvatarEditor />
  if (section === 'rewards') return <Rewards />
  // Any other segment is a learner id: someone else's profile.
  return <LearnerProfile />
}

function CreateRoute() {
  const { section } = useParams()
  if (!section) return <CreateHub />
  if (section === 'new') return <ContributionEditor />
  if (section === 'submissions') return <Contribute />
  return <NotFound />
}

function AuthRoute() {
  const { pathname } = useLocation()
  if (pathname === '/join') return <AccountForm mode="join" />
  if (pathname === '/google/finish') return <GoogleFinish />
  return <AccountForm mode="login" />
}

function BillingRoute() {
  const { pathname } = useLocation()
  return pathname === '/billing' ? <Billing /> : <Plans />
}

const CONTROL_CENTRE_ALIAS: Record<string, string> = {
  today: 'overview',
  questions: 'questions',
  modules: 'organization',
  content: 'guides-studio',
  community: 'moderation',
  events: 'leaderboard-picker',
  people: 'users',
  insights: 'analytics',
  analytics: 'analytics',
  system: 'database',
  ops: 'ops',
  users: 'users',
}

function AdminRoute() {
  const { section } = useParams()
  const { search } = useLocation()
  if (!section) return <Navigate to="/admin/bank?tab=overview" replace />
  if (section === 'bank') return <BankAdmin />
  const mapped = CONTROL_CENTRE_ALIAS[section]
  if (mapped) {
    const incoming = new URLSearchParams(search)
    incoming.set('tab', mapped)
    return <Navigate to={'/admin/bank?' + incoming.toString()} replace />
  }
  return <NotFound />
}

function ContributionRoute() {
  const { id, action } = useParams()
  if (action === 'edit') return <ContributionEditor />
  if (!action && id) return <ContributionDetail />
  return <NotFound />
}

function LibraryScopeRoute() {
  const { kind } = useParams()
  if (kind === 'topics') return <LibraryShelf />
  if (kind === 'subjects') return <LibrarySubject />
  return <NotFound />
}

const SUBJECT_MODULE_SLUGS = new Set(['english', 'mathematics', 'reasoning', 'gk-gs', 'mizo', 'current-affairs'])

function ExamSubRoute({ subject = false }: { subject?: boolean }) {
  const { id = '', sub } = useParams()
  const { search } = useLocation()
  const cleanSubjectId = id.replace(/^subject-/, '')
  if (subject && !sub && !SUBJECT_MODULE_SLUGS.has(cleanSubjectId)) {
    const targetSubjectId = cleanSubjectId === 'computer' ? 'computer-science' : id
    return <Navigate to={{ pathname: `/library/subjects/${encodeURIComponent(targetSubjectId)}`, search }} replace />
  }
  if (sub === 'paper') return <PaperViewer />
  if (sub === 'mock') return <MockRunner />
  if (!subject && !sub && id === 'ssc') return <SscGuide />
  // Both exams and cross-exam subject books use the unified Finna practice workspace.
  if (!sub) return subject ? <SubjectModule /> : <ExamModule />
  return <NotFound />
}

function TestsRoute() {
  const { testId, action } = useParams()
  const { search } = useLocation()
  if (testId === 'make') return <Navigate to={{ pathname: '/practice/build', search }} replace />
  if (action === 'take') return <MockRunner />
  if (!action) return <SharedTests />
  return <NotFound />
}

function GroupBRedirect() {
  const { search, hash } = useLocation()
  const params = new URLSearchParams(search)
  const collection = params.get('collection')
  const target =
    collection === 'group-b-gazetted'
      ? '/exams/group-b-gazetted'
      : '/exams/group-b-non-gazetted'
  params.delete('collection')

  const area = params.get('study_area')
  if (area === 'technical') params.set('content_scope', 'specialist')
  else if (area === 'common') params.set('content_scope', 'common')
  else if ((area === 'english' || area === 'gk-gs') && !params.has('subject_id')) {
    params.set('content_scope', 'common')
    params.set('subject_id', area)
  }
  params.delete('study_area')

  if (params.get('view') === 'home') params.set('view', 'overview')
  const qs = params.toString()
  return <Navigate to={{ pathname: target, search: qs ? '?' + qs : '', hash }} replace />
}

function TrailLegacyRedirect() {
  const { id } = useParams()
  return <Navigate to={id ? `/games/${encodeURIComponent(id)}?mode=trail` : '/games?mode=trail'} replace />
}

function ConsolidatedRedirect({ target }: { target: string }) {
  const { search, hash } = useLocation()
  const params = new URLSearchParams(search)
  if (target === '/revise?tab=queue') {
    params.set('tab', 'queue')
    return <Navigate to={{ pathname: '/revise', search: '?' + params.toString(), hash }} replace />
  }
  if (target === '/revise') {
    if (params.get('session')?.startsWith('rev_')) params.set('tab', 'legacy')
    else {
      params.delete('session')
      params.delete('tab')
    }
    return <Navigate to={{ pathname: '/revise', search: params.size ? '?' + params.toString() : '', hash }} replace />
  }
  if (target === '/chronicle?view=list') {
    if (!params.has('view')) params.set('view', 'list')
    return <Navigate to={{ pathname: '/chronicle', search: '?' + params.toString(), hash }} replace />
  }
  if (target === '/games?mode=duel') {
    params.set('mode', 'duel')
    return <Navigate to={{ pathname: '/games', search: '?' + params.toString(), hash }} replace />
  }
  return <Navigate to={{ pathname: target, search, hash }} replace />
}

function routeDocumentTitle(pathname: string): string {
  const clean = pathname.replace(/\/+$/, '') || '/home'
  const exact: Record<string, string> = {
    '/home': 'Finna — MPSC & Competitive Exam Prep',
    '/exams': 'Exams · Finna',
    '/exams/ssc': 'SSC Exam Schemes & Syllabus · Finna',
    '/bank': 'Question Bank · Finna',
    '/past-papers': 'Past Papers · Finna',
    '/library': 'Study Library · Finna',
    '/revise': 'Revise · Finna',
    '/practice': 'Practice · Finna',
    '/practice/build': 'Build a Test · Finna',
    '/tests': 'Mock & Shared Tests · Finna',
    '/guides': 'Concept Guides · Finna',
    '/vocabulary': 'Vocabulary · Finna',
    '/daily-brief': 'Daily Current Affairs Brief · Finna',
    '/atlas': 'Study Atlas · Finna',
    '/chronicle': 'Chronicle Timeline · Finna',
    '/stats': 'India & Mizoram Stats · Finna',
    '/garden': 'Finna Garden · Finna',
    '/games': 'Study Games · Finna',
    '/desk': 'Study Desk · Finna',
    '/vault': 'Personal Question Vault · Finna',
    '/calendar': 'Exam Calendar · Finna',
    '/community': 'Community · Finna',
    '/materials': 'Study Materials · Finna',
    '/board': 'Leaderboard · Finna',
    '/profile': 'Profile & Progress · Finna',
    '/search': 'Search · Finna',
    '/login': 'Sign In · Finna',
    '/join': 'Create Account · Finna',
    '/plans': 'Plans · Finna',
    '/billing': 'Billing · Finna',
    '/inbox': 'Inbox · Finna',
    '/essay': 'Essay & Precis · Finna',
    '/english': 'English Practice · Finna',
    '/arithmetic': 'Arithmetic Practice · Finna',
    '/mizo': 'Mizo Practice · Finna',
    '/feedback': 'Feedback & Support · Finna',
  }
  if (exact[clean]) return exact[clean]
  if (clean.startsWith('/exams/')) return 'Exam Workspace · Finna'
  if (clean.startsWith('/subjects/')) return 'Subject Workspace · Finna'
  if (clean.startsWith('/results/')) return 'Test Results · Finna'
  if (clean.startsWith('/guides/')) return 'Concept Guide · Finna'
  if (clean.startsWith('/atlas/')) return 'Study Atlas · Finna'
  if (clean.startsWith('/stats/')) return 'Stats · Finna'
  if (clean.startsWith('/games/')) return 'Study Game · Finna'
  if (clean.startsWith('/tests/')) return 'Timed Test · Finna'
  if (clean.startsWith('/admin')) return 'Admin · Finna'
  return 'Finna — MPSC & Competitive Exam Prep'
}

export default function App() {
  const [accountEpoch, setAccountEpoch] = useState(0)
  useEffect(() => {
    const refresh = () => setAccountEpoch((n) => n + 1)
    window.addEventListener('ism-auth-change', refresh)
    return () => window.removeEventListener('ism-auth-change', refresh)
  }, [])
  const { pathname, search, hash } = useLocation()
  const examScope = useExamScope()
  useEffect(() => syncExamScope(search, pathname), [search, pathname])
  useEffect(() => {
    trackWebPageview(pathname, search)
    document.title = routeDocumentTitle(pathname)
  }, [pathname, search])
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushWebAnalyticsEngagement()
    }
    const onPageHide = () => flushWebAnalyticsEngagement()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onPageHide)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', onPageHide)
    }
  }, [])
  const scopedWorkspace =
    (pathname === '/' || /^\/(home|bank|past-papers|library|exams|practice|guides|search|vocabulary)(\/|$)/.test(pathname)) &&
    !pathname.includes('/mock')
  const adminWorkspace = pathname === '/admin' || pathname.startsWith('/admin/')
  const authWorkspace = pathname === '/login' || pathname === '/join'
  const mockWorkspace = /^\/exams\/[^/]+\/mock$/.test(pathname) || /^\/tests\/[^/]+\/take$/.test(pathname)
  const hideChrome = adminWorkspace || authWorkspace || mockWorkspace
  useEffect(() => {
    if (adminWorkspace) return
    void hydrateDesk()
    const changed = () => void hydrateDesk(true)
    window.addEventListener('ism-avatar-change', changed)
    return () => window.removeEventListener('ism-avatar-change', changed)
  }, [adminWorkspace])

  return (
    <div
      className="finna-app flex min-h-screen flex-col"
      data-mobile-screen={mobileScreen(pathname)}
      onPointerOver={(event) => {
        if (event.pointerType === 'mouse') {
          const link = (event.target as Element).closest('a[href]')
          if (link) warmRoute((link as HTMLAnchorElement).href)
        }
      }}
      onFocus={(event) => {
        const link = (event.target as Element).closest('a[href]')
        if (link) warmRoute((link as HTMLAnchorElement).href)
      }}
    >
      <SiteNotice />
      <OfflineBanner />
      {!hideChrome && <Header />}
      {!hideChrome && <RouteBackBar />}
      {!hideChrome && <PendingMockBar />}
      <SessionNotice />
      {!authWorkspace && <AudienceNotice />}
      <main id="main-content" tabIndex={-1} className="flex-1 scroll-mt-32">
        <RouteErrorBoundary key={pathname + examScope}>
          <Suspense fallback={<WorkspaceLoading />}>
            <RouteNavigation />
            {new URLSearchParams(search).has('resume_question') && !adminWorkspace && <ResumedPractice />}
            <div
              key={`${accountEpoch}:${scopedWorkspace ? examScope : 'stable'}`}
              className={'finna-screen' + (scopedWorkspace ? ' scope-workspace' : '')}
            >
              {/* Consolidated route table (37 routes, <= 40 target, §VII.14 / Phase V.14). */}
              <Routes>
                <Route path="/" element={<Navigate to={{ pathname: '/home', search, hash }} replace />} />
                <Route path="/home" element={<StudyHome />} />
                <Route path="/index" element={<SiteIndex />} />
                <Route path="/guides/:slug?" element={<Guides />} />
                <Route path="/practice/:mode?" element={<PracticeRoute />} />
                <Route path="/bank/:id?" element={<BankRoute />} />
                <Route path="/past-papers" element={<Papers />} />
                <Route path="/exams" element={<Exams />} />
                <Route path="/exams/:id/:sub?" element={<ExamSubRoute />} />
                <Route path="/subjects/:id/:sub?" element={<ExamSubRoute subject />} />
                <Route path="/tests/:testId?/:action?" element={<TestsRoute />} />
                <Route path="/results/:mockId" element={<Results />} />
                <Route path="/library" element={<Library />} />
                <Route path="/library/:kind/:shelfId" element={<LibraryScopeRoute />} />
                <Route path="/vocabulary" element={<Vocabulary />} />
                <Route path="/essay" element={<Essay />} />
                <Route path="/english" element={<English />} />
                <Route path="/arithmetic" element={<Arithmetic />} />
                <Route path="/mizo" element={<Mizo />} />
                <Route path="/group-b" element={<GroupBRedirect />} />
                <Route path="/revise" element={<Revise />} />
                <Route path="/atlas/:chapter?" element={<Atlas />} />
                <Route path="/chronicle" element={<Chronicle />} />
                {/* Stats routes its own sub-pages. §VII.14 proposed demoting it
                    to a Home view; V.14 removed the route without doing that,
                    leaving a live API and a shipping mobile section unreachable
                    from the web. Restored until the demotion is actually built. */}
                <Route path="/stats/*" element={<Stats />} />
                <Route path="/garden" element={<Garden />} />
                <Route path="/daily-brief" element={<DailyBrief />} />
                <Route path="/calendar" element={<CalendarRoute />} />
                <Route path="/desk/:deskId?" element={<StudyDesk />} />
                <Route path="/vault" element={<PersonalVault />} />
                <Route path="/vault/share/:token" element={<PersonalVault />} />
                <Route path="/games/quest" element={<QuestGame />} />
                <Route path="/games/blocks" element={<BlockBlastGame />} />
                <Route path="/games/:id?" element={<GamesRoute />} />
                <Route path="/search" element={<GlobalSearch />} />
                <Route path="/community/:sub?" element={<CommunityRoute />} />
                <Route path="/materials/:id?" element={<MaterialsRoute />} />
                <Route path="/studio/:id?" element={<StudioRoute />} />
                <Route path="/create/:section?" element={<CreateRoute />} />
                <Route path="/contributions/:id/:action?" element={<ContributionRoute />} />
                <Route path="/creators/:id?" element={<CreatorsRoute />} />
                <Route path="/inbox" element={<Inbox />} />
                <Route path="/profile/:section?" element={<ProfileRoute />} />
                <Route path="/account/:section?" element={<AccountHub />} />
                <Route path="/onboarding" element={<Onboarding />} />
                <Route path="/login" element={<AuthRoute />} />
                <Route path="/join" element={<AuthRoute />} />
                <Route path="/google/finish" element={<AuthRoute />} />
                <Route path="/plans" element={<BillingRoute />} />
                <Route path="/billing" element={<BillingRoute />} />
                <Route path="/policies/:page" element={<PolicyPages />} />
                <Route path="/privacy" element={<ConsolidatedRedirect target="/policies/privacy" />} />
                <Route path="/terms" element={<ConsolidatedRedirect target="/policies/terms" />} />
                <Route path="/feedback" element={<Feedback />} />
                <Route path="/support" element={<ConsolidatedRedirect target="/feedback" />} />
                <Route path="/admin" element={<AdminRoute />} />
                <Route path="/admin/:section" element={<AdminRoute />} />
                {/* Consolidated legacy bookmarks — preserve parameters instead of 404ing */}
                <Route path="/mistakes" element={<ConsolidatedRedirect target="/revise?tab=queue" />} />
                <Route path="/revision" element={<ConsolidatedRedirect target="/revise" />} />
                <Route path="/important-days" element={<ConsolidatedRedirect target="/chronicle?view=list" />} />
                <Route path="/duel" element={<ConsolidatedRedirect target="/games?mode=duel" />} />
                <Route path="/trail/:id?" element={<TrailLegacyRedirect />} />
                <Route path="/rewards" element={<ConsolidatedRedirect target="/profile/rewards" />} />
                <Route path="/board" element={<Leaderboard />} />
                <Route path="/notifications" element={<ConsolidatedRedirect target="/inbox" />} />
                <Route path="/contribute" element={<ConsolidatedRedirect target="/create/submissions" />} />
                <Route path="/contribute/new" element={<ConsolidatedRedirect target="/create/new" />} />
                <Route path="/website-bank" element={<ConsolidatedRedirect target="/community/questions" />} />
                <Route path="*" element={<NotFound />} />
              </Routes>
            </div>
          </Suspense>
        </RouteErrorBoundary>
      </main>
      {!hideChrome && <SelectionTray />}
      {!hideChrome && <MaterialReadingPanel />}
      {!hideChrome && <HelpDrawer />}
      {!hideChrome && <Footer />}
      {/* Mobile web has no bottom bar (Dec 2026 handoff); the header ☰ sheet carries its links. */}
    </div>
  )
}
