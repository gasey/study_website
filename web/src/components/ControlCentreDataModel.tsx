import { useState } from 'react'

type StatusKind = 'ex' | 'ext' | 'new'
type NodeSpec = [string, number, number, StatusKind, string | null]
type EdgeSpec = [string, string, 0 | 1]

interface DomainSpec {
  label: string
  intro: string
  nodes: NodeSpec[]
  edges: EdgeSpec[]
}

interface EntitySpec {
  d: string
  life: string
  fields: [string, string][]
  rels: string[]
  mig: string
}

const DOMAINS: Record<string, DomainSpec> = {
  questions: {
    label: 'Questions & sources',
    intro:
      'A question has one stable identity. Its wording lives in revisions; its answer lives in answer records with evidence. Where it was printed is an appearance on a paper — a question can have many, or none.',
    nodes: [
      ['Question', 500, 60, 'ext', 'canonical question'],
      ['QuestionRevision', 200, 190, 'new', null],
      ['AnswerRecord', 800, 190, 'ext', 'answer decision'],
      ['Appearance', 500, 220, 'ex', 'source appearance'],
      ['Paper', 330, 370, 'ex', 'registered paper'],
      ['SourceDocument', 110, 370, 'ex', 'PDF document'],
      ['AnswerKey', 700, 370, 'ext', 'key page reference'],
      ['Media', 830, 60, 'new', null],
    ],
    edges: [
      ['Question', 'QuestionRevision', 1],
      ['Question', 'AnswerRecord', 1],
      ['Question', 'Appearance', 0],
      ['Appearance', 'Paper', 1],
      ['Paper', 'SourceDocument', 0],
      ['AnswerRecord', 'AnswerKey', 0],
      ['QuestionRevision', 'Media', 0],
    ],
  },
  exams: {
    label: 'Exams & syllabus',
    intro:
      'An exam is data, not code. It has versioned syllabi and scoring schemes; papers belong to an exam sitting. Questions join an exam through classification and appearances, never by being copied.',
    nodes: [
      ['Exam', 500, 60, 'ext', 'exam inventory'],
      ['SyllabusVersion', 220, 170, 'new', null],
      ['ScoringScheme', 780, 170, 'ext', 'scheme revision'],
      ['Classification', 500, 200, 'new', null],
      ['SyllabusNode', 220, 340, 'new', null],
      ['TaxonomyNode', 500, 340, 'ex', 'taxonomy node'],
      ['Paper', 780, 340, 'ex', 'registered paper'],
    ],
    edges: [
      ['Exam', 'SyllabusVersion', 1],
      ['Exam', 'ScoringScheme', 1],
      ['Exam', 'Paper', 0],
      ['Paper', 'ScoringScheme', 0],
      ['SyllabusVersion', 'SyllabusNode', 1],
      ['SyllabusNode', 'TaxonomyNode', 0],
      ['Classification', 'TaxonomyNode', 1],
    ],
  },
  banks: {
    label: 'Banks & modules',
    intro:
      'Banks own memberships. Modules are versioned, published arrangements of questions and content — by rule or by hand. Collections and timed tests become module kinds.',
    nodes: [
      ['Bank', 160, 80, 'ext', 'bank'],
      ['BankMembership', 160, 260, 'new', null],
      ['Question', 480, 260, 'ext', 'canonical question'],
      ['ContentEntry', 380, 90, 'ext', 'guides / materials'],
      ['Module', 820, 80, 'ext', 'collection / module'],
      ['ModuleVersion', 820, 230, 'ext', 'published configuration'],
      ['ModuleSection', 720, 380, 'new', null],
      ['ModuleItem', 440, 390, 'new', null],
    ],
    edges: [
      ['Bank', 'BankMembership', 1],
      ['BankMembership', 'Question', 1],
      ['Module', 'ModuleVersion', 1],
      ['ModuleVersion', 'ModuleSection', 1],
      ['ModuleSection', 'ModuleItem', 1],
      ['ModuleItem', 'Question', 0],
      ['ModuleItem', 'ContentEntry', 0],
    ],
  },
  content: {
    label: 'Content',
    intro:
      'One content entry model with typed bodies (guide, lesson, current affairs, notice, Atlas chapter, trail…). Every entry has drafts, published revisions, schedule and expiry.',
    nodes: [
      ['ContentEntry', 500, 70, 'ext', 'separate tables per type'],
      ['ContentRevision', 250, 200, 'ext', 'draft / publication'],
      ['Block', 250, 360, 'new', null],
      ['Media', 500, 360, 'ext', 'uploads / PDF library'],
      ['Placement', 780, 200, 'new', null],
      ['LinkRef', 780, 360, 'new', null],
    ],
    edges: [
      ['ContentEntry', 'ContentRevision', 1],
      ['ContentRevision', 'Block', 1],
      ['Block', 'Media', 0],
      ['ContentEntry', 'Placement', 0],
      ['ContentRevision', 'LinkRef', 0],
    ],
  },
  community: {
    label: 'Community',
    intro:
      'Posts carry publication state; moderation is a separate record of actions with reasons, reversible and appealable. Reports group by target so six reports are one decision.',
    nodes: [
      ['User', 740, 70, 'ex', 'account'],
      ['Post', 300, 80, 'ex', 'study post / discussion'],
      ['Reply', 110, 230, 'ex', 'reply'],
      ['Report', 500, 230, 'ex', 'report'],
      ['ReportGroup', 500, 380, 'new', null],
      ['ModerationAction', 800, 230, 'ex', 'moderation action'],
      ['Appeal', 800, 380, 'ex', 'appeal'],
    ],
    edges: [
      ['Post', 'User', 1],
      ['Post', 'Reply', 1],
      ['Report', 'Post', 0],
      ['Report', 'ReportGroup', 1],
      ['ModerationAction', 'Report', 0],
      ['Appeal', 'ModerationAction', 1],
    ],
  },
  events: {
    label: 'Quizzes & events',
    intro:
      'A template defines the rules; an event instance is one dated run. When an event opens, its questions and scoring are frozen into snapshots so later edits never rewrite results.',
    nodes: [
      ['QuizTemplate', 180, 80, 'new', null],
      ['SelectionRule', 180, 270, 'ext', 'picker theme'],
      ['EventInstance', 500, 80, 'ext', 'Daily / Cup set'],
      ['EventQuestion', 500, 270, 'ext', 'picked question'],
      ['Attempt', 820, 80, 'ex', 'entry'],
      ['AttemptAnswer', 820, 270, 'ext', 'answers'],
      ['LeaderboardSnapshot', 660, 390, 'new', null],
    ],
    edges: [
      ['QuizTemplate', 'EventInstance', 1],
      ['QuizTemplate', 'SelectionRule', 0],
      ['EventInstance', 'EventQuestion', 1],
      ['EventInstance', 'Attempt', 1],
      ['Attempt', 'AttemptAnswer', 1],
      ['AttemptAnswer', 'EventQuestion', 1],
      ['EventInstance', 'LeaderboardSnapshot', 0],
    ],
  },
  money: {
    label: 'Accounts & money',
    intro:
      'Money and access are different records. Payments mirror Razorpay; access is granted by payments, trials, rewards, referrals or you — each grant names its cause.',
    nodes: [
      ['User', 500, 60, 'ex', 'account'],
      ['Plan', 150, 70, 'ext', 'price rate'],
      ['Subscription', 220, 200, 'ex', 'subscription'],
      ['Payment', 220, 360, 'ex', 'payment'],
      ['WebhookEvent', 500, 370, 'ext', 'webhook receipts'],
      ['AccessGrant', 780, 200, 'ex', 'granted access'],
      ['RewardLedger', 780, 360, 'ex', 'reward receipts'],
    ],
    edges: [
      ['User', 'Subscription', 0],
      ['Subscription', 'Plan', 1],
      ['Subscription', 'Payment', 1],
      ['Payment', 'WebhookEvent', 0],
      ['User', 'AccessGrant', 0],
      ['AccessGrant', 'Payment', 0],
      ['User', 'RewardLedger', 0],
    ],
  },
  system: {
    label: 'System',
    intro: 'Background work and history: jobs with cycle receipts, the audit log, saved views and drafts.',
    nodes: [
      ['Job', 200, 100, 'ext', 'workers & timers'],
      ['JobRun', 200, 320, 'ext', 'cycle receipts'],
      ['AuditEvent', 500, 210, 'ex', 'audit'],
      ['SavedView', 800, 100, 'ext', 'cleanup saved views'],
      ['Draft', 800, 320, 'new', null],
    ],
    edges: [
      ['Job', 'JobRun', 1],
      ['AuditEvent', 'JobRun', 0],
      ['Draft', 'AuditEvent', 0],
    ],
  },
}

