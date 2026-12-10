import '../styles/finna-profile.css'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import {
  getExamBookmarks,
  getGarden,
  getProfile,
  getProgress,
  listCollections,
  listMocks,
  logoutAccount,
  removeExamBookmark,
  setPrimaryExam,
  updateProfile,
  type Collection,
  type GardenSection,
  type MockSummary,
  type PrivateProfile,
  type Progress,
  saveProfileVisibility,
  type LearnerCard,
  type ProfileVisibility,
} from '../lib/api'
import type { AvatarLook } from '../lib/avatar'
import { reviewRequest } from '../lib/review'
import { examCard } from '../lib/examBoard'
import { GARDEN_EXAMS, gardenExamFor } from '../lib/examModule'
import { removeLocalTrackedExam, setLocalTrackedExams } from '../lib/trackedExams'
import { useVaultState, removeBankQuestionFromVault, deleteVaultItem } from '../lib/vault'
import { UserAvatar } from '../components/AvatarArt'
import { PublicTabs } from './LearnerProfile'
import { Avatar } from '../components/ui'
import AccountTools from '../components/AccountTools'
import ReviewDigestPreference from '../components/ReviewDigestPreference'
import ReferralPanel from '../components/ReferralPanel'
import IdentityEditor from '../components/IdentityEditor'
import MasteryMap from '../components/MasteryMap'

/** Profile (design_handoff_finna_redesign → "Finna Profile"). Own profile only;
 *  other learners keep /creators/:id. Data comes from existing endpoints plus
 *  /community/answers/mine (Community v3). */

type Tab = 'overview' | 'progress' | 'mocks' | 'saved' | 'posts' | 'board' | 'settings'
const TABS: [Tab, string][] = [
  ['overview', 'Overview'],
  ['progress', 'Progress'],
  ['mocks', 'Mock history'],
  ['saved', 'Saved questions'],
  ['posts', 'Posts & answers'],
  ['board', 'Leaderboard'],
  ['settings', 'Settings'],
]

interface Wallet {
  lifetime_xp: number
  weekly_xp: number
  level: number
  title: string
  level_floor_xp: number
  next_level_xp: number
  current_streak_days: number
  public: boolean
}
interface CreatorSettings extends ProfileVisibility { id: string; handle: string; public: boolean; bio: string; bio_version: number; following: unknown[] }
const VIS_ROWS: [keyof ProfileVisibility, string, string][] = [
  ['show_exams', 'Show my exams', 'Others see which exam rooms you are in, and you appear on room leaderboards.'],
  ['show_posts', 'Show my posts & answers', 'Your public room posts and answers appear on your profile.'],
  ['show_progress', 'Show my progress', 'Section accuracy on checked answers. Off by default.'],
  ['show_garden', 'Show garden on my profile', 'Others see plant stages only, not scores.'],
]
type PublicCard = LearnerCard
interface StandRow { handle: string; rank: number; xp?: number; avatar?: AvatarLook | null; user_id?: string | null; profile_public?: boolean }
interface Board { scope?: { kind: string; room?: string }; top?: StandRow[]; items?: StandRow[]; nearby?: StandRow[]; placement?: { rank: number; xp?: number; public: boolean } | null; league?: { name: string } }
interface MyThread { id: number; intent: string; body: string | null; room_title: string | null; group_name: string | null; created_at: string; helpful: number; answers?: number; answered?: boolean; needs_approval: boolean }
interface MyAnswer { id: number; body: string; accepted: boolean; created_at: string; thread_id: number; thread_title: string; room_title: string | null; group_name: string | null; helpful: number; needs_approval: boolean }

const IST_DAY = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
const when = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })

