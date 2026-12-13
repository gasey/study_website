import '../styles/finna-garden.css'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ApiError, getExamBookmarks, getGarden, getLearnerCard, saveProfileVisibility, startSectionReview, type Garden as GardenData, type GardenSection } from '../lib/api'
import { reviewRequest } from '../lib/review'
import { GARDEN_EXAMS, gardenExamFor } from '../lib/examModule'

/** Finna Garden (design_handoff_finna_redesign → "Finna Garden"). Each exam
 *  section is a plant. Everything shown is read from /api/me/garden, a
 *  projection of verified-key mastery and the spaced-review queue; nothing is
 *  stored for the garden itself. "Water" starts a review of due questions. */

const STAGE_LABEL: Record<GardenSection['stage'], string> = {
  seed: 'Seed', sprout: 'Sprout', growing: 'Growing', blooming: 'Blooming',
}
const STAGE_INDEX: Record<GardenSection['stage'], number> = { seed: 0, sprout: 1, growing: 2, blooming: 3 }
const LEAF_HEIGHTS = [26, 46, 70, 92]
const RULES: [string, string][] = [
  ['Seed', 'Start answering this section.'],
  ['Sprout', '25% mastery.'],
  ['Growing', '50% mastery.'],
  ['Blooming', '80% mastery and revised on time.'],
]

function Plant({ plot }: { plot: GardenSection }) {
  const st = STAGE_INDEX[plot.stage]
  return (
    <div className="fgd-soil" aria-hidden="true">
      {LEAF_HEIGHTS.map((h, i) => (
        <span
          key={i}
          className={'fgd-leaf' + (i > st ? ' is-empty' : i === st ? ' is-current' : '')}
          style={{ height: i <= st ? Math.round(h * (plot.wilting ? 0.7 : 1)) : 8 }}
        />
      ))}
      <span className="fgd-stage">{plot.wilting ? 'Wilting' : STAGE_LABEL[plot.stage]}</span>
    </div>
  )
}

function note(plot: GardenSection) {
  if (plot.wilting) return { text: `Not practised for ${plot.idle_days} days`, tone: 'is-wilt' }
  if (plot.idle_days === null) return { text: 'Not started yet', tone: '' }
  if (plot.due) return { text: `${plot.due} question${plot.due === 1 ? '' : 's'} due for revision`, tone: '' }
  return { text: 'Watered · nothing due', tone: 'is-ok' }
}

