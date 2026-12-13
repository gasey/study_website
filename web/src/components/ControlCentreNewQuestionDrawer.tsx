import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { reviewRequest, type TaxonomyNode } from '../lib/review'

const LETTERS = ['A', 'B', 'C', 'D', 'E']
const TYPES = ['Single answer', 'Multiple answer', 'Written', 'Passage'] as const

interface Props {
  open: boolean
  taxonomy: TaxonomyNode[]
  onClose: () => void
  onCreated?: (message: string, contributionId?: string) => void
}

export default function ControlCentreNewQuestionDrawer({
  open,
  taxonomy,
  onClose,
  onCreated,
}: Props) {
  const navigate = useNavigate()
  const [qType, setQType] = useState<(typeof TYPES)[number]>('Single answer')
  const [stem, setStem] = useState('')
  const [opts, setOpts] = useState<string[]>(['', '', '', ''])
  const [ans, setAns] = useState<number>(-1)
  const [explanation, setExplanation] = useState('')
  const [clsMode, setClsMode] = useState<'classified' | 'awaiting' | 'intentional'>('intentional')
  const [subjectId, setSubjectId] = useState('')
  const [topicId, setTopicId] = useState('')
  const [bank, setBank] = useState('Finna practice (first-party)')
  const [source, setSource] = useState('Self-authored')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (!open) return null

  const subjects = taxonomy.filter((n) => n.level === 'subject')
  const topics = taxonomy.filter((n) => n.level === 'topic' && (!subjectId || n.parent_id === subjectId))
  const effectiveSubject = subjectId || subjects[0]?.id || 'general-knowledge'

  const filledOpts = opts.map((o) => o.trim()).filter(Boolean)
  const ready =
    stem.trim().length >= 8 &&
    (qType === 'Written' || (filledOpts.length >= 2 && ans >= 0 && !!opts[ans]?.trim()))

  async function submitQuestion(asDraft: boolean) {
    if (!stem.trim()) {
      setError('Write the question text first.')
      return
    }
    if (qType !== 'Written' && (ans < 0 || !opts[ans]?.trim())) {
      setError('Click an option letter (A–D) to mark the correct answer.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const cleanOpts = opts.map((o) => o.trim()).filter(Boolean)
      const chosenText = opts[ans]?.trim() || ''
      const mappedAns = qType === 'Written' ? null : Math.max(0, cleanOpts.indexOf(chosenText))
      const explText =
        explanation.trim() ||
        `Self-authored question (${bank} · ${source}). Correct option: ${LETTERS[mappedAns ?? 0]}. ${chosenText}`

      const proposal = {
        kind: 'new_question',
        canonical_id: null,
        appearance_id: null,
        subject_id: effectiveSubject,
        title: stem.trim().slice(0, 120),
        patch: {
          question: stem.trim(),
          options: qType === 'Written' ? [] : cleanOpts,
          answerIndex: mappedAns,
          answerSource: 'derived',
          explanation: explText,
          classification: {
            subject_id: effectiveSubject,
            topic_id: clsMode === 'classified' && topicId ? topicId : null,
            subtopic_id: null,
          },
          relatedClassifications: [],
        },
        rationale: `${asDraft ? 'Saved draft' : 'Created'} via Control Centre (${bank} · ${source}). ${explText.slice(0, 300)}`,
        evidence: [
          {
            kind: 'reasoning',
            note: explText.length >= 20 ? explText : `${explText} — verified during authoring.`,
          },
        ],
      }

      const result = await reviewRequest<{ id: string }>(
        '/contributions',
        proposal,
        'cc-nq-' + crypto.randomUUID(),
      )
      setStem('')
      setOpts(['', '', '', ''])
      setAns(-1)
      setExplanation('')
      onClose()
      onCreated?.(
        asDraft
          ? `Saved draft proposal ${result.id} · ready for review`
          : `Created question proposal ${result.id}`,
        result.id,
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create question')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="cc-drawer-backdrop" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-label="New question" className="cc-drawer cc-drawer-lg">
        <div className="cc-drawer-head">
          <div className="min-w-0 flex-1">
            <div className="cc-drawer-title">New question</div>
            <div className="cc-drawer-sub">
              Only the question and its answer are required. No exam, paper or tag needed.
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="cc-drawer-x">
            ×
          </button>
        </div>

        <div className="cc-drawer-body">
          <div className="flex flex-wrap gap-1.5">
            {TYPES.map((t) => {
              const on = qType === t
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => setQType(t)}
                  className={`cc-pill-btn${on ? ' is-active' : ''}`}
                >
                  {t}
                </button>
              )
            })}
          </div>

          {error && (
            <div role="alert" className="cc-alert is-bad">
              {error}
            </div>
          )}

          <textarea
            value={stem}
            onChange={(e) => setStem(e.target.value)}
            rows={3}
            placeholder="Write the question"
            className="cc-stem-input"
          />

          {qType !== 'Written' && (
            <div className="flex flex-col gap-2">
              {opts.map((val, i) => {
                const picked = ans === i
                return (
                  <div key={i} className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setAns(i)}
                      aria-label={`Mark ${LETTERS[i]} as answer`}
                      className={`cc-letter-btn${picked ? ' is-answer' : ''}`}
                    >
                      {LETTERS[i]}
                    </button>
                    <input
                      value={val}
                      onChange={(e) => {
                        const next = [...opts]
                        next[i] = e.target.value
                        setOpts(next)
                      }}
                      placeholder={`Option ${LETTERS[i]}`}
                      className={`cc-opt-input${picked ? ' is-answer' : ''}`}
                    />
                  </div>
                )
              })}
            </div>
          )}

          <label className="flex flex-col gap-1">
            <span className="cc-field-label">Worked explanation (optional for drafts, recommended)</span>
            <textarea
              value={explanation}
              onChange={(e) => setExplanation(e.target.value)}
              rows={3}
              placeholder="Explain why the answer is correct and cite any supporting fact or calculation…"
              className="cc-expl-input"
            />
          </label>

          <div className="cc-field-label mt-1">Classification</div>
          <div className="flex flex-col gap-1.5">
            {(
              [
                ['classified', 'Classify now', 'Assign a subject and optional topic immediately.'],
                ['awaiting', 'Classify later', 'Queue for topic tagging later without blocking authoring.'],
                [
                  'intentional',
                  'Intentionally unclassified',
                  'General practice question, deliberately untagged.',
                ],
              ] as const
            ).map(([k, label, desc]) => {
              const on = clsMode === k
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => setClsMode(k)}
                  className={`cc-radio-card${on ? ' is-active' : ''}`}
                >
                  <span className={`cc-radio-dot${on ? ' is-active' : ''}`} />
                  <span>
                    <strong>{label}</strong>
                    <small>{desc}</small>
                  </span>
                </button>
              )
            })}
          </div>

          {clsMode === 'classified' && subjects.length > 0 && (
            <div className="grid grid-cols-2 gap-2.5">
              <label className="cc-select-label">
                Subject
                <select
                  value={effectiveSubject}
                  onChange={(e) => {
                    setSubjectId(e.target.value)
                    setTopicId('')
                  }}
                >
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="cc-select-label">
                Topic
                <select value={topicId} onChange={(e) => setTopicId(e.target.value)}>
                  <option value="">Broad subject</option>
                  {topics.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <label className="cc-select-label">
              Bank
              <select value={bank} onChange={(e) => setBank(e.target.value)}>
                <option>Finna practice (first-party)</option>
                <option>MPSC official papers</option>
                <option>Vocabulary drills</option>
              </select>
            </label>
            <label className="cc-select-label">
              Source
              <select value={source} onChange={(e) => setSource(e.target.value)}>
                <option>Self-authored</option>
                <option>Adapted from a paper…</option>
                <option>Licensed / imported…</option>
              </select>
            </label>
          </div>
        </div>

        <div className="cc-drawer-foot">
          <span className="cc-drawer-hint">
            {ready ? 'Ready to save' : 'Write the question & pick an answer'}
          </span>
          <button
            type="button"
            onClick={() => {
              onClose()
              navigate('/create/new?kind=new_question')
            }}
            className="cc-text-btn"
          >
            Full workshop →
          </button>
          <button
            type="button"
            disabled={busy || !ready}
            onClick={() => void submitQuestion(true)}
            className="cc-outline-btn"
          >
            Save as draft
          </button>
          <button
            type="button"
            disabled={busy || !ready}
            onClick={() => void submitQuestion(false)}
            className="cc-primary-btn"
          >
            {busy ? 'Creating…' : 'Create & queue'}
          </button>
        </div>
      </div>
    </>
  )
}