export default function FinnaProfile() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const tab = (TABS.find(([id]) => id === params.get('tab'))?.[0] || 'overview') as Tab
  const as = params.get('as') === 'public' ? 'public' : 'me'
  const [profile, setProfile] = useState<PrivateProfile | null>(null)
  const [error, setError] = useState('')
  const [wallet, setWallet] = useState<Wallet | null>(null)
  const [creator, setCreator] = useState<CreatorSettings | null>(null)
  const [card, setCard] = useState<PublicCard | null>(null)
  const [accepted, setAccepted] = useState<number | null>(null)
  const [reload, setReload] = useState(0)

  // Older links pointed at sections of the previous profile page.
  const { hash } = useLocation()
  useEffect(() => {
    const legacy = hash === '#account-tools-title' ? 'settings' : hash === '#mastery' ? 'progress' : null
    if (legacy) setParams({ tab: legacy }, { replace: true })
  }, [hash, setParams])

  useEffect(() => {
    let live = true
    setError('')
    getProfile()
      .then((p) => live && setProfile(p))
      .catch((e) => live && setError((e as Error).message || 'Could not load your profile.'))
    reviewRequest<Wallet>('/rewards/me').then((w) => live && setWallet(w)).catch(() => live && setWallet(null))
    reviewRequest<CreatorSettings>('/creators/settings')
      .then((c) => {
        if (!live) return
        setCreator(c)
        return reviewRequest<PublicCard>('/creators/' + encodeURIComponent(c.id)).then((r) => live && setCard(r))
      })
      .catch(() => {})
    reviewRequest<{ accepted_total: number }>('/community/answers/mine?limit=1')
      .then((r) => live && setAccepted(r.accepted_total))
      .catch(() => live && setAccepted(null))
    const again = () => setReload((n) => n + 1)
    window.addEventListener('ism-auth-change', again)
    return () => {
      live = false
      window.removeEventListener('ism-auth-change', again)
    }
  }, [reload])

  const go = (next: Partial<{ tab: Tab; as: string }>) => {
    const q = new URLSearchParams(params)
    for (const [k, v] of Object.entries(next)) {
      if (!v || (k === 'tab' && v === 'overview') || (k === 'as' && v === 'me')) q.delete(k)
      else q.set(k, v)
    }
    setParams(q)
  }

  if (error && !profile) {
    return (
      <main className="fpro">
        <div className="fpro-wrap"><p className="fpro-empty">{error}</p></div>
      </main>
    )
  }
  if (!profile) return <main className="fpro"><div className="fpro-wrap"><div className="fpro-skel" /></div></main>

  const isAccount = profile.account_type === 'account'
  const name = profile.name || profile.handle
  const following = creator?.following.length ?? 0
  const line = ['@' + profile.handle, card?.target_exams.find((e) => e.is_primary)?.title, 'joined ' + new Date(profile.created_at).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })]
    .filter(Boolean)
    .join(' · ')

  return (
    <main className="fpro">
      <div className="fpro-band">
        <div className="fpro-band-in">
          <div className="fpro-head">
            <Link to="/profile/avatar" className="fpro-avatar" aria-label="Change your avatar">
              <UserAvatar look={profile.avatar} initials={name.slice(0, 2).toUpperCase()} size={84} />
            </Link>
            <div className="fpro-id">
              <h1>{name}</h1>
              <span className="fpro-muted">{line}</span>
              {as === 'public' && card?.bio && <p className="fpro-bio">{card.bio}</p>}
              <div className="fpro-counts">
                <span><b>{card ? card.followers.toLocaleString('en-IN') : '–'}</b> followers</span>
                <span><b>{creator ? following.toLocaleString('en-IN') : '–'}</b> following</span>
                <span><b>{accepted ?? '–'}</b> accepted answers</span>
              </div>
            </div>
            {isAccount && (
              <div className="fpro-viewas">
                <div role="tablist" aria-label="View profile as" className="fpro-seg">
                  <button type="button" role="tab" aria-selected={as === 'me'} className={as === 'me' ? 'is-on' : ''} onClick={() => go({ as: 'me' })}>You</button>
                  <button type="button" role="tab" aria-selected={as === 'public'} className={as === 'public' ? 'is-on' : ''} onClick={() => go({ as: 'public' })}>Public view</button>
                </div>
                <span className="fpro-muted is-sm">{as === 'me' ? 'Only you can see these tabs.' : 'This is what other learners see.'}</span>
              </div>
            )}
          </div>
          {as === 'me' && (
            <nav role="tablist" aria-label="Profile sections" className="fpro-tabs">
              {TABS.map(([id, label]) => (
                <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'is-on' : ''} onClick={() => go({ tab: id })}>{label}</button>
              ))}
            </nav>
          )}
        </div>
      </div>

      <div className="fpro-wrap">
        {!isAccount && (
          <div className="fpro-card fpro-note">
            <span>You are studying without an account. Create one to keep your progress on every device and to post in Community.</span>
            <Link to="/join?next=%2Fprofile" className="fpro-btn">Create account</Link>
          </div>
        )}
        {as === 'public' ? (
          <PublicView card={card} creator={creator} />
        ) : tab === 'overview' ? (
          <Overview profile={profile} wallet={wallet} openBoard={() => go({ tab: 'board' })} />
        ) : tab === 'progress' ? (
          <ProgressTab />
        ) : tab === 'mocks' ? (
          <MocksTab />
        ) : tab === 'saved' ? (
          <SavedTab />
        ) : tab === 'posts' ? (
          <PostsTab />
        ) : tab === 'board' ? (
          <BoardTab wallet={wallet} onChanged={() => setReload((n) => n + 1)} />
        ) : (
          <SettingsTab profile={profile} creator={creator} onSaved={(p) => setProfile(p)} onCreator={() => setReload((n) => n + 1)} signOut={() => void logoutAccount().then(() => { window.dispatchEvent(new Event('ism-auth-change')); navigate('/') })} />
        )}
      </div>
    </main>
  )
}

