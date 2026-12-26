#!/usr/bin/env node
/**
 * Build-time guardrail enforcing `docs/HUMAN-VOICE-GUARDRAIL.md`:
 * Fails the frontend build if any public learner-facing screen or component
 * mentions AI/LLM/model/provider attribution ("AI-assisted", "AI-generated",
 * "AI study aid", "ChatGPT", "Gemini", etc.).
 *
 * Staff/admin-only screens retain internal provenance for audit transparency.
 */
const fs = require('fs')
const path = require('path')

const SRC = path.join(__dirname, '..', 'src')

const ADMIN_ONLY_FILES = new Set([
  'screens/AdminContentReview.tsx',
  'screens/AdminExamInventory.tsx',
  'screens/AdminRetagging.tsx',
  'screens/AnswerConflictsAdmin.tsx',
  'screens/AtlasBindings.tsx',
  'screens/AtlasStudio.tsx',
  'screens/BankAdmin.tsx',
  'screens/BankOrganization.tsx',
  'screens/CalendarAdmin.tsx',
  'screens/ContentStudio.tsx',
  'screens/CurrentAffairsAdmin.tsx',
  'screens/CurrentAffairsAutomation.tsx',
  'screens/CurrentAffairsBriefs.tsx',
  'screens/DeskAdmin.tsx',
  'screens/DiscoveryAdmin.tsx',
  'screens/DiscussionAdmin.tsx',
  'screens/EditorialReview.tsx',
  'screens/GuidesStudio.tsx',
  'screens/LearningCatalogAdmin.tsx',
  'screens/McqSolverReview.tsx',
  'screens/Moderation.tsx',
  'screens/ModuleAuditIntake.tsx',
  'screens/OfficialCurrentAffairsSources.tsx',
  'screens/PaperIntake.tsx',
  'screens/PaperWorkbench.tsx',
  'screens/TopicTrailAdmin.tsx',
  'components/AccountViewer.tsx',
  'components/AdminAnswerDecision.tsx',
  'components/AdminAuditTimeline.tsx',
  'components/AdminBankProgress.tsx',
  'components/AdminCommandPalette.tsx',
  'components/AdminHome.tsx',
  'components/AdminNavigation.tsx',
  'components/AdminPipelineSummary.tsx',
  'components/AdminQuickTriage.tsx',
  'components/AdminReviewProgress.tsx',
  'components/AuthoringConsole.tsx',
  'components/BankOverview.tsx',
  'components/BankQualityDashboard.tsx',
  'components/BillingAccessAdmin.tsx',
  'components/BulkRatesAdmin.tsx',
  'components/ControlCentreAddExam.tsx',
  'components/ControlCentreBanks.tsx',
  'components/ControlCentreCommunity.tsx',
  'components/ControlCentreContent.tsx',
  'components/ControlCentreDataModel.tsx',
  'components/ControlCentreModules.tsx',
  'components/ControlCentreNewQuestionDrawer.tsx',
  'components/ControlCentreQuestions.tsx',
  'components/ControlCentreQuickSolver.tsx',
  'components/CurrentAffairsHealthPanel.tsx',
  'components/DatabaseDiagram.tsx',
  'components/DatabaseMap.tsx',
  'components/EditorialAssignmentManager.tsx',
  'components/EditorialAttention.tsx',
  'components/EditorialPaperOverview.tsx',
  'components/EditorialQuestionReview.tsx',
  'components/EditorialReviewContext.tsx',
  'components/EditorialReviewList.tsx',
  'components/EditorialSourcePicker.tsx',
  'components/EditorialTagCleanup.tsx',
  'components/GroupBAdminAudit.tsx',
  'components/LeaderboardPickerAdmin.tsx',
  'components/OpsDashboard.tsx',
  'components/OwnerPaperPublish.tsx',
  'components/OwnerQuickFix.tsx',
  'components/PublishingDashboard.tsx',
  'components/QuestionReportsAdmin.tsx',
  'components/SiteNoticeAdmin.tsx',
  'components/TaxonomyReviewProgress.tsx',
  'components/WebsiteAnalyticsDashboard.tsx',
])

const LEAK_PATTERNS = [
  /\b(as an ai|as a (large )?language model|i am an ai|ai[- ](generated|assisted|powered|solved|authored|curated|drafted|created|written|produced)|ai\s+(model\s+solutions?|solutions?|study\s+aids?|breakdowns?|summar(?:y|ies)|drafts?|notes?|checklists?|answers?|tutors?|helpers?)|(generated|written|solved|drafted|created|produced)\s+by\s+(an?\s+)?(ai|llm|language model|model|bot|chatgpt|gemini|claude)|(auto|machine)[- ]generated|model[- ]produced)\b/i,
  /\b(chatgpt|openai|anthropic|groq|gpt-[345o][a-z0-9.-]*|claude[- ][0-9a-z.-]+|gemini[- ][0-9][a-z0-9.-]*|gemini\s+free|gemini\s+pro|gemini\s+flash|llama[- ][0-9]|qwen[0-9/.-]*)\b/i,
]

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? walk(full) : /\.tsx$/.test(entry.name) ? [full] : []
  })
}

const offenders = []
let checked = 0

for (const folder of ['screens', 'components']) {
  for (const file of walk(path.join(SRC, folder))) {
    const rel = path.relative(SRC, file).split(path.sep).join('/')
    if (ADMIN_ONLY_FILES.has(rel)) continue
    checked += 1
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)
    lines.forEach((line, idx) => {
      const trimmed = line.trim()
      if (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')) return
      for (const re of LEAK_PATTERNS) {
        const m = line.match(re)
        if (m) {
          offenders.push(`${rel}:${idx + 1} -> "${m[0]}"`)
          break
        }
      }
    })
  }
}

if (offenders.length) {
  console.error(
    `check-human-voice: FAILED — learner-facing UI must not mention AI/models/providers (docs/HUMAN-VOICE-GUARDRAIL.md):\n` +
      offenders.map((x) => `  - ${x}`).join('\n')
  )
  process.exit(1)
}

console.log(`check-human-voice: OK — ${checked} public screens & components clean (0 AI/model mentions).`)
