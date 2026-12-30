/** The admin console's single navigation manifest.
 *
 *  Stable tab IDs preserve bookmarks while task labels and grouping can evolve.
 *
 *  Phase V.22 (§VIII.6) organises these by the **operator's job, not by database table**
 *  (§VII.19.6), and makes this file the only place that decides what the console contains.
 *  Before V.22 `AdminNavigation.tsx` carried its own hardcoded 26-key group list against
 *  these 37 sections, so eleven were unreachable from the sidebar — including `edit`, the
 *  keyboard authoring console, which is the most valuable screen here for bulk correction.
 *
 *  Tuple shape: [id, label, group, minRole, description].
 */
export type AdminGrant={role:string;subject_id:string|null}

/** Job groups, in sidebar order. `start` is rendered above them as a single link. */
export const ADMIN_GROUPS=[
 ['inbox','Inbox & conflicts'],
 ['bank','Bank & workbench'],
 ['authored','Guides, content & calendar'],
 ['system','History & system'],
] as const

export const ADMIN_SECTIONS=[
 ['overview','Overview','start','staff','See coverage, recorded work and what to fill or correct next.'],

 // 1. Waiting for a decision. Exposure ranking orders these queues (§VII.18.9).
 ['workflow','Review queue','inbox','owner','Review submitted corrections, materials and reports in one queue.'],
 ['conflicts','Answer conflicts','inbox','staff','Triage key-versus-solution disagreements ranked by paper clusters and learner exposure.'],
 ['reports','Question reports','inbox','staff','Inspect reported questions and record the resolution.'],
 ['review','Community corrections','inbox','staff','Review proposed bank changes in your permitted subjects.'],
 ['editorial','Editorial review','inbox','staff','Work through assigned editorial review queues and tag cleanup.'],
 ['mcq-solver','MCQ solver drafts','inbox','owner','Inspect staged AI solver drafts before human review.'],
 ['discussions','Discussion moderation','inbox','owner','Review reported discussions and moderation decisions.'],
 ['moderation','Community moderation','inbox','owner','Inspect reported posts, profiles and community flags.'],
 ['desks','Study desk reports','inbox','owner','Investigate reports from private study desks.'],
 ['desk-channel','Desk channel','inbox','staff','Publish, schedule, pin, edit and manage Finna Desk study channel posts, quiz polls and notices.'],
 ['feedback','Feedback & complaints','inbox','staff','Review learner bug reports, complaints, feature ideas and question feedback, and send replies.'],
 ['privacy','Privacy requests','inbox','owner','Review and resolve owned account privacy and correction requests.'],

 // 2. Making and correcting bank content.
 ['triage','Quick Review','bank','staff','Touch-friendly endless bank & exam browser for iPad and phone to quickly mark wrong answers, tags or instructions.'],
 ['questions','All questions','bank','staff','Find a question, inspect its source, edit wording/tags, and record a reviewed decision.'],
 ['banks','Banks','bank','staff','Inspect public, first-party, community and scoped question banks.'],
 ['edit','Authoring console','bank','staff','Keyboard-first queue for fast text, tag, context and explanation edits.'],
 ['retag','Learning tags','bank','inventory','Find reported or missing tags and apply authorised admin corrections.'],
 ['quality','Bank quality','bank','staff','Find coverage gaps and questions that need source or answer review.'],
 ['organization','Modules & schemes','bank','inventory','Reuse sources, manage current and legacy schemes, and check original-paper readiness.'],
 ['exams','Papers & exams','bank','inventory','Manage exam coverage, source papers and printed paper identities.'],
 ['pdf-library','PDF Library','bank','inventory','Find source PDFs, continue imports and check what still needs attention.'],
 ['intake','Paper pipeline','bank','inventory','Track a source paper from discovery through review and publication.'],
 ['workbench','Paper workbench','bank','owner','Inspect parsed papers and publish guarded paper packages.'],
 ['taxonomy','Taxonomy reference','bank','staff','Browse the registered subject, topic and subtopic hierarchy.'],
 ['modules','Module comparisons','bank','owner','Use module comparisons as evidence for bank corrections.'],

 // 3. Learner-facing content that is authored rather than corrected.
 ['guides-studio','Concept guides studio','authored','owner','Create, edit, preview and publish first-party concept guides linked to subjects and topics.'],
 ['content','Notes & lessons','authored','owner','Review learner materials and manage their published revisions.'],
 ['current-affairs','Current affairs connections','authored','staff','Link historical questions to independently reviewed dated facts and later papers.'],
 ['ca-automation','Current affairs automation','authored','owner','Review staged YouTube and news current-affairs candidates.'],
 ['calendar','Calendar & notices','authored','owner','Check source notices and publish dated exam updates.'],
 ['atlas','Atlas studio','authored','owner','Edit Atlas geography chapters and drafts.'],
 ['atlas-bindings','Atlas topic bindings','authored','owner','Link published maps to approved taxonomy topics.'],
 ['learning','Learning collections','authored','owner','Manage curated practice sets and learning catalog items.'],
 ['topic-trail','Topic Trail admin','authored','owner','Manage Topic Trail routes and nodes.'],
 ['leaderboard-picker','Leaderboard picker','authored','owner','Preview, theme, and swap pre-picked Daily Five & Weekly Cup leaderboard sets before go-live.'],
 ['discovery','Practice discovery','authored','owner','Tune discovery pools and practice visibility.'],

 // 4. What already happened, and the machinery.
 ['analytics','Website analytics','system','owner','Inspect live traffic, DAU/WAU/MAU, top pages & exams, referrers, devices, funnel and search demand.'],
 ['publications','Publication history','system','staff','Track your corrections, publication dates and saved before-and-after changes.'],
 ['audit','Audit history','system','owner','Inspect recorded admin actions and their reasons.'],
 ['ops','Operations','system','owner','Check worker receipts, service probes, economy and moderation health.'],
 ['users','Account viewer','system','owner','Find account, access, study, economy and community summaries.'],
 ['rewards','Rewards & accounts','system','owner','Manage monthly prices, extra Pro days, reward receipts and account events.'],
 ['people','People & permissions','system','owner','Manage explicitly granted staff roles and subject access.'],
 ['database','Data model','system','owner','Inspect how bank, review and learning records are connected.'],
 ['add-exam','Add an exam','system','owner','Configure a new exam, syllabus version, paper pattern and scoring scheme as data.'],
] as const