/* ---------------- Overview ---------------- */

function useMyExams() {
  const [ids, setIds] = useState<string[]>([])
  const [main, setMain] = useState<string | null>(null)
  const [all, setAll] = useState<Collection[]>([])
  useEffect(() => {
    getExamBookmarks().then((b) => { setIds(b.collection_ids); setMain(b.primary_collection_id) }).catch(() => {})
    listCollections().then((c) => setAll(c.filter((x) => x.kind === 'exam'))).catch(() => {})
  }, [])
  const exams = ids.map((id) => all.find((c) => c.id === id)).filter((c): c is Collection => !!c)
  return { exams, main, setMain, setIds, ids }
}

function Overview({ profile, wallet, openBoard }: { profile: PrivateProfile; wallet: Wallet | null; openBoard: () => void }) {
  const mine = useMyExams()
  const [mocks, setMocks] = useState<MockSummary[]>([])
  const [answers, setAnswers] = useState<number | null>(null)
  useEffect(() => {
    listMocks().then(setMocks).catch(() => {})
    reviewRequest<{ items: MyAnswer[] }>('/community/answers/mine?limit=50')
      .then((r) => setAnswers(r.items.filter((a) => Date.now() - new Date(a.created_at).getTime() < 7 * 864e5).length))
      .catch(() => setAnswers(null))
  }, [])

  // The last seven IST days, oldest first, from the 30-day activity the profile already has.
  const days = useMemo(() => {
    const by = new Map(profile.progress.daily_activity.map((d) => [d.day, d]))
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(Date.now() - (6 - i) * 864e5)
      const key = IST_DAY(d)
      return { key, label: d.toLocaleDateString('en-IN', { weekday: 'narrow', timeZone: 'Asia/Kolkata' }), n: by.get(key)?.answered ?? 0, c: by.get(key)?.correct ?? 0 }
    })
  }, [profile])
  const weekAnswered = days.reduce((s, d) => s + d.n, 0)
  const weekCorrect = days.reduce((s, d) => s + d.c, 0)
  const weekMocks = mocks.filter((m) => m.submitted_at && Date.now() - new Date(m.submitted_at).getTime() < 7 * 864e5).length

  async function makeMain(id: string) {
    try {
      const r = await setPrimaryExam(id)
      mine.setMain(r.primary_collection_id)
      setLocalTrackedExams([r.primary_collection_id, ...mine.ids.filter((x) => x !== r.primary_collection_id)])
    } catch { /* unchanged */ }
  }
  async function remove(id: string) {
    try {
      await removeExamBookmark(id)
      removeLocalTrackedExam(id)
      mine.setIds((ids) => ids.filter((x) => x !== id))
    } catch { /* unchanged */ }
  }

  const span = wallet ? Math.max(1, wallet.next_level_xp - wallet.level_floor_xp) : 1
  const pct = wallet ? Math.min(100, Math.round(((wallet.lifetime_xp - wallet.level_floor_xp) / span) * 100)) : 0

  return (
    <div className="fpro-grid">
      <section className="fpro-card fpro-stack">
        <div className="fpro-row-between">
          <h2>My exams</h2>
          <Link to="/exams" className="fpro-link">+ Add</Link>
        </div>
        {mine.exams.length === 0 && <p className="fpro-muted">No saved exams yet. Save one from its exam page.</p>}
        {mine.exams.map((e) => {
          const c = examCard(e)
          const isMain = e.id === mine.main
          return (
            <div key={e.id} className={'fpro-exam' + (isMain ? ' is-main' : '')}>
              <span className="fpro-stamp" style={{ background: `var(--subj-${c.slot}-bg)`, color: `var(--subj-${c.slot}-ink)` }}>{c.short}</span>
              <Link to={'/exams/' + encodeURIComponent(e.id)} className="fpro-exam-name">{e.title}</Link>
              {isMain ? (
                <span className="fpro-main-tag">● Main exam</span>
              ) : (
                <>
                  <button type="button" className="fpro-text-btn" onClick={() => void makeMain(e.id)}>Make main</button>
                  <button type="button" className="fpro-x" aria-label={'Remove ' + e.title} onClick={() => void remove(e.id)}>×</button>
                </>
              )}
            </div>
          )
        })}
        <p className="fpro-muted is-sm">Your main exam sets the defaults for Home, search and practice.</p>
      </section>

      <section className="fpro-card is-dark fpro-stack">
        <div className="fpro-row-between">
          <span className="fpro-kicker is-gold">Streak &amp; XP</span>
          <button type="button" className="fpro-text-btn is-light" onClick={openBoard}>Leaderboard →</button>
        </div>
        <div className="fpro-big-row">
          <span><b>{wallet?.current_streak_days ?? profile.progress.current_streak}</b>day streak</span>
          <span><b>LV {wallet?.level ?? profile.level}</b>{wallet?.title || 'Learner'}</span>
        </div>
        {wallet && (
          <div className="fpro-stack is-tight">
            <span className="fpro-xpbar"><span style={{ width: pct + '%' }} /></span>
            <span className="fpro-light">{wallet.lifetime_xp.toLocaleString('en-IN')} / {wallet.next_level_xp.toLocaleString('en-IN')} XP to level {wallet.level + 1}</span>
          </div>
        )}
        <div className="fpro-week" aria-label="Questions answered, last 7 days">
          {days.map((d) => (
            <span key={d.key} title={d.n + ' answered'}>
              <i style={{ background: d.n === 0 ? 'rgba(255,255,255,.12)' : d.n < 20 ? 'rgba(255,200,61,.45)' : '#FFC83D' }} />
              {d.label}
            </span>
          ))}
        </div>
      </section>

      <section className="fpro-card fpro-stack">
        <h2>This week</h2>
        <div className="fpro-stats">
          <span><b>{weekAnswered.toLocaleString('en-IN')}</b>questions answered</span>
          <span><b>{weekAnswered ? Math.round((weekCorrect / weekAnswered) * 100) + '%' : '–'}</b>accuracy</span>
          <span><b>{weekMocks}</b>mocks</span>
          <span><b>{answers ?? '–'}</b>answers given</span>
        </div>
        <span className="fpro-muted is-sm">Last 7 days, India time.</span>
      </section>

      {profile.account_type === 'account' && <GardenCard main={mine.main} />}
    </div>
  )
}

