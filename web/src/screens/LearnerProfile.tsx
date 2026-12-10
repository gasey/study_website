import '../styles/finna-profile.css'
import { useEffect, useState } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { ApiError, getLearnerCard, type LearnerCard } from '../lib/api'
import { reviewRequest } from '../lib/review'
import { UserAvatar } from '../components/AvatarArt'

/** Someone else's profile (design_handoff_finna_redesign → Finna Profile,
 *  `/profile/:user`). Everything comes from GET /creators/:id, which already
 *  applies the learner's switches: hidden exams arrive empty, progress and
 *  garden arrive null unless they opted in. `PublicTabs` is also the owner's
 *  "Public view", so both always render the same thing. */

type PubTab = 'posts' | 'exams' | 'progress'
interface PostItem { id: number; body: string | null; helpful: number; reply_count?: number; created_at: string }
interface AnswerItem { id: number; body: string; accepted: boolean; helpful: number; created_at: string; thread_id: number; thread_title: string; intent: string | null; room_id: string; room_title: string }
type Activity = { kind: 'post'; at: string; post: PostItem } | { kind: 'answer'; at: string; answer: AnswerItem }

const when = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
const STAGE: Record<string, string> = { seed: 'Seed', sprout: 'Sprout', growing: 'Growing', blooming: 'Blooming' }

export default function LearnerProfile() {
  const { section: uid = '' } = useParams()
  const [card, setCard] = useState<LearnerCard | null>(null)
  const [missing, setMissing] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    setCard(null)
    setMissing(false)
    setError('')
    getLearnerCard(uid)
      .then((c) => live && setCard(c))
      .catch((e) => {
        if (!live) return
        if (e instanceof ApiError && e.status === 404) setMissing(true)
        else setError((e as Error).message)
      })
    return () => { live = false }
  }, [uid])

  async function follow() {
    if (!card || busy) return
    setBusy(true)
    try {
      await reviewRequest('/creators/' + encodeURIComponent(card.id) + '/follow', { enabled: !card.following })
      setCard({ ...card, following: !card.following, followers: card.followers + (card.following ? -1 : 1) })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (card?.is_self) return <Navigate to="/profile?as=public" replace />
  if (missing) {
    return (
      <main className="fpro">
        <div className="fpro-wrap">
          <section className="fpro-card fpro-stack">
            <h2>This profile is not available</h2>
            <p className="fpro-muted">The learner keeps their profile private, or it does not exist.</p>
            <Link to="/community" className="fpro-link">Back to Community →</Link>
          </section>
        </div>
      </main>
    )
  }
  if (!card) return <main className="fpro"><div className="fpro-wrap">{error ? <p className="fpro-empty">{error}</p> : <div className="fpro-skel" />}</div></main>

  const main = card.target_exams.find((e) => e.is_primary)
  const line = ['@' + card.handle, main?.title, 'LV ' + card.level + ' · ' + card.scholar_title].filter(Boolean).join(' · ')
  return (
    <main className="fpro">
      <div className="fpro-band">
        <div className="fpro-band-in">
          <div className="fpro-head">
            <span className="fpro-avatar"><UserAvatar look={card.avatar} initials={card.handle.slice(0, 2).toUpperCase()} size={84} /></span>
            <div className="fpro-id">
              <h1>{card.handle}</h1>
              <span className="fpro-muted">{line}</span>
              {card.bio && <p className="fpro-bio">{card.bio}</p>}
              <div className="fpro-counts">
                <span><b>{card.followers.toLocaleString('en-IN')}</b> followers</span>
                <span><b>{card.community.accepted_answers}</b> accepted answers</span>
                <span><b>{card.community.helpful_count}</b> helpful votes</span>
              </div>
            </div>
            <div className="fpro-actions">
              <button type="button" className={'fpro-btn' + (card.following ? ' is-soft' : '')} disabled={busy} onClick={() => void follow()} aria-pressed={card.following}>
                {card.following ? 'Following' : '+ Follow'}
              </button>
              <Link to={'/creators/' + encodeURIComponent(card.id)} className="fpro-btn is-ghost" aria-label="More: block or report">⋯</Link>
            </div>
          </div>
        </div>
      </div>
      <div className="fpro-wrap">
        {error && <p role="alert" className="fpro-error">{error}</p>}
        <PublicTabs card={card} />
      </div>
    </main>
  )
}

/** The public tabs: Posts & answers · Exams (with Garden) · Progress (opt-in). */
export function PublicTabs({ card }: { card: LearnerCard }) {
  const tabs: [PubTab, string][] = [['posts', 'Posts & answers'], ['exams', 'Exams']]
  if (card.public_progress) tabs.push(['progress', 'Progress'])
  const [tab, setTab] = useState<PubTab>('posts')
  const shown = tabs.some(([t]) => t === tab) ? tab : 'posts'
  return (
    <>
      <nav role="tablist" aria-label="Profile sections" className="fpro-chips">
        {tabs.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={shown === id} className={'fpro-pill' + (shown === id ? ' is-on' : '')} onClick={() => setTab(id)}>{label}</button>
        ))}
      </nav>
      {shown === 'posts' ? <PublicActivity uid={card.id} hidden={!card.is_self && !card.visibility.show_posts} />
        : shown === 'exams' ? <PublicExams card={card} />
        : <PublicProgress rows={card.public_progress || []} />}
    </>
  )
}