const ENTITIES: Record<string, EntitySpec> = {
  Question: {
    d: 'The stable identity of a question. Never deleted; merged duplicates redirect to the survivor. IDs from today are kept.',
    life: 'Owned by a bank owner (Finna, a learner, a desk). States: draft → published → held / archived. Moderation state is separate.',
    fields: [
      ['id', 'Existing canonical ID, unchanged'],
      ['owner_id', 'Who controls edits'],
      ['author_id', 'Who wrote it (may differ)'],
      ['current_revision_id', 'Latest published wording'],
      ['status', 'draft · published · held · archived'],
      ['classification_state', 'classified · awaiting · intentional'],
      ['merged_into', 'Set when merged'],
    ],
    rels: [
      'Has many QuestionRevisions (required, ≥1)',
      'Has many AnswerRecords',
      'Has 0..n Appearances on papers',
      'Referenced by BankMemberships, ModuleItems, EventQuestions',
    ],
    mig: 'Add classification_state and owner/author columns; backfill owner = Finna for official papers.',
  },
  QuestionRevision: {
    d: 'An immutable snapshot of wording, options, explanation and media. Edits create a new revision.',
    life: 'Created on every save. Never edited. Restore = copy an old revision forward.',
    fields: [
      ['question_id', 'Parent'],
      ['n', 'v1, v2…'],
      ['stem, options[]', 'Rich text incl. formula'],
      ['explanation', 'Editorial'],
      ['passage_id', 'Optional shared passage'],
      ['created_by, reason', 'Optional reason'],
    ],
    rels: ['Belongs to one Question', 'Attempts point at the revision they answered'],
    mig: 'New table. Backfill v1 from current content; publication history rows become revisions where they exist.',
  },
  AnswerRecord: {
    d: 'What learners are scored against, with its basis: official key, editorial correction, verified solution, unsolved.',
    life: 'Append-only. Latest active record is current. The official key stays even when overridden.',
    fields: [
      ['question_id', 'Parent'],
      ['answer', 'Index / indices / rubric'],
      ['basis', 'official · correction · verified · unsolved'],
      ['evidence', 'Key page, source link, note'],
      ['supersedes_id', 'Previous record'],
    ],
    rels: ['Belongs to Question', 'Optionally cites an AnswerKey page'],
    mig: 'Exists as final admin decisions (migration 0073). Extend with basis enum and supersedes chain.',
  },
  Appearance: {
    d: 'One printing of a question in a paper: paper, question number, page.',
    life: 'Created by import. Locator repairs are revisions of the appearance, not the question.',
    fields: [
      ['question_id', 'Canonical question'],
      ['paper_id', 'Paper'],
      ['qnum, page', 'Printed locator'],
      ['section', 'Booklet / section'],
    ],
    rels: ['Belongs to Question and Paper'],
    mig: 'Exists. Keep IDs; add unique (paper_id, qnum).',
  },
  Paper: {
    d: 'A printed paper of an exam sitting, with its PDF and answer key.',
    life: 'Registered on import; identity edited in place.',
    fields: [
      ['exam_id', 'Exam'],
      ['year, series', 'Identity'],
      ['document_id', 'PDF'],
    ],
    rels: ['Has many Appearances', 'Belongs to Exam (optional for non-exam sources)'],
    mig: 'Exists. Add exam_id FK where missing.',
  },
  Exam: {
    d: 'An exam programme such as UDC/LDC or MCS Prelims.',
    life: 'Created by the owner as data. Versioned syllabi; archived when discontinued.',
    fields: [
      ['code', 'Stable short code'],
      ['body', 'Conducting body'],
      ['status', 'draft · active · archived'],
    ],
    rels: ['Has SyllabusVersions, ScoringSchemes, Papers'],
    mig: 'Exists as exam inventory. Promote to a table if it is config today.',
  },
  SyllabusVersion: {
    d: "A dated version of an exam's syllabus. Modules map to a version, not to 'the' syllabus.",
    life: 'Draft → active → superseded. Old versions stay for history.',
    fields: [
      ['exam_id', 'Exam'],
      ['label', 'e.g. "2026 notification"'],
      ['effective_from', 'Date'],
    ],
    rels: ['Has many SyllabusNodes'],
    mig: 'New.',
  },
  Classification: {
    d: 'An assignment of a question to a taxonomy node, with source (you, import, suggestion).',
    life: 'Can be added, removed, replaced. Suggestions stay pending until accepted.',
    fields: [
      ['question_id', 'Canonical question'],
      ['node_id', 'Taxonomy node'],
      ['source', 'manual · import · suggestion'],
      ['confidence', 'For suggestions only'],
    ],
    rels: ['Links Question to TaxonomyNode'],
    mig: 'Today tags live on the question. Move to a join table; keep tag batches as the write path.',
  },
  Bank: {
    d: 'A container with an owner and visibility.',
    life: 'Created by Finna or learners. Public / shared / private.',
    fields: [
      ['owner_id', 'Bank owner'],
      ['visibility', 'public · desk · private'],
      ['kind', 'official · first-party · community · personal'],
    ],
    rels: ['Has many BankMemberships'],
    mig: 'Exists for the official and community banks; personal and shared banks are new.',
  },
  BankMembership: {
    d: 'Puts a question in a bank, either by reference or as a fork.',
    life: 'Reference follows upstream edits. Fork owns its own revisions and remembers forked_from.',
    fields: [
      ['bank_id', 'Parent bank'],
      ['question_id', 'Canonical question'],
      ['mode', 'reference · fork'],
      ['forked_from', 'question@revision'],
    ],
    rels: ['Belongs to Bank and Question'],
    mig: 'New. Backfill as reference memberships.',
  },
  Module: {
    d: 'A learner-facing arrangement of questions and content: exam prep, subject practice, collection, timed test.',
    life: 'Draft → published versions → archived. Duplicate creates a new module.',
    fields: [
      ['kind', 'exam · subject · general · collection · test'],
      ['owner_id', 'Finna or learner'],
      ['exam_id, syllabus_version_id', 'Optional'],
    ],
    rels: ['Has ModuleVersions'],
    mig: 'Collections and modules exist separately today; unify behind kind.',
  },
  ModuleVersion: {
    d: 'An immutable published configuration of a module.',
    life: 'Learners progress against a version; new versions add "new since you started".',
    fields: [
      ['module_id', 'Parent module'],
      ['n', 'v1, v2…'],
      ['published_at, reason', 'Release stamp'],
    ],
    rels: ['Has ModuleSections'],
    mig: 'Exists as published configuration (migration 0075). Generalise.',
  },
  ContentEntry: {
    d: 'Any authored page: guide, lesson, current affairs, notice, Atlas chapter, trail, vocabulary, help.',
    life: 'Draft → scheduled → published → expired / archived. Each type has a body schema.',
    fields: [
      ['type', 'Content type'],
      ['slug', 'Stable URL'],
      ['audience', 'Visibility scope'],
      ['review_by, expires_at', 'Freshness window'],
    ],
    rels: ['Has ContentRevisions', 'Referenced by ModuleItems, Placements'],
    mig: 'Several tables today (guides, Atlas chapters, materials, calendar). Keep them; add a shared entry index first.',
  },
  EventInstance: {
    d: 'One dated run of a template, e.g. Daily Five for 28 Nov.',
    life: 'Draft → scheduled → live (locks on first entry) → closed → archived.',
    fields: [
      ['template_id', 'QuizTemplate'],
      ['opens_at, closes_at', 'UTC, shown in IST'],
      ['locked', 'true once entries exist'],
    ],
    rels: ['Has EventQuestions, Attempts, Snapshots'],
    mig: 'Exists as picked sets. Add template link and snapshots.',
  },
  Payment: {
    d: 'A mirror of a Razorpay payment. Never edited by hand.',
    life: 'Created and updated only by verified provider events.',
    fields: [
      ['provider_id', 'pay_…'],
      ['amount, currency', 'INR'],
      ['status', 'created · captured · refunded · failed'],
    ],
    rels: ['Belongs to Subscription', 'Has WebhookEvents'],
    mig: 'Exists.',
  },
  AccessGrant: {
    d: 'A period of Pro access with its cause.',
    life: 'Append-only. Access = union of active grants.',
    fields: [
      ['user_id', 'Account'],
      ['starts_at, ends_at', 'Validity window'],
      ['cause', 'payment · trial · reward · referral · manual'],
      ['cause_ref', 'Payment or ledger ID'],
    ],
    rels: ['Optional link to Payment or RewardLedger'],
    mig: 'Exists as granted access. Add cause.',
  },
  AuditEvent: {
    d: 'Who did what, when, to which record, and why (if given).',
    life: 'Append-only.',
    fields: [
      ['actor', 'Staff account'],
      ['action', 'Operation'],
      ['target', 'Entity ID'],
      ['reason', 'Optional for routine edits'],
    ],
    rels: ['Points at any record'],
    mig: 'Exists.',
  },
}