/* ---------------- Progress ---------------- */

function ProgressTab() {
  const mine = useMyExams()
  const [exam, setExam] = useState<string | null>(null)
  const [data, setData] = useState<Progress | null>(null)
  const current = exam || mine.main || mine.exams[0]?.id || null
  useEffect(() => {
    if (!current) return
    let live = true
    setData(null)
    getProgress(current).then((p) => live && setData(p)).catch(() => live && setData(null))
    return () => { live = false }
  }, [current])
  const rows = (data?.sections || []).filter((s) => s.answered > 0)
  const weakest = rows.length > 1 ? [...rows].sort((a, b) => a.accuracy - b.accuracy)[0].scope_id : null

  return (
    <>
      {mine.exams.length > 0 && (
        <div className="fpro-chips">
          {mine.exams.map((e) => (
            <button key={e.id} type="button" aria-pressed={current === e.id} className={'fpro-pill' + (current === e.id ? ' is-on' : '')} onClick={() => setExam(e.id)}>{examCard(e).short} · {e.title}</button>
          ))}
        </div>
      )}
      {!current ? (
        <p className="fpro-empty">Save an exam to see your progress by section.</p>
      ) : !data ? (
        <div className="fpro-skel" />
      ) : rows.length === 0 ? (
        <p className="fpro-empty">No answers in this exam yet. Practise a section and it will show here.</p>
      ) : (
        <section className="fpro-card is-table">
          <div className="fpro-prog is-head"><span>Section</span><span>Accuracy</span><span>Answered</span><span /></div>
          {rows.map((s) => (
            <div key={s.scope_id} className="fpro-prog">
              <span className="fpro-strong">{s.label}</span>
              <span className="fpro-acc"><i><b style={{ width: Math.round(s.accuracy * 100) + '%' }} /></i>{Math.round(s.accuracy * 100)}%</span>
              <span className="fpro-mono">{s.answered.toLocaleString('en-IN')}</span>
              <span className="fpro-weak">{s.scope_id === weakest ? 'Weakest' : ''}</span>
            </div>
          ))}
        </section>
      )}
      <section className="fpro-card">
        <MasteryMap />
      </section>
    </>
  )
}

/* ---------------- Mocks ---------------- */