function PublicActivity({ uid, hidden }: { uid: string; hidden: boolean }) {
  const [items, setItems] = useState<Activity[] | null>(null)
  const [filter, setFilter] = useState<'all' | 'post' | 'answer'>('all')
  useEffect(() => {
    if (hidden) return
    let live = true
    const base = '/creators/' + encodeURIComponent(uid) + '/activity?limit=20&tab='
    Promise.all([
      reviewRequest<{ items: PostItem[] }>(base + 'posts').catch(() => ({ items: [] as PostItem[] })),
      reviewRequest<{ items: AnswerItem[] }>(base + 'answers').catch(() => ({ items: [] as AnswerItem[] })),
    ]).then(([p, a]) => {
      if (!live) return
      const all: Activity[] = [
        ...p.items.map((post) => ({ kind: 'post' as const, at: post.created_at, post })),
        ...a.items.map((answer) => ({ kind: 'answer' as const, at: answer.created_at, answer })),
      ]
      setItems(all.sort((x, y) => y.at.localeCompare(x.at)))
    })
    return () => { live = false }
  }, [uid, hidden])
  if (hidden) return <p className="fpro-empty">This learner keeps their posts and answers off their profile.</p>
  if (!items) return <div className="fpro-skel" />
  const list = items.filter((i) => filter === 'all' || i.kind === filter)
  return (
    <div className="fpro-stack">
      <div className="fpro-chips" role="group" aria-label="Filter">
        {([['all', 'All'], ['post', 'Posts & doubts'], ['answer', 'Answers']] as const).map(([id, label]) => (
          <button key={id} type="button" className={'fpro-pill' + (filter === id ? ' is-on' : '')} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>
        ))}
      </div>
      {!list.length ? <p className="fpro-empty">Nothing here yet.</p> : list.map((i) => i.kind === 'post' ? (
        <Link key={'p' + i.post.id} to={'/community?thread=' + i.post.id} className="fpro-card fpro-act">
          <span className="fpro-act-meta"><span className="fpro-tag">Post</span>{when(i.at)}</span>
          <span className="fpro-act-body">{(i.post.body || '').split('\n')[0].slice(0, 160)}</span>
          <span className="fpro-muted is-sm">▲ {i.post.helpful} helpful</span>
        </Link>
      ) : (
        <Link key={'a' + i.answer.id} to={'/community?thread=' + i.answer.thread_id} className="fpro-card fpro-act">
          <span className="fpro-act-meta"><span className="fpro-tag is-answer">Answer</span>{i.answer.room_title} · {when(i.at)}{i.answer.accepted && <b className="fpro-accepted">✓ Accepted</b>}</span>
          <strong>Re: {i.answer.thread_title}</strong>
          <span className="fpro-act-body">{i.answer.body.slice(0, 200)}</span>
          <span className="fpro-muted is-sm">▲ {i.answer.helpful} helpful</span>
        </Link>
      ))}
    </div>
  )
}

function PublicExams({ card }: { card: LearnerCard }) {
  const hidden = !card.is_self && !card.visibility.show_exams
  return (
    <div className="fpro-grid">
      <section className="fpro-card fpro-stack">
        <h2>Exams</h2>
        {hidden ? <p className="fpro-muted">This learner keeps their exams private.</p>
          : !card.target_exams.length ? <p className="fpro-muted">No saved exams.</p>
          : card.target_exams.map((e) => (
            <div key={e.id} className="fpro-exam">
              <Link to={'/exams/' + encodeURIComponent(e.id)} className="fpro-exam-name">{e.title}</Link>
              {e.is_primary && <span className="fpro-main-tag">● Main exam</span>}
              <Link to={'/community?room=' + encodeURIComponent(e.id)} className="fpro-text-btn">Room →</Link>
            </div>
          ))}
      </section>
      {card.garden && (
        <section className="fpro-card fpro-garden is-static">
          <span className="fpro-kicker is-leaf">Finna Garden</span>
          <span className="fpro-garden-plants" aria-hidden="true">
            {card.garden.plants.map((p) => {
              const i = ['seed', 'sprout', 'growing', 'blooming'].indexOf(p.stage)
              return <i key={p.label} style={{ height: Math.round([14, 28, 44, 56][i] * (p.wilting ? 0.6 : 1)), background: p.wilting ? '#C9A86A' : i >= 2 ? '#0F7A57' : i === 1 ? '#7CCBA5' : '#D6DBE8' }} />
            })}
          </span>
          <div className="fpro-stack is-tight">
            {card.garden.plants.map((p) => (
              <span key={p.label} className="fpro-garden-row"><span>{p.label}</span><span>{p.wilting ? 'Wilting' : STAGE[p.stage]}</span></span>
            ))}
          </div>
          <span className="fpro-muted is-sm">Plant stages only. Scores stay private.</span>
        </section>
      )}
    </div>
  )
}

function PublicProgress({ rows }: { rows: NonNullable<LearnerCard['public_progress']> }) {
  if (!rows.length) return <p className="fpro-empty">No checked answers yet.</p>
  return (
    <section className="fpro-card is-table">
      {rows.map((r) => (
        <div key={r.subject_id} className="fpro-prog">
          <span className="fpro-strong">{r.label}</span>
          <span className="fpro-acc"><i><b style={{ width: (r.accuracy ?? 0) + '%' }} /></i>{r.accuracy ?? 0}%</span>
          <span className="fpro-mono">{r.answered.toLocaleString('en-IN')}</span>
          <span />
        </div>
      ))}
      <p className="fpro-muted is-sm fpro-pad">Accuracy on questions with an official or verified answer.</p>
    </section>
  )
}