export default function Garden() {
  const [params, setParams] = useSearchParams()
  const nav = useNavigate()
  const [primary, setPrimary] = useState<string | null>(null)
  const [data, setData] = useState<GardenData | null>(null)
  const [error, setError] = useState('')
  const [needsAccount, setNeedsAccount] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [showGarden, setShowGarden] = useState<boolean | null>(null)
  const [shareBusy, setShareBusy] = useState(false)
  const keys = useRef(new Map<string, string>())

  const examId = GARDEN_EXAMS.some((e) => e.id === params.get('exam')) ? params.get('exam')! : gardenExamFor(primary)
  const exam = GARDEN_EXAMS.find((e) => e.id === examId) || GARDEN_EXAMS[0]
  const subjects = exam.sections.map((s) => s.gardenId)
  const subjectKey = subjects.join(',')

  useEffect(() => {
    let live = true
    getExamBookmarks().then((b) => { if (live) setPrimary(b.primary_collection_id) }).catch(() => {})
    reviewRequest<{ id: string }>('/creators/settings')
      .then((c) => getLearnerCard(c.id))
      .then((card) => { if (live) setShowGarden(Boolean(card.visibility?.show_garden)) })
      .catch(() => {})
    return () => { live = false }
  }, [])

  useEffect(() => {
    let live = true
    setData(null)
    setError('')
    setNeedsAccount(false)
    getGarden(subjectKey.split(','))
      .then((g) => { if (live) setData(g) })
      .catch((e) => {
        if (!live) return
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) setNeedsAccount(true)
        else setError((e as Error).message)
      })
    return () => { live = false }
  }, [subjectKey])

  async function water(ids: string[], token: string) {
    if (busy) return
    setBusy(token)
    setError('')
    // One request key per target, so a double click replays the same session.
    const sig = ids.join(',')
    if (!keys.current.has(sig)) keys.current.set(sig, crypto.randomUUID())
    try {
      const s = await startSectionReview(keys.current.get(sig)!, ids)
      nav('/revise?' + new URLSearchParams({ session: s.id, exam_scope: 'all' }))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  async function toggleShareGarden() {
    if (shareBusy || showGarden === null) return
    const next = !showGarden
    setShareBusy(true)
    setShowGarden(next)
    setError('')
    try {
      const updated = await saveProfileVisibility({ show_garden: next })
      setShowGarden(updated.show_garden)
    } catch (e) {
      setShowGarden(!next)
      setError((e as Error).message)
    } finally {
      setShareBusy(false)
    }
  }

  // Name each plant as the exam's syllabus does, not by the registry label.
  const plots = (data?.sections || []).map((p) => ({
    ...p, name: exam.sections.find((s) => s.gardenId === p.subject_id)?.name || p.label,
  }))
  const dueTotal = plots.reduce((n, p) => n + p.due, 0)
  const thirsty = plots.filter((p) => p.due)

  return (
    <div data-screen="garden" className="fgd">
      <main className="fgd-wrap">
        <div className="fgd-head">
          <div className="fgd-title">
            <span className="fgd-eyebrow">Finna Garden · {exam.label}</span>
            <h1>Each section is a plant. Practice grows it.</h1>
            <p>Right answers help a plant grow. Revising questions that are due waters it. A section you leave for 7 days starts to wilt.</p>
          </div>
          <div className="fgd-seg" role="group" aria-label="Exam">
            {GARDEN_EXAMS.map((e) => (
              <button
                key={e.id}
                type="button"
                aria-pressed={e.id === exam.id}
                className={e.id === exam.id ? 'is-on' : ''}
                onClick={() => setParams((old) => { const p = new URLSearchParams(old); p.set('exam', e.id); return p }, { replace: true })}
              >{e.label}</button>
            ))}
          </div>
        </div>

        {error && <p role="alert" className="fgd-error">{error}</p>}

        {needsAccount ? (
          <section className="fgd-card fgd-empty">
            <h2>Your garden grows with an account</h2>
            <p>Plants are grown from your answers and revision queue, which are kept only for signed-in learners.</p>
            <div className="fgd-actions">
              <Link to="/join?next=%2Fgarden" className="fgd-btn is-water">Create account</Link>
              <Link to="/login?next=%2Fgarden" className="fgd-btn">Sign in</Link>
            </div>
          </section>
        ) : (
          <div className="fgd-body">
            <section className="fgd-plots" aria-label="Sections" aria-busy={!data && !error}>
              {!data && !error && exam.sections.map((s) => <div key={s.code} className="fgd-plot is-loading" />)}
              {plots.map((p) => {
                const n = note(p)
                return (
                  <article key={p.subject_id} className={'fgd-plot' + (p.wilting ? ' is-wilting' : '')}>
                    <Plant plot={p} />
                    <div className="fgd-plot-text">
                      <h2>{p.name}</h2>
                      <span className={'fgd-note ' + n.tone}>{n.text}</span>
                    </div>
                    <div className="fgd-meter" title={`${p.topics_touched} of ${p.topics} topics started`}>
                      <span className="fgd-bar"><span style={{ width: p.mastery_pct + '%' }} /></span>
                      <span className="fgd-pct">{p.mastery_pct}%</span>
                    </div>
                    {p.due ? (
                      <button type="button" className="fgd-btn is-water" disabled={!!busy} onClick={() => water([p.subject_id], p.subject_id)}>
                        {busy === p.subject_id ? 'Starting…' : `Water · ${p.due} question${p.due === 1 ? '' : 's'}`}
                      </button>
                    ) : (
                      <Link className="fgd-btn" to={`/exams/${exam.id}?view=practice`}>Practise to grow</Link>
                    )}
                  </article>
                )
              })}
            </section>

            <aside className="fgd-side">
              <section className="fgd-card">
                <span className="fgd-kicker">Today</span>
                <span className="fgd-big">
                  {data ? (dueTotal ? `${dueTotal} question${dueTotal === 1 ? '' : 's'} need water` : 'Nothing needs water') : '…'}
                </span>
                {thirsty.map((p) => (
                  <div key={p.subject_id} className="fgd-due-row">
                    <span>{p.name}</span>
                    <b className={p.wilting ? 'is-wilt' : ''}>{p.due} due</b>
                  </div>
                ))}
                {dueTotal > 0 && (
                  <button type="button" className="fgd-btn is-water is-big" disabled={!!busy} onClick={() => water(thirsty.map((p) => p.subject_id), 'all')}>
                    {busy === 'all' ? 'Starting…' : `Water everything · ~${Math.max(1, Math.round(Math.min(dueTotal, 20) * 0.75))} min`}
                  </button>
                )}
                {dueTotal > 20 && <span className="fgd-muted">A review holds up to 20 questions; start another to finish.</span>}
              </section>

              <section className="fgd-card">
                <span className="fgd-kicker">How plants grow</span>
                {RULES.map(([name, rule]) => (
                  <div key={name} className="fgd-rule"><span>{name}</span><span>{rule}</span></div>
                ))}
                <div className="fgd-rule is-wilt"><span>Wilting</span><span>No practice for 7 days. Growth is kept; water to revive.</span></div>
                <p className="fgd-muted">
                  Growth counts every topic in the section: a topic you have mastered counts in full, and topics you have not started count as zero.
                  Only answers checked against an official or verified key count. A section is shared by every exam that has it.
                </p>
              </section>

              {showGarden !== null && (
                <section className="fgd-card fgd-share">
                  <span className="fgd-share-copy">
                    <b>Show garden on my profile</b>
                    <span>Others see plant stages only, not scores.</span>
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={showGarden}
                    aria-label="Show garden on my profile"
                    disabled={shareBusy}
                    className={'fgd-switch' + (showGarden ? ' is-on' : '')}
                    onClick={() => void toggleShareGarden()}
                  >
                    <span />
                  </button>
                </section>
              )}
            </aside>
          </div>
        )}
      </main>
    </div>
  )
}