function MocksTab() {
  const [mocks, setMocks] = useState<MockSummary[] | null>(null)
  useEffect(() => { listMocks().then(setMocks).catch(() => setMocks([])) }, [])
  if (!mocks) return <div className="fpro-skel" />
  const done = mocks.filter((m) => m.submitted_at)
  if (!done.length) return <p className="fpro-empty">No finished mocks yet. Start one from an exam's Mocks tab.</p>
  return (
    <section className="fpro-card is-table">
      {done.map((m) => {
        // Prelims CSAT (Paper II) is qualifying at 66/200; only show the gate where that applies.
        const csat = m.collection_id === 'combined-prelims' && /csat|paper[\s-]*ii\b/i.test(m.section_path || '')
        const pass = csat && m.score != null ? m.score >= 66 : null
        return (
          <div key={m.id} className="fpro-mock">
            <span className="fpro-muted fpro-date">{when(m.submitted_at || m.started_at)}</span>
            <span className="fpro-mock-title">
              <span className="fpro-strong">{m.learning_test_title || m.collection_title}</span>
              <span className="fpro-muted is-sm">{[m.section_path, m.total + ' questions', m.n_correct != null ? `${m.n_correct} right · ${m.n_wrong ?? 0} wrong` : null].filter(Boolean).join(' · ')}</span>
            </span>
            <span className="fpro-mono is-lg">{m.score != null ? String(Number(m.score.toFixed(2))) : '–'}</span>
            {pass != null && <span className={'fpro-gate' + (pass ? ' is-pass' : '')}>{pass ? '✓ Above 66/200' : '✕ Below 66/200'}</span>}
            <Link to={'/results/' + encodeURIComponent(m.id)} className="fpro-link">Review →</Link>
          </div>
        )
      })}
    </section>
  )
}

/* ---------------- Saved questions ---------------- */

function SavedTab() {
  const vault = useVaultState()
  const items = vault.items.filter((i) => i.kind === 'saved')
  async function remove(id: string, canonical?: string | null) {
    try {
      if (canonical) await removeBankQuestionFromVault(canonical)
      else await deleteVaultItem(id)
      await vault.refresh()
    } catch { /* unchanged */ }
  }
  return (
    <>
      <div className="fpro-row-between">
        <p className="fpro-muted">Questions you saved to your vault. They also come back in Revise.</p>
        <Link to="/revise" className="fpro-link">Revise all saved →</Link>
      </div>
      {vault.loading && !items.length ? (
        <div className="fpro-skel" />
      ) : !items.length ? (
        <p className="fpro-empty">Nothing saved yet. Use Save on any question to keep it here.</p>
      ) : (
        <section className="fpro-card is-table">
          {items.map((i) => (
            <div key={i.id} className="fpro-saved">
              <span className="fpro-saved-text">
                {i.canonical_question_id ? <Link to={'/bank/' + encodeURIComponent(i.canonical_question_id)} className="fpro-stem">{i.question}</Link> : <span className="fpro-stem">{i.question}</span>}
                <span className="fpro-muted is-sm">{[i.source_meta?.exam, i.source_meta?.year, i.subject, 'saved ' + when(i.created_at)].filter(Boolean).join(' · ')}</span>
              </span>
              <button type="button" className="fpro-text-btn" onClick={() => void remove(i.id, i.canonical_question_id)}>Remove</button>
            </div>
          ))}
        </section>
      )}
    </>
  )
}

/* ---------------- Posts & answers ---------------- */