export function canOpenAdminTab(tab:string,grants:readonly AdminGrant[]){
 const entry=ADMIN_SECTIONS.find(s=>s[0]===tab)
 if(!entry||!grants.length)return false
 if(tab==='users')return grants.some(g=>g.role==='owner'&&g.subject_id===null)
 if(entry[3]==='owner')return grants.some(g=>g.role==='owner')
 if(entry[3]==='inventory')return grants.some(g=>g.subject_id===null&&['owner','publisher','senior','reviewer'].includes(g.role))
 return true
}

/** One addressing scheme for the console (§VIII.6). `/admin/ops` and `/admin/users`
 *  remain as routes so existing bookmarks keep working, but they redirect here rather
 *  than being a second way to address a section. */
export function adminTabHref(tab:string){
 return '/admin/bank?'+new URLSearchParams({tab,...tab==='questions'?{answer_status:'needs-review'}:{}})
}

export type ControlCentreSectionId =
 | 'today'
 | 'triage'
 | 'questions'
 | 'modules'
 | 'content'
 | 'community'
 | 'events'
 | 'people'
 | 'insights'
 | 'system'

export interface ControlCentreSubTab {
 tab: string
 label: string
 short?: string
}

export interface ControlCentreSection {
 id: ControlCentreSectionId
 label: string
 description: string
 defaultTab: string
 tabs: readonly ControlCentreSubTab[]
}

/** 9-section Control Centre navigation (Claude Design handoff, Phase 0).
 *  Groups all 40 existing admin tools by operator job without losing any
 *  legacy `/admin/bank?tab=...` route or permission boundary. */