const STATUS_STYLE: Record<StatusKind, { bg: string; c: string; bd: string; label: string }> = {
  ex: { bg: '#DEF3E5', c: '#185A30', bd: '#248046', label: 'Exists today' },
  ext: { bg: '#E4ECFF', c: '#1A3FA3', bd: '#2557D6', label: 'Extend' },
  new: { bg: '#F0E7FE', c: '#5B21B6', bd: '#7C3AED', label: 'New' },
}

export default function ControlCentreDataModel() {
  const [domainKey, setDomainKey] = useState<string>('questions')
  const [modelMode, setModelMode] = useState<'proposed' | 'today'>('proposed')
  const [selectedEnt, setSelectedEnt] = useState<string>('Question')

  const domain = DOMAINS[domainKey] || DOMAINS.questions
  const visibleNodes = domain.nodes.filter((n) => (modelMode === 'today' ? n[3] !== 'new' : true))
  const nodeMap = new Map(visibleNodes.map((n) => [n[0], n]))
  const activeNode = nodeMap.get(selectedEnt) || visibleNodes[0]
  const activeName = activeNode ? activeNode[0] : 'Question'
  const activeStatus: StatusKind = activeNode ? activeNode[3] : 'ext'
  const activeCur = activeNode?.[4] || 'New table'
  const entInfo: EntitySpec = ENTITIES[activeName] || {
    d: `${activeName} belongs to the ${domain.label} domain.`,
    life: 'Managed through guarded admin workflows and versioned migrations.',
    fields: [['id', 'Primary identifier']],
    rels: ['Connected to adjacent domain entities shown in the diagram.'],
    mig: activeStatus === 'ex' ? 'Exists today in PostgreSQL.' : activeStatus === 'ext' ? `Extends existing ${activeCur}.` : 'Proposed new table.',
  }

  return (
    <div className="cc-dm-wrap">
      <div className="cc-dm-main">
        <div className="cc-dm-toolbar">
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(DOMAINS).map(([k, d]) => {
              const on = k === domainKey
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => {
                    setDomainKey(k)
                    setSelectedEnt(d.nodes[0][0])
                  }}
                  className={`cc-pill-btn${on ? ' is-active' : ''}`}
                >
                  {d.label}
                </button>
              )
            })}
          </div>
          <div className="cc-seg-group">
            {(
              [
                ['proposed', 'Proposed'],
                ['today', 'Today'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setModelMode(k)}
                className={modelMode === k ? 'is-active' : ''}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <p className="cc-dm-intro">{domain.intro}</p>

        <div className="cc-dm-canvas">
          <svg
            viewBox="0 0 1000 440"
            preserveAspectRatio="none"
            className="cc-dm-svg"
            aria-hidden="true"
          >
            {domain.edges.map(([a, b, req], idx) => {
              const na = nodeMap.get(a)
              const nb = nodeMap.get(b)
              if (!na || !nb) return null
              const hi = a === activeName || b === activeName
              return (
                <line
                  key={idx}
                  x1={na[1]}
                  y1={na[2]}
                  x2={nb[1]}
                  y2={nb[2]}
                  stroke={hi ? '#1C1915' : '#C8BEA7'}
                  strokeWidth={hi ? 2.2 : 1.4}
                  strokeDasharray={req ? undefined : '6 5'}
                  vectorEffect="non-scaling-stroke"
                />
              )
            })}
          </svg>

          {visibleNodes.map(([name, x, y, st, cur]) => {
            const on = name === activeName
            const sty = STATUS_STYLE[st]
            return (
              <button
                key={name}
                type="button"
                onClick={() => setSelectedEnt(name)}
                className="cc-dm-node"
                style={{
                  left: `${(x / 1000) * 100}%`,
                  top: `${(y / 440) * 100}%`,
                  border: on ? '2px solid #1C1915' : `1.5px solid ${sty.bd}`,
                  background: on ? '#1C1915' : sty.bg,
                  color: on ? '#FFFDF9' : sty.c,
                }}
              >
                <div className="cc-dm-node-title">{name}</div>
                <div className="cc-dm-node-sub">{cur || 'new'}</div>
              </button>
            )
          })}
        </div>

        <div className="cc-dm-legend">
          <span>━ required</span>
          <span>┅ optional</span>
          <span>
            <b style={{ color: '#185A30' }}>●</b> exists today
          </span>
          <span>
            <b style={{ color: '#1A3FA3' }}>●</b> extend
          </span>
          <span>
            <b style={{ color: '#5B21B6' }}>●</b> new
          </span>
          <span>Read-only. Changes ship as migrations, never from this screen.</span>
        </div>
      </div>

      <aside className="cc-dm-inspector">
        <div className="flex items-center gap-2">
          <strong className="text-[18px] font-extrabold">{activeName}</strong>
          <span
            className="cc-kind-pill"
            style={{
              background: STATUS_STYLE[activeStatus].bg,
              color: STATUS_STYLE[activeStatus].c,
            }}
          >
            {STATUS_STYLE[activeStatus].label}
          </span>
        </div>
        <p className="text-[13.5px] leading-relaxed">{entInfo.d}</p>
        <div className="font-mono text-[11.5px] text-secondary">Today: {activeCur}</div>

        <div className="cc-dm-sec-label">Lifecycle &amp; ownership</div>
        <p className="text-[13px] leading-relaxed text-secondary">{entInfo.life}</p>

        <div className="cc-dm-sec-label">Key fields</div>
        <div>
          {entInfo.fields.map(([k, v]) => (
            <div key={k} className="cc-dm-field-row">
              <span className="font-mono text-[11.5px]">{k}</span>
              <span className="text-secondary">{v}</span>
            </div>
          ))}
        </div>

        <div className="cc-dm-sec-label">Relationships</div>
        <div className="flex flex-col gap-1">
          {entInfo.rels.map((r) => (
            <div key={r} className="text-[12.5px] leading-snug text-secondary">
              {r}
            </div>
          ))}
        </div>

        <div className="cc-dm-sec-label">Migration</div>
        <p className="text-[12.5px] leading-relaxed text-secondary">{entInfo.mig}</p>
      </aside>
    </div>
  )
}