function PostsTab() {
  const [filter, setFilter] = useState<'all' | 'posts' | 'answers'>('all')
  const [threads, setThreads] = useState<MyThread[] | null>(null)
  const [answers, setAnswers] = useState<MyAnswer[] | null>(null)
  useEffect(() => {
    reviewRequest<{ items: MyThread[] }>('/community/threads?scope=mine&limit=50').then((r) => setThreads(r.items)).catch(() => setThreads([]))
    reviewRequest<{ items: MyAnswer[] }>('/community/answers/mine?limit=50').then((r) => setAnswers(r.items)).catch(() => setAnswers([]))
  }, [])
  const rows = useMemo(() => {
    const a = (answers || []).map((x) => ({ kind: 'answer' as const, at: x.created_at, x }))
    const t = (threads || []).map((x) => ({ kind: 'thread' as const, at: x.created_at, x }))
    return [...(filter === 'answers' ? [] : t), ...(filter === 'posts' ? [] : a)].sort((p, q) => q.at.localeCompare(p.at))
  }, [threads, answers, filter])

  return (
    <>
      <div className="fpro-chips">
        {(['all', 'posts', 'answers'] as const).map((f) => (
          <button key={f} type="button" aria-pressed={filter === f} className={'fpro-pill' + (filter === f ? ' is-on' : '')} onClick={() => setFilter(f)}>
            {f === 'all' ? 'All' : f === 'posts' ? 'Posts & doubts' : 'Answers'}
          </button>
        ))}
      </div>
      {!threads || !answers ? (
        <div className="fpro-skel" />
      ) : !rows.length ? (
        <p className="fpro-empty">Nothing yet. <Link to="/community" className="fpro-link">Ask a doubt or answer one in Community →</Link></p>
      ) : (
        rows.map((r) =>
          r.kind === 'thread' ? (
            <Link key={'t' + r.x.id} to={'/community?thread=' + r.x.id} className="fpro-card fpro-post">
              <span className="fpro-post-meta"><span className="fpro-tag">{r.x.intent === 'doubt' ? 'Doubt' : 'Post'}</span>{r.x.room_title || r.x.group_name} · {when(r.x.created_at)}{r.x.answered && <span className="fpro-ok">✓ Answered</span>}</span>
              <strong>{(r.x.body || '').split('\n')[0].slice(0, 140)}</strong>
              <span className="fpro-muted is-sm">▲ {r.x.helpful} helpful · {r.x.answers ?? 0} answers{r.x.needs_approval ? ' · waiting for a moderator' : ''}</span>
            </Link>
          ) : (
            <Link key={'a' + r.x.id} to={'/community?thread=' + r.x.thread_id} className="fpro-card fpro-post">
              <span className="fpro-post-meta"><span className="fpro-tag is-answer">Answer</span>{r.x.room_title || r.x.group_name} · {when(r.x.created_at)}{r.x.accepted && <span className="fpro-ok">✓ Accepted</span>}</span>
              <strong>{r.x.thread_title.slice(0, 140)}</strong>
              <span className="fpro-body">{r.x.body.length > 240 ? r.x.body.slice(0, 220) + '…' : r.x.body}</span>
              <span className="fpro-muted is-sm">▲ {r.x.helpful} helpful{r.x.needs_approval ? ' · waiting for a moderator' : ''}</span>
            </Link>
          ),
        )
      )}
      <p className="fpro-muted is-sm">Discussions on individual questions are listed in <Link to="/community/feed?tab=following" className="fpro-link">Question discussions</Link>.</p>
    </>
  )
}

/* ---------------- Leaderboard ---------------- */