export const CONTROL_CENTRE_SECTIONS: readonly ControlCentreSection[] = [
 {
  id: 'today',
  label: 'Today',
  description: 'Work inbox ordered by learner impact, recent activity and live system health.',
  defaultTab: 'overview',
  tabs: [{ tab: 'overview', label: 'Inbox' }],
 },
 {
  id: 'triage',
  label: 'Quick Review',
  description: 'iPad & phone endless-scroll bank and exam viewer to quickly mark wrong answers, tags, and instructions.',
  defaultTab: 'triage',
  tabs: [{ tab: 'triage', label: 'Quick Review' }],
 },
 {
  id: 'questions',
  label: 'Questions',
  description: 'Author, verify answers, resolve conflicts & reports, fix tags, and import papers.',
  defaultTab: 'questions',
  tabs: [
   { tab: 'questions', label: 'All questions' },
   { tab: 'banks', label: 'Banks' },
   { tab: 'edit', label: 'Authoring console' },
   { tab: 'conflicts', label: 'Answer conflicts' },
   { tab: 'reports', label: 'Reported' },
   { tab: 'retag', label: 'Learning tags' },
   { tab: 'editorial', label: 'Editorial review' },
   { tab: 'exams', label: 'Papers & exams' },
   { tab: 'pdf-library', label: 'PDF Library' },
   { tab: 'intake', label: 'Paper pipeline' },
   { tab: 'workbench', label: 'Paper workbench' },
   { tab: 'mcq-solver', label: 'AI solver drafts' },
   { tab: 'taxonomy', label: 'Taxonomy' },
  ],
 },
 {
  id: 'modules',
  label: 'Modules & exams',
  description: 'Schemes, exam modules, collections, and practice discovery pools.',
  defaultTab: 'organization',
  tabs: [
   { tab: 'organization', label: 'Modules & schemes' },
   { tab: 'modules', label: 'Module comparisons' },
   { tab: 'learning', label: 'Collections' },
   { tab: 'discovery', label: 'Discovery pools' },
  ],
 },
 {
  id: 'content',
  label: 'Content',
  description: 'Concept guides, notes & lessons, current affairs, calendar notices, Atlas, and Topic Trail.',
  defaultTab: 'guides-studio',
  tabs: [
   { tab: 'guides-studio', label: 'Concept guides' },
   { tab: 'content', label: 'Notes & lessons' },
   { tab: 'current-affairs', label: 'Current affairs' },
   { tab: 'ca-automation', label: 'CA automation' },
   { tab: 'calendar', label: 'Calendar & notices' },
   { tab: 'atlas', label: 'Atlas studio' },
   { tab: 'atlas-bindings', label: 'Atlas bindings' },
   { tab: 'topic-trail', label: 'Topic Trail' },
  ],
 },
 {
  id: 'community',
  label: 'Community',
  description: 'Finna Desk study channel, learner feedback & complaints, moderation queue, discussions, study desk reports, and community proposals.',
  defaultTab: 'moderation',
  tabs: [
   { tab: 'desk-channel', label: 'Desk channel' },
   { tab: 'feedback', label: 'Feedback & complaints' },
   { tab: 'moderation', label: 'Moderation' },
   { tab: 'discussions', label: 'Discussions' },
   { tab: 'desks', label: 'Desk reports' },
   { tab: 'review', label: 'Community corrections' },
   { tab: 'workflow', label: 'Review queue' },
  ],
 },
 {
  id: 'events',
  label: 'Events',
  description: 'Daily Five, Weekly Cup leaderboard sets, and scheduled events.',
  defaultTab: 'leaderboard-picker',
  tabs: [{ tab: 'leaderboard-picker', label: 'Leaderboard picker' }],
 },
 {
  id: 'people',
  label: 'People & billing',
  description: 'Learner accounts, Pro access & rewards, privacy requests, and staff grants.',
  defaultTab: 'users',
  tabs: [
   { tab: 'users', label: 'Accounts' },
   { tab: 'rewards', label: 'Plans & rewards' },
   { tab: 'privacy', label: 'Privacy requests' },
   { tab: 'people', label: 'Staff access' },
  ],
 },
 {
  id: 'insights',
  label: 'Insights',
  description: 'Website & app traffic analytics, bank coverage gaps, quality checks, and publication history.',
  defaultTab: 'analytics',
  tabs: [
   { tab: 'analytics', label: 'Website analytics' },
   { tab: 'quality', label: 'Bank quality' },
   { tab: 'publications', label: 'Publications' },
  ],
 },
 {
  id: 'system',
  label: 'System',
  description: 'Data model, exam onboarding wizard, background jobs, and audit trail.',
  defaultTab: 'database',
  tabs: [
   { tab: 'database', label: 'Data model' },
   { tab: 'add-exam', label: 'Add an exam' },
   { tab: 'ops', label: 'Jobs & ops' },
   { tab: 'audit', label: 'Audit log' },
  ],
 },
] as const

export const PINNED_ADMIN_VIEWS: readonly { tab: string; label: string; badgeKey?: 'defects' | 'missing_answers' | 'held' }[] = [
 { tab: 'triage', label: 'Quick Review (iPad/Phone)' },
 { tab: 'questions', label: 'All questions' },
 { tab: 'conflicts', label: 'Answer conflicts' },
 { tab: 'reports', label: 'Reported questions' },
 { tab: 'retag', label: 'Learning tags' },
 { tab: 'pdf-library', label: 'PDF Library' },
] as const

export function sectionForAdminTab(tab: string): ControlCentreSection {
 return (
  CONTROL_CENTRE_SECTIONS.find((section) =>
   section.tabs.some((item) => item.tab === tab),
  ) || CONTROL_CENTRE_SECTIONS[0]
 )
}

export function visibleControlCentreSections(grants: readonly AdminGrant[]) {
 return CONTROL_CENTRE_SECTIONS.map((section) => {
  const allowedTabs = section.tabs.filter((t) => canOpenAdminTab(t.tab, grants))
  return { ...section, tabs: allowedTabs }
 }).filter((section) => section.tabs.length > 0)
}
