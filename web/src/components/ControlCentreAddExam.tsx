import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { reviewRequest } from '../lib/review'

const STEPS = ['Identity', 'Syllabus', 'Paper pattern', 'Scoring', 'Review & create'] as const

interface SavedBlueprint {
  code: string
  name: string
  status: string
  version: number
}

export default function ControlCentreAddExam() {
  const [step, setStep] = useState(0)
  const [done, setDone] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveNote, setSaveNote] = useState('')
  const [savedList, setSavedList] = useState<SavedBlueprint[]>([])

  useEffect(() => {
    let live = true
    reviewRequest<{ items: SavedBlueprint[] }>('/admin/cc/exams')
      .then((res) => {
        if (live) setSavedList(res.items || [])
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [done])
  const [form, setForm] = useState({
    name: 'SSC CGL · Combined Graduate Level',
    code: 'ssc-cgl',
    body: 'Staff Selection Commission (SSC)',
    region: 'All India',
    syllabusLabel: '2026 Notification · Tier I & II',
    effectiveFrom: '2026-01-01',
    correctMarks: '+2.0',
    negativeMarks: '-0.50',
    unattemptedMarks: '0',
  })
  const [papers, setPapers] = useState([
    { title: 'Paper I · General Studies & Awareness', durationMins: '120', totalQuestions: '100' },
    { title: 'Paper II · Aptitude & Comprehension', durationMins: '120', totalQuestions: '100' },
  ])

  const setField = (k: keyof typeof form, v: string) => setForm((prev) => ({ ...prev, [k]: v }))

  const stepMeta = [
    {
      title: 'Exam identity',
      desc: 'Stable exam code, conducting body, and region. Codes stay permanent across syllabus revisions and annual notifications.',
      fields: [
        ['Exam name', 'name'],
        ['Stable short code', 'code'],
        ['Conducting body', 'body'],
        ['Jurisdiction / region', 'region'],
      ] as [string, keyof typeof form][],
    },
    {
      title: 'Syllabus version',
      desc: 'Modules map to a dated syllabus version rather than a single mutable tree. Old sittings stay intact when notifications change.',
      fields: [
        ['Syllabus version label', 'syllabusLabel'],
        ['Effective date', 'effectiveFrom'],
      ] as [string, keyof typeof form][],
      rows: [
        { a: 'General Awareness', b: 'Polity, History, Geography, Science', c: '25 Qs', head: false },
        { a: 'Quantitative Aptitude', b: 'Arithmetic, Algebra, Geometry', c: '25 Qs', head: false },
        { a: 'English Comprehension', b: 'Grammar, Vocabulary, Reading', c: '25 Qs', head: false },
        { a: 'General Intelligence', b: 'Verbal & Non-verbal Reasoning', c: '25 Qs', head: false },
      ],
    },
    {
      title: 'Paper patterns',
      desc: 'Define one or more papers for this sitting (timing and question counts). Registered PDFs attach to these patterns without copying questions.',
      fields: [] as [string, keyof typeof form][],
      isPapersStep: true,
    },
    {
      title: 'Scoring scheme',
      desc: 'Marks per correct, wrong, and unattempted response. Changes apply to new attempts; completed mocks keep their original scheme.',
      fields: [
        ['Correct answer marks', 'correctMarks'],
        ['Negative marking (wrong)', 'negativeMarks'],
        ['Unattempted marks', 'unattemptedMarks'],
      ] as [string, keyof typeof form][],
    },
    {
      title: 'Review & create',
      desc: 'Confirm the rows that will be registered. Existing questions in matching subjects become eligible immediately through classification.',
      fields: [] as [string, keyof typeof form][],
      rows: [
        { a: 'Exam record', b: form.name, c: form.code, head: false },
        { a: 'Conducting body', b: form.body, c: form.region, head: false },
        { a: 'Syllabus version', b: form.syllabusLabel, c: form.effectiveFrom, head: false },
        ...papers.map((p, i) => ({
          a: `Paper ${i + 1}`,
          b: p.title,
          c: `${p.totalQuestions} Qs · ${p.durationMins} min`,
          head: false,
        })),
        {
          a: 'Scoring scheme',
          b: `Correct ${form.correctMarks} · Wrong ${form.negativeMarks}`,
          c: 'Version 1',
          head: false,
        },
      ],
    },
  ][step]

  const creates = [
    ['Exam row', form.code || '—'],
    ['SyllabusVersion', form.syllabusLabel.slice(0, 22) || 'v1'],
    ['PaperPatterns', `${papers.length} paper${papers.length === 1 ? '' : 's'}`],
    ['ScoringScheme', `${form.correctMarks} / ${form.negativeMarks}`],
    ['Starter module draft', 'Draft v1'],
    ['Schema migrations', '0'],
  ]

  return (
    <section className="cc-addexam-wrap">
      <div className="cc-addexam-main">
        <div className="cc-stepper">
          {STEPS.map((label, i) => {
            const active = i === step
            const passed = i < step || done
            return (
              <button
                key={label}
                type="button"
                onClick={() => {
                  setDone(false)
                  setStep(i)
                }}
                className={`cc-step${active ? ' is-active' : passed ? ' is-done' : ''}`}
              >
                {i + 1}. {label}
              </button>
            )
          })}
        </div>

        <div className="cc-card-panel">
          <h2 className="cc-card-serif-h2">{stepMeta.title}</h2>
          <p className="cc-card-desc">{stepMeta.desc}</p>

          {done ? (
            <div className="cc-alert is-ok mt-2">
              <strong>Exam blueprint ready: {form.name}</strong>
              {saveNote && <p className="mt-1 font-mono text-xs">{saveNote}</p>}
              <p className="mt-1">
                Configuration drafted cleanly as data rows. Open{' '}
                <Link to="/admin/bank?tab=exams" className="underline font-bold">
                  Papers &amp; exams
                </Link>{' '}
                or{' '}
                <Link to="/admin/bank?tab=organization" className="underline font-bold">
                  Modules &amp; schemes
                </Link>{' '}
                to bind papers and publish the first module version.
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-3">
                {stepMeta.fields.map(([label, key]) => (
                  <label key={key} className="cc-wizard-field">
                    <span>{label}</span>
                    <input value={form[key]} onChange={(e) => setField(key, e.target.value)} />
                  </label>
                ))}
                {'isPapersStep' in stepMeta && stepMeta.isPapersStep && (
                  <div className="flex flex-col gap-3">
                    {papers.map((p, idx) => (
                      <div key={idx} className="rounded-lg border border-[#E2D9C5] bg-[#FBF7EE] p-3">
                        <div className="mb-2 flex items-center justify-between">
                          <strong className="text-xs font-extrabold">Paper {idx + 1}</strong>
                          {papers.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setPapers((prev) => prev.filter((_, i) => i !== idx))}
                              className="text-xs font-semibold text-[#99291A]"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                        <div className="grid gap-2 sm:grid-cols-3">
                          <label className="cc-wizard-field sm:col-span-3">
                            <span>Paper title</span>
                            <input
                              value={p.title}
                              onChange={(e) =>
                                setPapers((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, title: e.target.value } : row,
                                  ),
                                )
                              }
                            />
                          </label>
                          <label className="cc-wizard-field">
                            <span>Questions</span>
                            <input
                              value={p.totalQuestions}
                              onChange={(e) =>
                                setPapers((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, totalQuestions: e.target.value } : row,
                                  ),
                                )
                              }
                            />
                          </label>
                          <label className="cc-wizard-field">
                            <span>Duration (min)</span>
                            <input
                              value={p.durationMins}
                              onChange={(e) =>
                                setPapers((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, durationMins: e.target.value } : row,
                                  ),
                                )
                              }
                            />
                          </label>
                        </div>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setPapers((prev) => [
                          ...prev,
                          {
                            title: `Paper ${prev.length + 1}`,
                            durationMins: '120',
                            totalQuestions: '100',
                          },
                        ])
                      }
                      className="cc-outline-btn self-start"
                    >
                      + Add paper
                    </button>
                  </div>
                )}
              </div>

              {stepMeta.rows && (
                <div className="cc-mini-table mt-2">
                  {stepMeta.rows.map((r, i) => (
                    <div key={i} className="cc-mini-table-row">
                      <span className="font-semibold">{r.a}</span>
                      <span className="cc-cell-muted">{r.b}</span>
                      <span className="cc-mono-cell text-right">{r.c}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="mt-3 flex justify-end gap-2">
                {step > 0 && (
                  <button type="button" onClick={() => setStep((s) => s - 1)} className="cc-outline-btn">
                    Back
                  </button>
                )}
                <button
                  type="button"
                  disabled={saving}
                  onClick={async () => {
                    if (step < STEPS.length - 1) {
                      setStep((s) => s + 1)
                      return
                    }
                    setSaving(true)
                    setSaveNote('')
                    try {
                      const res = await reviewRequest<{ code: string; version: number }>(
                        '/admin/cc/exams',
                        {
                          code: form.code.trim().toLowerCase(),
                          name: form.name.trim(),
                          body: form.body.trim(),
                          region: form.region.trim(),
                          syllabus_label: form.syllabusLabel.trim(),
                          effective_from: form.effectiveFrom || null,
                          paper_pattern: {
                            papers: papers.map((p, idx) => ({
                              ord: idx + 1,
                              title: p.title,
                              duration_minutes: Number(p.durationMins) || 120,
                              total_questions: Number(p.totalQuestions) || 100,
                            })),
                          },
                          scoring_scheme: {
                            correct: form.correctMarks,
                            negative: form.negativeMarks,
                            unattempted: form.unattemptedMarks,
                          },
                          status: 'draft',
                        },
                      )
                      setSaveNote(`Saved to PostgreSQL as ${res.code} (v${res.version}).`)
                    } catch {
                      setSaveNote('Blueprint prepared locally (deploy migration 0146 to persist to PostgreSQL).')
                    } finally {
                      setSaving(false)
                      setDone(true)
                    }
                  }}
                  className="cc-primary-btn"
                >
                  {saving
                    ? 'Saving…'
                    : step < STEPS.length - 1
                      ? 'Continue'
                      : 'Create exam configuration'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      <aside className="cc-addexam-rail">
        <div className="cc-rail-card-title mb-2">What this creates</div>
        {creates.map(([k, v]) => (
          <div key={k} className="cc-kv-row">
            <span>{k}</span>
            <span className="cc-mono-ok">{v}</span>
          </div>
        ))}
        <div className="cc-green-note mt-3">
          <b>No schema change, no deploy.</b> Exams, syllabus versions, paper patterns and scoring
          schemes are rows. Existing questions join through classification and paper appearances —
          nothing is copied.
        </div>
        <div className="mt-3 flex flex-col gap-1.5 text-xs">
          <Link to="/admin/bank?tab=exams" className="cc-link-inline">
            Open live Papers &amp; exams inventory →
          </Link>
          <Link to="/admin/bank?tab=organization" className="cc-link-inline">
            Open live Modules &amp; schemes →
          </Link>
        </div>
        {savedList.length > 0 && (
          <div className="mt-3 border-t border-[#EFE8D9] pt-2.5">
            <div className="cc-mono-eyebrow mb-1">Saved exam blueprints</div>
            {savedList.slice(0, 6).map((b) => (
              <div key={b.code} className="cc-kv-row">
                <span className="truncate font-semibold">{b.name}</span>
                <span className="cc-mono-cell">
                  {b.status} v{b.version}
                </span>
              </div>
            ))}
          </div>
        )}
      </aside>
    </section>
  )
}