function BoardTab({ wallet, onChanged }: { wallet: Wallet | null; onChanged: () => void }) {
  const [board, setBoard] = useState<Board | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const mine = useMyExams()
  // Scopes from the design: one board per exam room, people you follow, and
  // the existing league division.
  const [scope, setScope] = useState<string | null>(null)
  const scopes: [string, string][] = [
    ...mine.exams.map((e) => ['room:' + e.id, examCard(e).short + ' room'] as [string, string]),
    ['following', 'People I follow'],
    ['league', 'My league'],
  ]
  const current = scope ?? (mine.main ? 'room:' + mine.main : mine.exams[0] ? 'room:' + mine.exams[0].id : 'league')
  useEffect(() => {
    let live = true
    setBoard(null)
    setError('')
    const q = current.startsWith('room:') ? '&room=' + encodeURIComponent(current.slice(5)) : current === 'following' ? '&scope=following' : ''
    reviewRequest<Board>('/rewards/leaderboard?contract=2' + q).then((b) => live && setBoard(b)).catch((e) => live && setError((e as Error).message))
    return () => { live = false }
  }, [wallet?.public, current])
  const rows = [...(board?.top || board?.items || [])]
  for (const n of board?.nearby || []) if (!rows.some((r) => r.rank === n.rank)) rows.push(n)
  const me = board?.placement?.rank

  async function setPublic(on: boolean) {
    setBusy(true)
    try {
      await reviewRequest('/rewards/visibility', { public: on })
      onChanged()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="fpro-row-between">
        <div className="fpro-stack is-tight">
          <div className="fpro-chips" role="group" aria-label="Leaderboard">
            {scopes.map(([id, label]) => (
              <button key={id} type="button" aria-pressed={current === id} className={'fpro-pill' + (current === id ? ' is-on' : '')} onClick={() => setScope(id)}>{label}</button>
            ))}
          </div>
          <p className="fpro-muted">XP this week · resets Monday{current === 'league' && board?.league ? ' · ' + board.league.name + ' league' : ''}</p>
        </div>
        {wallet && (
          <label className="fpro-switch-row is-inline">
            <span>Show me on the board</span>
            <Switch on={wallet.public} disabled={busy} onChange={(v) => void setPublic(v)} label="Show me on the leaderboard" />
          </label>
        )}
      </div>
      {error && <p role="alert" className="fpro-error">{error}</p>}
      {!board && !error ? (
        <div className="fpro-skel" />
      ) : !rows.length ? (
        <p className="fpro-empty">{current === 'following' ? 'Nobody you follow has public XP this week.' : 'No public scores this week yet.'}</p>
      ) : (
        <section className="fpro-card is-table">
          {rows.sort((a, b) => a.rank - b.rank).map((r) => (
            <div key={r.rank + r.handle} className={'fpro-rank' + (r.rank === me ? ' is-me' : '')}>
              <span className={'fpro-rank-n' + (r.rank <= 3 ? ' is-top' : '')}>{r.rank}</span>
              <span className="fpro-rank-av"><Avatar look={r.avatar || null} initials={r.handle.slice(0, 2).toUpperCase()} /></span>
              <span className="fpro-strong fpro-grow">
                {r.profile_public && r.user_id ? <Link to={'/profile/' + encodeURIComponent(r.user_id)}>{r.handle}</Link> : r.handle}
                {r.rank === me ? ' (you)' : ''}
              </span>
              <span className="fpro-mono">{(r.xp ?? 0).toLocaleString('en-IN')} XP</span>
            </div>
          ))}
        </section>
      )}
      {wallet && !wallet.public && <p className="fpro-muted is-sm">You are hidden from other learners. Your own rank still shows to you.</p>}
      <Link to="/board" className="fpro-link">Games &amp; other boards →</Link>
    </>
  )
}

/* ---------------- Settings ---------------- */

function Switch({ on, onChange, disabled, label }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={'fpro-switch' + (on ? ' is-on' : '')} onClick={() => onChange(!on)}><i /></button>
}

function SettingsTab({ profile, creator, onSaved, onCreator, signOut }: { profile: PrivateProfile; creator: CreatorSettings | null; onSaved: (p: PrivateProfile) => void; onCreator: () => void; signOut: () => void }) {
  const [name, setName] = useState(profile.name || '')
  const [msg, setMsg] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const isAccount = profile.account_type === 'account'

  async function saveName(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      onSaved(await updateProfile(name))
      setMsg('Name saved.')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  async function setPublic(on: boolean) {
    if (!creator) return
    setBusy(true)
    setError('')
    try {
      await reviewRequest('/creators/settings', { public: on, bio: creator.bio, expected_bio_version: creator.bio_version })
      onCreator()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function setVisible(key: keyof ProfileVisibility, on: boolean) {
    setBusy(true)
    setError('')
    try {
      await saveProfileVisibility({ [key]: on })
      onCreator()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fpro-settings">
      <section className="fpro-card">
        <h2>Your name</h2>
        <form className="fpro-inline-form" onSubmit={(e) => void saveName(e)}>
          <input value={name} onChange={(e) => { setName(e.target.value); setMsg('') }} maxLength={60} aria-label="Display name" placeholder={profile.handle} />
          <button type="submit" className="fpro-btn is-sm" disabled={busy || name === (profile.name || '')}>Save</button>
        </form>
        {msg && <p role="status" className="fpro-muted is-sm">{msg}</p>}
        <div className="fpro-links">
          <Link to="/profile/avatar">Change avatar →</Link>
          <Link to="/creators/settings">Bio, follows &amp; blocks →</Link>
        </div>
      </section>

      {isAccount && (
        <section className="fpro-card">
          <h2>Public profile</h2>
          <div className="fpro-switch-row">
            <span>
              <b>Show my profile to other learners</b>
              <small>Your name, bio, saved exams and community answers. Off means only you can open it.</small>
            </span>
            <Switch on={!!creator?.public} disabled={!creator || busy} onChange={(v) => void setPublic(v)} label="Public profile" />
          </div>
          {VIS_ROWS.map(([key, title, hint]) => (
            <div key={key} className={'fpro-switch-row' + (creator?.public ? '' : ' is-off')}>
              <span><b>{title}</b><small>{hint}</small></span>
              <Switch on={!!creator?.[key]} disabled={!creator || busy || !creator.public} onChange={(v) => void setVisible(key, v)} label={title} />
            </div>
          ))}
          <p className="fpro-muted is-sm">Leaderboard visibility is set on the Leaderboard tab. Study-group posts are never shown on any profile.</p>
        </section>
      )}

      {isAccount && (
        <section className="fpro-card">
          <h2>Notifications</h2>
          <ReviewDigestPreference />
        </section>
      )}

      <section className="fpro-card">
        <h2>Account</h2>
        <div className="fpro-link-rows">
          <div><span>Email</span><span className="fpro-muted">{profile.email || 'Not signed in'}</span></div>
          <Link to="/account/security"><span>Password &amp; sign-in</span><span>→</span></Link>
          <Link to="/billing"><span>Plan</span><span className="fpro-muted">{profile.plan_code === 'pro' ? 'Pro' : 'Free'} →</span></Link>
          <Link to="/account/appearance"><span>Theme &amp; appearance</span><span>→</span></Link>
          <Link to="/profile/rewards"><span>Rewards &amp; Pro days</span><span>→</span></Link>
          <Link to="/materials?saved=true"><span>Your study materials</span><span>→</span></Link>
          <Link to="/create/submissions"><span>Your contributions</span><span>→</span></Link>
        </div>
        {isAccount && <button type="button" className="fpro-signout" onClick={signOut}>Sign out</button>}
        {error && <p role="alert" className="fpro-error">{error}</p>}
      </section>

      <section className="fpro-card">
        <IdentityEditor />
      </section>
      {isAccount && (
        <section className="fpro-card">
          <ReferralPanel />
        </section>
      )}
      <section className="fpro-card">
        <AccountTools key={profile.handle} userKey={profile.handle} onEdit={() => document.querySelector<HTMLInputElement>('.fpro-inline-form input')?.focus()} />
      </section>
    </div>
  )
}

/* ---------------- Public view ---------------- */

/** The API shows an owner everything on their own profile; the preview
 *  applies the switches the way the API does for everyone else. */
function asOthersSee(card: PublicCard): PublicCard {
  const v = card.visibility
  return {
    ...card,
    is_self: false,
    target_exams: v.show_exams ? card.target_exams : [],
    public_progress: v.show_progress ? card.public_progress : null,
    garden: v.show_garden ? card.garden : null,
  }
}

function PublicView({ card, creator }: { card: PublicCard | null; creator: CreatorSettings | null }) {
  if (!card || !creator) return <div className="fpro-skel" />
  return (
    <>
      {!creator.public && (
        <div className="fpro-card fpro-note">
          <span>Your profile is private, so other learners cannot open it. Turn it on in Settings to show this page.</span>
        </div>
      )}
      <p className="fpro-muted is-sm">Shown as other learners see it, following your Public profile switches in Settings. Study-group posts are never shown.</p>
      <PublicTabs card={asOthersSee(card)} />
    </>
  )
}

/** Profile → Overview entry to Finna Garden: one mini plant per section of
 *  the main exam's garden, from the same read-only /me/garden projection. */
function GardenCard({ main }: { main: string | null }) {
  const exam = GARDEN_EXAMS.find((e) => e.id === gardenExamFor(main)) || GARDEN_EXAMS[0]
  const [plots, setPlots] = useState<GardenSection[] | null>(null)
  useEffect(() => {
    let live = true
    getGarden(exam.sections.map((s) => s.gardenId)).then((g) => { if (live) setPlots(g.sections) }).catch(() => { if (live) setPlots(null) })
    return () => { live = false }
  }, [exam])
  if (!plots) return null
  const name = (p: GardenSection) => exam.sections.find((s) => s.gardenId === p.subject_id)?.name || p.label
  const blooming = plots.filter((p) => p.stage === 'blooming').length
  const wilting = plots.filter((p) => p.wilting).length
  const thirsty = [...plots].sort((a, b) => Number(b.wilting) - Number(a.wilting) || b.due - a.due).find((p) => p.due || p.wilting)
  const summary = [blooming && `${blooming} blooming`, wilting && `${wilting} wilting`].filter(Boolean).join(' · ')
    || (plots.some((p) => p.idle_days !== null) ? `${plots.length} plants growing` : `${plots.length} seeds planted`)
  return (
    <Link to={'/garden?exam=' + exam.id} className="fpro-card fpro-garden">
      <span className="fpro-kicker is-leaf">Finna Garden · {exam.label}</span>
      <span className="fpro-garden-plants" aria-hidden="true">
        {plots.map((p) => {
          const i = ['seed', 'sprout', 'growing', 'blooming'].indexOf(p.stage)
          return (
            <i
              key={p.subject_id}
              style={{
                height: Math.round([14, 28, 44, 56][i] * (p.wilting ? 0.6 : 1)),
                background: p.wilting ? '#C9A86A' : i >= 2 ? '#0F7A57' : i === 1 ? '#7CCBA5' : '#D6DBE8',
              }}
            />
          )
        })}
      </span>
      <b>{summary}</b>
      <span className="fpro-muted is-sm">{thirsty ? `${name(thirsty)} needs water. ` : ''}Open garden →</span>
    </Link>
  )
}
