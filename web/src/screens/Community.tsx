import '../styles/finna-community.css'
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { removeExamBookmark, saveExamBookmark } from '../lib/api'
import type { AvatarLook } from '../lib/avatar'
import { accountContext } from '../lib/accountContext'
import { reviewRequest } from '../lib/review'
import { addLocalTrackedExam, removeLocalTrackedExam } from '../lib/trackedExams'
import { examCard } from '../lib/examBoard'
import { Avatar } from '../components/ui'

/** Community v3 (design_handoff_finna_redesign → "Finna Community"), on the
 *  existing posts lifecycle plus migration 0155 (rooms, open posting, groups).
 *  Owner-approved 10 Dec 2026. Question-page discussions stay on question pages;
 *  the older mixed feed is kept at /community/feed. */

type View = 'all' | 'following' | 'doubts' | 'mine' | 'rooms' | 'room' | 'group' | 'thread'
type Sort = 'newest' | 'helpful' | 'unanswered'

interface Ref { kind: string; id: string; label: string | null; url: string }
interface ThreadItem {
  id: number
  parent_id: number | null
  intent: 'doubt' | 'post' | null
  room_id: string | null
  room_title: string | null
  group_id: number | null
  group_name: string | null
  body: string | null
  author: string
  avatar: AvatarLook | null
  author_profile_id: string | null
  created_at: string
  helpful: number
  voted: boolean
  answers?: number
  answered?: boolean
  accepted?: boolean
  is_author: boolean
  needs_approval: boolean
  locked?: boolean
  reference: Ref | null
}
interface Room { id: string; title: string; joined: boolean; members: number; posts_this_week: number }
interface GroupRow { id: number; name: string; exam_id: string | null; role: string; members: number }
interface Member { role: string; name: string; avatar: AvatarLook | null; profile_id: string | null; this_week: number; is_you: boolean }
interface Group {
  id: number
  name: string
  exam_id: string | null
  exam_title: string | null
  weekly_goal: number
  next_session: string | null
  role: string
  invite_code: string | null
  members: Member[]
  answered_this_week: number
}

const QUESTION_LINK = /(?:https?:\/\/[^\s]*)?\/bank\/([A-Za-z0-9_:.%-]+)[^\s]*/

function key() {
  return crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36)
}

type BlockedUser = { key: string; name: string }
const BLOCKED_STORAGE_KEY = 'finna_blocked_users_v1'
const BLOCKED_EVENT = 'finna-blocked-users-changed'

function authorBlockKey(t: { author_profile_id: string | null; author: string }) {
  return t.author_profile_id || ('name:' + t.author.trim().toLowerCase())
}

function readBlockedUsers(): BlockedUser[] {
  try {
    const raw = localStorage.getItem(BLOCKED_STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((x) => x && typeof x.key === 'string' && typeof x.name === 'string') : []
  } catch {
    return []
  }
}

function writeBlockedUsers(list: BlockedUser[]) {
  try {
    localStorage.setItem(BLOCKED_STORAGE_KEY, JSON.stringify(list))
    window.dispatchEvent(new Event(BLOCKED_EVENT))
  } catch {
    /* ignore storage errors */
  }
}

function useBlockedUsers() {
  const [blocked, setBlocked] = useState<BlockedUser[]>(() => readBlockedUsers())
  useEffect(() => {
    const sync = () => setBlocked(readBlockedUsers())
    window.addEventListener(BLOCKED_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(BLOCKED_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])
  const blockedSet = new Set(blocked.map((b) => b.key))
  function blockUser(t: { author_profile_id: string | null; author: string }) {
    const k = authorBlockKey(t)
    if (blockedSet.has(k)) return
    writeBlockedUsers([...blocked, { key: k, name: t.author }])
  }
  function unblockUser(k: string) {
    writeBlockedUsers(blocked.filter((b) => b.key !== k))
  }
  function isBlocked(t: { author_profile_id: string | null; author: string }) {
    return blockedSet.has(authorBlockKey(t))
  }
  return { blocked, blockUser, unblockUser, isBlocked }
}

function ago(iso: string) {
  const s = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 1000))
  if (s < 60) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return m + 'm ago'
  const h = Math.round(m / 60)
  if (h < 24) return h + 'h ago'
  const d = Math.round(h / 24)
  if (d < 7) return d + 'd ago'
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
}

function split(body: string | null) {
  if (!body) return { title: '', rest: '' }
  const [first, ...more] = body.split('\n')
  if (more.join('').trim() && first.length <= 140) return { title: first, rest: more.join('\n').trim() }
  return { title: '', rest: body }
}

function stamp(id: string | null, title: string | null) {
  if (!id || !title) return null
  // examCard only reads id and title.
  const c = examCard({ id, title } as Parameters<typeof examCard>[0])
  return c
}

export default function Community() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const view = (params.get('view') as View) || (params.get('thread') ? 'thread' : params.get('room') ? 'room' : params.get('group') ? 'group' : 'all')
  const roomId = params.get('room')
  const groupId = params.get('group') ? Number(params.get('group')) : null
  const threadId = params.get('thread') ? Number(params.get('thread')) : null
  const sort = (params.get('sort') as Sort) || 'newest'

  const [signedIn, setSignedIn] = useState<boolean | null>(null)
  const [rooms, setRooms] = useState<Room[]>([])
  const [groups, setGroups] = useState<GroupRow[]>([])
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let live = true
    const load = () => {
      accountContext()
        .then((a) => live && setSignedIn(a.authenticated))
        .catch(() => live && setSignedIn(false))
      reviewRequest<{ rooms: Room[] }>('/community/rooms')
        .then((r) => live && setRooms(r.rooms))
        .catch(() => {})
      reviewRequest<{ groups: GroupRow[] }>('/community/groups')
        .then((r) => live && setGroups(r.groups))
        .catch(() => live && setGroups([]))
    }
    load()
    window.addEventListener('ism-auth-change', load)
    return () => {
      live = false
      window.removeEventListener('ism-auth-change', load)
    }
  }, [reload])

  // Legacy links from the old Home/feed (?tab=, ?discussion=) still land somewhere sensible.
  useEffect(() => {
    // Links to single question discussions and the old composer belong to the older feed.
    if (['compose', 'study', 'post', 'material'].some((k) => params.has(k)) || (params.has('tab') && !['doubts', 'following'].includes(params.get('tab') || ''))) {
      navigate('/community/feed?' + params.toString(), { replace: true })
      return
    }
    if (params.get('discussion') === 'doubts' || params.get('tab') === 'doubts') setParams({ view: 'doubts' }, { replace: true })
    else if (params.get('tab') === 'following') setParams({ view: 'following' }, { replace: true })
  }, [params]) // eslint-disable-line react-hooks/exhaustive-deps

  const go = useCallback(
    (next: Record<string, string>) => {
      setParams(next)
      window.scrollTo({ top: 0 })
    },
    [setParams],
  )

  const joined = rooms.filter((r) => r.joined)
  const room = roomId ? rooms.find((r) => r.id === roomId) : undefined

  async function toggleRoom(r: Room) {
    if (!signedIn) return navigate('/login?next=' + encodeURIComponent('/community?view=rooms'))
    try {
      if (r.joined) {
        await removeExamBookmark(r.id)
        removeLocalTrackedExam(r.id)
      } else {
        await saveExamBookmark(r.id)
        addLocalTrackedExam(r.id)
      }
      setRooms((all) => all.map((x) => (x.id === r.id ? { ...x, joined: !x.joined, members: x.members + (x.joined ? -1 : 1) } : x)))
    } catch {
      /* the button simply stays as it was */
    }
  }

  const heading = (() => {
    if (view === 'following') return ['Community', 'Following']
    if (view === 'doubts') return ['Community', 'Open doubts']
    if (view === 'mine') return ['Community', 'Your posts & answers']
    if (view === 'rooms') return ['Community', 'Browse exam rooms']
    if (view === 'room') return ['Exam room', room?.title || 'Exam room']
    if (view === 'group') return ['Study group', groups.find((g) => g.id === groupId)?.name || 'Study group']
    return ['Community', 'Your exam rooms']
  })()

  const place =
    view === 'room' && roomId
      ? { room_id: roomId, label: room?.title || 'this room' }
      : view === 'group' && groupId
        ? { group_id: groupId, label: groups.find((g) => g.id === groupId)?.name || 'this group' }
        : joined[0]
          ? { room_id: joined[0].id, label: joined[0].title, choices: joined }
          : null

  return (
    <div className="fcom">
      <div className="fcom-wrap">
        <nav className="fcom-nav" aria-label="Community">
          <div className="fcom-nav-group">
            {(
              [
                ['all', 'Your rooms'],
                ['following', 'Following'],
                ['doubts', 'Doubts'],
                ['mine', 'Your posts & answers'],
              ] as const
            ).map(([id, label]) => (
              <button key={id} type="button" aria-current={view === id ? 'page' : undefined} className={'fcom-nav-item' + (view === id ? ' is-on' : '')} onClick={() => go(id === 'all' ? {} : { view: id })}>
                {label}
              </button>
            ))}
          </div>
          <div className="fcom-nav-group">
            <span className="fcom-kicker">Your exam rooms</span>
            {joined.map((r) => {
              const c = stamp(r.id, r.title)
              return (
                <button key={r.id} type="button" aria-current={view === 'room' && roomId === r.id ? 'page' : undefined} className={'fcom-nav-item' + (view === 'room' && roomId === r.id ? ' is-on' : '')} onClick={() => go({ room: r.id })}>
                  {c && <span className="fcom-stamp" style={{ background: `var(--subj-${c.slot}-bg)`, color: `var(--subj-${c.slot}-ink)` }}>{c.short}</span>}
                  <span className="fcom-nav-label">{r.title}</span>
                </button>
              )
            })}
            {signedIn && !joined.length && <p className="fcom-muted fcom-pad">Save an exam to join its room.</p>}
            <button type="button" className="fcom-nav-add" onClick={() => go({ view: 'rooms' })}>+ Browse rooms</button>
          </div>
          <div className="fcom-nav-group">
            <span className="fcom-kicker">Study groups</span>
            {groups.map((g) => (
              <button key={g.id} type="button" aria-current={view === 'group' && groupId === g.id ? 'page' : undefined} className={'fcom-nav-item' + (view === 'group' && groupId === g.id ? ' is-on' : '')} onClick={() => go({ group: String(g.id) })}>
                <span className="fcom-faces" aria-hidden="true">{Array.from({ length: Math.min(3, g.members) }).map((_, i) => <i key={i} style={{ background: `var(--subj-${(g.id + i) % 6}-bg)` }} />)}</span>
                <span className="fcom-nav-label">{g.name}</span>
              </button>
            ))}
            {signedIn ? <GroupForms onDone={(gid) => { setReload((n) => n + 1); go({ group: String(gid) }) }} /> : <Link to="/login?next=%2Fcommunity" className="fcom-nav-add">Sign in to start a group</Link>}
          </div>
          <Link to="/community/feed" className="fcom-nav-add is-quiet">Question discussions →</Link>
        </nav>

        <main className="fcom-main">
          {view === 'thread' && threadId ? (
            <ThreadView id={threadId} signedIn={!!signedIn} onBack={() => navigate(-1)} />
          ) : view === 'rooms' ? (
            <>
              <Heading kicker={heading[0]} title={heading[1]} />
              <p className="fcom-muted">Joining a room saves that exam, so its posts show in Your rooms and its exam stays on Home.</p>
              <div className="fcom-rooms">
                {rooms.map((r) => {
                  const c = stamp(r.id, r.title)
                  return (
                    <div key={r.id} className="fcom-card fcom-room">
                      <div className="fcom-room-head">
                        {c && <span className="fcom-stamp is-lg" style={{ background: `var(--subj-${c.slot}-bg)`, color: `var(--subj-${c.slot}-ink)` }}>{c.short}</span>}
                        <button type="button" className="fcom-room-name" onClick={() => go({ room: r.id })}>{r.title}</button>
                      </div>
                      <span className="fcom-muted">{r.members.toLocaleString('en-IN')} saved · {r.posts_this_week} {r.posts_this_week === 1 ? 'post' : 'posts'} this week</span>
                      <button type="button" className={'fcom-pill' + (r.joined ? ' is-on' : '')} aria-pressed={r.joined} onClick={() => void toggleRoom(r)}>{r.joined ? '✓ Joined' : 'Join room'}</button>
                    </div>
                  )
                })}
              </div>
            </>
          ) : (
            <>
              <Heading kicker={heading[0]} title={heading[1]} />
              {view === 'group' && groupId && <GroupPanel id={groupId} onLeft={() => { setReload((n) => n + 1); go({}) }} />}
              {view !== 'mine' && view !== 'following' && (
                signedIn === false ? (
                  <div className="fcom-card fcom-signin">
                    <span>Sign in to ask a doubt or share something.</span>
                    <Link to={'/login?next=' + encodeURIComponent('/community?' + params.toString())} className="fcom-btn">Sign in</Link>
                  </div>
                ) : place ? (
                  <Composer key={(place.room_id || '') + ':' + (place.group_id || '')} place={place} onPosted={(id) => go({ thread: String(id) })} />
                ) : signedIn ? (
                  <div className="fcom-card fcom-signin">
                    <span>Join an exam room to post. Rooms are the exams you save.</span>
                    <button type="button" className="fcom-btn" onClick={() => go({ view: 'rooms' })}>Browse rooms</button>
                  </div>
                ) : null
              )}
              <ThreadList
                key={view + ':' + roomId + ':' + groupId + ':' + sort + ':' + reload}
                view={view}
                room={roomId}
                group={groupId}
                sort={sort}
                setSort={(s) => go({ ...Object.fromEntries(params), sort: s })}
                open={(id) => go({ thread: String(id) })}
                signedIn={!!signedIn}
                hasRooms={joined.length > 0}
              />
            </>
          )}
        </main>

        <aside className="fcom-rail">
          {view === 'room' && room && (
            <section className="fcom-card fcom-rail-card">
              <span className="fcom-kicker">About this room</span>
              <strong>{room.title}</strong>
              <p className="fcom-muted">Doubts and tips from people preparing for this exam. {room.members.toLocaleString('en-IN')} have saved it.</p>
              <Link to={'/exams/' + encodeURIComponent(room.id)} className="fcom-link">Go to the exam page →</Link>
              <button type="button" className={'fcom-pill' + (room.joined ? ' is-on' : '')} onClick={() => void toggleRoom(room)}>{room.joined ? '✓ Joined' : 'Join room'}</button>
            </section>
          )}
          <Unanswered open={(id) => go({ thread: String(id) })} />
          <section className="fcom-card fcom-rail-card">
            <span className="fcom-kicker">How this works</span>
            <p className="fcom-muted">Posts appear straight away. Mark answers helpful; the person who asked a doubt can accept the answer that solved it. Report anything that breaks the rules and a moderator will check it.</p>
          </section>
        </aside>
      </div>
    </div>
  )
}

function Heading({ kicker, title }: { kicker: string; title: string }) {
  return (
    <div className="fcom-heading">
      <span className="fcom-kicker">{kicker}</span>
      <h1>{title}</h1>
    </div>
  )
}

/* ---------------- Composer ---------------- */

function Composer({ place, onPosted }: { place: { room_id?: string; group_id?: number; label: string; choices?: Room[] }; onPosted: (id: number) => void }) {
  const [intent, setIntent] = useState<'doubt' | 'post'>('doubt')
  const [text, setText] = useState('')
  const [target, setTarget] = useState(place.room_id || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [requestKey] = useState(key)

  const link = text.match(QUESTION_LINK)
  const questionId = link ? decodeURIComponent(link[1]) : null
  const body = (link ? text.replace(link[0], '') : text).trim()

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (body.length < 10 || busy) return
    setBusy(true)
    setError('')
    try {
      const where = place.group_id ? { group_id: place.group_id } : { room_id: target || place.room_id }
      const r = await reviewRequest<{ id: number }>('/community/threads', { intent, body, ...where, ...(questionId ? { question_id: questionId } : {}) }, requestKey)
      onPosted(r.id)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="fcom-card fcom-composer" onSubmit={(e) => void submit(e)}>
      <div className="fcom-composer-top">
        <div className="fcom-chips" role="group" aria-label="Kind of post">
          <button type="button" aria-pressed={intent === 'doubt'} className={'fcom-pill' + (intent === 'doubt' ? ' is-on' : '')} onClick={() => setIntent('doubt')}>Ask a doubt</button>
          <button type="button" aria-pressed={intent === 'post'} className={'fcom-pill' + (intent === 'post' ? ' is-on' : '')} onClick={() => setIntent('post')}>Share something</button>
        </div>
        <span className="fcom-muted">
          Posting to{' '}
          {place.choices && place.choices.length > 1 ? (
            <select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Room">
              {place.choices.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
            </select>
          ) : (
            <strong>{place.label}</strong>
          )}
        </span>
      </div>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={4}
        maxLength={5200}
        aria-label={intent === 'doubt' ? 'Your doubt' : 'Your post'}
        placeholder={intent === 'doubt' ? 'What are you stuck on? Paste the question or describe it.' : 'Share a tip, a routine or a resource.'}
      />
      <div className="fcom-composer-foot">
        <span className="fcom-muted">{questionId ? '✓ Question attached' : 'Tip: paste a question link to attach it. The first line becomes the title.'}</span>
        <button type="submit" className="fcom-btn" disabled={body.length < 10 || busy}>{busy ? 'Posting…' : intent === 'doubt' ? 'Ask' : 'Post'}</button>
      </div>
      {error && <p role="alert" className="fcom-error">{error}</p>}
    </form>
  )
}

/* ---------------- Lists ---------------- */

function ThreadList({ view, room, group, sort, setSort, open, signedIn, hasRooms }: { view: View; room: string | null; group: number | null; sort: Sort; setSort: (s: Sort) => void; open: (id: number) => void; signedIn: boolean; hasRooms: boolean }) {
  const [items, setItems] = useState<ThreadItem[] | null>(null)
  const [more, setMore] = useState(false)
  const [error, setError] = useState('')
  const [offset, setOffset] = useState(0)

  const query = useMemo(() => {
    const q = new URLSearchParams({ sort })
    if (view === 'room' && room) q.set('room', room)
    else if (view === 'group' && group) q.set('group', String(group))
    else if (view === 'following') q.set('scope', 'following')
    else if (view === 'mine') q.set('scope', 'mine')
    else if (view === 'doubts') q.set('intent', 'doubt')
    else if (view === 'all' && hasRooms) q.set('scope', 'joined')
    return q
  }, [view, room, group, sort, hasRooms])

  useEffect(() => {
    let live = true
    const q = new URLSearchParams(query)
    q.set('offset', String(offset))
    reviewRequest<{ items: ThreadItem[]; has_more: boolean }>('/community/threads?' + q.toString())
      .then((r) => {
        if (!live) return
        setItems((prev) => (offset ? [...(prev || []), ...r.items] : r.items))
        setMore(r.has_more)
      })
      .catch((e) => live && setError((e as Error).message))
    return () => {
      live = false
    }
  }, [query, offset])

  if ((view === 'mine' || view === 'following') && !signedIn) {
    return <p className="fcom-empty">Sign in to see {view === 'mine' ? 'your posts and answers' : 'posts from people you follow'}.</p>
  }

  const { blocked, unblockUser, isBlocked } = useBlockedUsers()
  const [showBlocked, setShowBlocked] = useState(false)
  const visibleItems = items?.filter((t) => !isBlocked(t)) ?? null

  return (
    <>
      <div className="fcom-chips" role="group" aria-label="Sort">
        {(
          [
            ['newest', 'Newest'],
            ['helpful', 'Most helpful'],
            ['unanswered', 'Unanswered'],
          ] as const
        ).map(([id, label]) => (
          <button key={id} type="button" aria-pressed={sort === id} className={'fcom-pill is-sm' + (sort === id ? ' is-on' : '')} onClick={() => setSort(id)}>{label}</button>
        ))}
        {blocked.length > 0 && (
          <button type="button" className="fcom-text-btn" onClick={() => setShowBlocked((s) => !s)}>
            Blocked ({blocked.length})
          </button>
        )}
      </div>
      {showBlocked && blocked.length > 0 && (
        <div className="fcom-card" style={{ padding: '12px 14px', marginBottom: 12 }}>
          <p className="fcom-muted" style={{ marginBottom: 8 }}>Posts and answers from blocked users are hidden for you.</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {blocked.map((b) => (
              <button key={b.key} type="button" className="fcom-pill is-sm" onClick={() => unblockUser(b.key)}>
                Unblock {b.name} ×
              </button>
            ))}
          </div>
        </div>
      )}
      {error && <p role="alert" className="fcom-error">{error}</p>}
      {!visibleItems && !error && <div className="fcom-skel" />}
      {visibleItems && visibleItems.length === 0 && (
        <p className="fcom-empty">
          {view === 'following'
            ? 'No posts from people you follow yet. Follow someone from a thread to see their posts here.'
            : sort === 'unanswered'
              ? 'No open doubts here. Nice.'
              : 'Nothing here yet. Be the first to ask or share.'}
        </p>
      )}
      {visibleItems?.map((t) => <ThreadCard key={t.id} t={t} open={() => open(t.id)} signedIn={signedIn} />)}
      {more && <button type="button" className="fcom-pill" onClick={() => setOffset((o) => o + 20)}>Show more</button>}
    </>
  )
}

function Unanswered({ open }: { open: (id: number) => void }) {
  const [items, setItems] = useState<ThreadItem[]>([])
  useEffect(() => {
    reviewRequest<{ items: ThreadItem[] }>('/community/threads?sort=unanswered&intent=doubt&limit=4')
      .then((r) => setItems(r.items))
      .catch(() => {})
  }, [])
  if (!items.length) return null
  return (
    <section className="fcom-card fcom-rail-card">
      <span className="fcom-kicker">Unanswered doubts</span>
      {items.map((t) => (
        <button key={t.id} type="button" className="fcom-rail-link" onClick={() => open(t.id)}>
          <strong>{(split(t.body).title || t.body || t.reference?.label || 'A doubt').slice(0, 90)}</strong>
          <span className="fcom-muted">{t.room_title || t.group_name}</span>
        </button>
      ))}
    </section>
  )
}

/* ---------------- Cards ---------------- */

function useVote(t: ThreadItem) {
  const [voted, setVoted] = useState(t.voted)
  const [count, setCount] = useState(t.helpful)
  const [busy, setBusy] = useState(false)
  async function toggle() {
    if (busy) return
    setBusy(true)
    try {
      const r = await reviewRequest<{ helpful: number; voted: boolean }>('/community/study-posts/' + t.id + '/helpful', { enabled: !voted })
      setVoted(r.voted)
      setCount(r.helpful)
    } catch {
      /* unchanged */
    } finally {
      setBusy(false)
    }
  }
  return { voted, count, toggle, busy }
}

function Author({ t }: { t: ThreadItem }) {
  const name = t.author_profile_id ? <Link to={'/creators/' + encodeURIComponent(t.author_profile_id)}>{t.author}</Link> : <span>{t.author}</span>
  return (
    <div className="fcom-author">
      <span className="fcom-avatar"><Avatar look={t.avatar} initials={t.author.slice(0, 2).toUpperCase()} /></span>
      <span className="fcom-author-text">
        <strong>{name}</strong>
        <span className="fcom-muted">{[t.room_title || t.group_name, ago(t.created_at)].filter(Boolean).join(' · ')}</span>
      </span>
    </div>
  )
}

function Attached({ r }: { r: Ref }) {
  return (
    <div className="fcom-q">
      <span className="fcom-q-mark">Q</span>
      <span className="fcom-q-stem">{r.label || 'Attached question'}</span>
      <Link to={r.url} className="fcom-link">Open →</Link>
    </div>
  )
}

function ThreadCard({ t, open, signedIn }: { t: ThreadItem; open: () => void; signedIn: boolean }) {
  const v = useVote(t)
  const { title, rest } = split(t.body)
  return (
    <article className="fcom-card fcom-post">
      <div className="fcom-post-head">
        <Author t={t} />
        <span className={'fcom-tag' + (t.intent === 'doubt' ? ' is-doubt' : '')}>{t.intent === 'doubt' ? 'Doubt' : 'Post'}</span>
      </div>
      {t.needs_approval && <p className="fcom-muted">Waiting for a moderator before others can see it.</p>}
      <button type="button" className="fcom-post-body" onClick={open}>
        {t.locked ? (
          <span className="fcom-muted">Answer the attached question first to read this discussion.</span>
        ) : (
          <>
            {title && <strong>{title}</strong>}
            <span>{rest.length > 420 ? rest.slice(0, 400) + '…' : rest}</span>
          </>
        )}
      </button>
      {t.reference && <Attached r={t.reference} />}
      <div className="fcom-actions">
        {!t.locked && (
          <button type="button" className={'fcom-pill is-sm' + (v.voted ? ' is-on' : '')} aria-pressed={v.voted} disabled={!signedIn || t.is_author || v.busy} onClick={() => void v.toggle()}>
            ▲ Helpful · {v.count}
          </button>
        )}
        <button type="button" className="fcom-pill is-sm" onClick={open}>{t.answers ?? 0} {t.answers === 1 ? 'answer' : 'answers'}</button>
        {t.intent === 'doubt' && t.answered && <span className="fcom-answered">✓ Answered</span>}
      </div>
    </article>
  )
}

/* ---------------- Thread view ---------------- */

function ThreadView({ id, signedIn, onBack }: { id: number; signedIn: boolean; onBack: () => void }) {
  const [data, setData] = useState<{ thread: ThreadItem; answers: ThreadItem[] } | null>(null)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [following, setFollowing] = useState<boolean | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [writeError, setWriteError] = useState('')
  const [notice, setNotice] = useState('')
  const [reporting, setReporting] = useState<number | null>(null)
  const [requestKey, setRequestKey] = useState(key)

  useEffect(() => {
    let live = true
    reviewRequest<{ thread: ThreadItem; answers: ThreadItem[] }>('/community/threads/' + id)
      .then((r) => live && setData(r))
      .catch((e) => live && setError((e as Error).message))
    return () => {
      live = false
    }
  }, [id, reload])

  const authorProfile = data?.thread.author_profile_id
  useEffect(() => {
    if (!authorProfile || !signedIn) return
    reviewRequest<{ following: boolean }>('/creators/' + encodeURIComponent(authorProfile))
      .then((r) => setFollowing(!!r.following))
      .catch(() => setFollowing(null))
  }, [authorProfile, signedIn])

  if (error) return <><button type="button" className="fcom-back" onClick={onBack}>← Back</button><p className="fcom-empty">{error}</p></>
  if (!data) return <div className="fcom-skel" />
  const t = data.thread
  const { title, rest } = split(t.body)

  async function post(e: FormEvent) {
    e.preventDefault()
    if (text.trim().length < 10 || busy) return
    setBusy(true)
    setWriteError('')
    try {
      await reviewRequest('/community/threads/' + id + '/answers', { body: text.trim() }, requestKey)
      setText('')
      setRequestKey(key())
      setReload((n) => n + 1)
    } catch (err) {
      setWriteError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function accept(answerId: number, enabled: boolean) {
    try {
      await reviewRequest('/community/threads/' + id + '/accept', { answer_id: answerId, enabled })
      setReload((n) => n + 1)
    } catch (err) {
      setWriteError((err as Error).message)
    }
  }

  async function follow() {
    if (!authorProfile) return
    try {
      const r = await reviewRequest<{ following: boolean }>('/creators/' + encodeURIComponent(authorProfile) + '/follow', { enabled: !following })
      setFollowing(r.following)
    } catch (err) {
      setWriteError((err as Error).message)
    }
  }

  async function report(pid: number, reason: string, note: string) {
    try {
      await reviewRequest('/community/study-posts/' + pid + '/report', { reason, note })
      setReporting(null)
      setNotice('Report sent to the moderators. Thank you.')
    } catch (err) {
      setWriteError((err as Error).message)
    }
  }

  const { blockUser, unblockUser, isBlocked } = useBlockedUsers()
  const threadBlocked = isBlocked(t)
  const visibleAnswers = data.answers.filter((a) => !isBlocked(a))

  return (
    <div className="fcom-thread">
      <button type="button" className="fcom-back" onClick={onBack}>← Back</button>
      {threadBlocked ? (
        <article className="fcom-card fcom-post is-open">
          <p className="fcom-muted">You blocked {t.author}. Their posts and answers are hidden.</p>
          <div className="fcom-actions">
            <button type="button" className="fcom-pill is-sm" onClick={() => unblockUser(authorBlockKey(t))}>Unblock {t.author}</button>
          </div>
        </article>
      ) : (
      <article className="fcom-card fcom-post is-open">
        <div className="fcom-post-head">
          <Author t={t} />
          {authorProfile && signedIn && !t.is_author && following !== null && (
            <button type="button" className={'fcom-pill is-sm' + (following ? ' is-on' : '')} aria-pressed={following} onClick={() => void follow()}>{following ? 'Following' : '+ Follow'}</button>
          )}
          <span className={'fcom-tag' + (t.intent === 'doubt' ? ' is-doubt' : '')}>{t.intent === 'doubt' ? 'Doubt' : 'Post'}</span>
        </div>
        {t.locked ? (
          <p className="fcom-muted">Answer the attached question first to read this discussion. This keeps answers from being spoiled.</p>
        ) : (
          <div className="fcom-post-full">
            {title && <h2>{title}</h2>}
            <p>{rest}</p>
          </div>
        )}
        {t.reference && <Attached r={t.reference} />}
        {!t.locked && <PostActions t={t} signedIn={signedIn} onReport={() => setReporting(t.id)} onBlock={() => { blockUser(t); setNotice(`Blocked ${t.author}. Their posts are now hidden.`) }} />}
        {reporting === t.id && <ReportForm onCancel={() => setReporting(null)} onSend={(r, n) => void report(t.id, r, n)} />}
      </article>
      )}

      {!t.locked && !threadBlocked && (
        <>
          <h2 className="fcom-count">{visibleAnswers.length} {visibleAnswers.length === 1 ? 'answer' : 'answers'}</h2>
          {visibleAnswers.map((a) => (
            <article key={a.id} className={'fcom-card fcom-answer' + (a.accepted ? ' is-accepted' : '')}>
              <div className="fcom-post-head">
                <Author t={{ ...a, room_title: null, group_name: null }} />
                {a.accepted && <span className="fcom-answered">✓ Accepted answer</span>}
              </div>
              {a.needs_approval && <p className="fcom-muted">Waiting for a moderator before others can see it.</p>}
              <p className="fcom-answer-body">{a.body}</p>
              <div className="fcom-actions">
                <PostActions t={a} signedIn={signedIn} onReport={() => setReporting(a.id)} onBlock={() => { blockUser(a); setNotice(`Blocked ${a.author}. Their posts are now hidden.`) }} compact />
                {t.is_author && t.intent === 'doubt' && !a.is_author && !a.needs_approval && (
                  <button type="button" className={'fcom-pill is-sm' + (a.accepted ? '' : ' is-accept')} onClick={() => void accept(a.id, !a.accepted)}>
                    {a.accepted ? 'Unaccept' : '✓ Accept answer'}
                  </button>
                )}
              </div>
              {reporting === a.id && <ReportForm onCancel={() => setReporting(null)} onSend={(r, n) => void report(a.id, r, n)} />}
            </article>
          ))}
          {notice && <p role="status" className="fcom-muted">{notice}</p>}
          {signedIn ? (
            <form className="fcom-card fcom-composer is-answer" onSubmit={(e) => void post(e)}>
              <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={5000} aria-label="Your answer" placeholder="Write an answer. Explain the reasoning, not only the option." />
              <div className="fcom-composer-foot">
                <span className="fcom-muted">Links are not allowed in answers.</span>
                <button type="submit" className="fcom-btn" disabled={text.trim().length < 10 || busy}>{busy ? 'Posting…' : 'Post answer'}</button>
              </div>
              {writeError && <p role="alert" className="fcom-error">{writeError}</p>}
            </form>
          ) : (
            <div className="fcom-card fcom-signin"><span>Sign in to answer.</span><Link to={'/login?next=' + encodeURIComponent('/community?thread=' + id)} className="fcom-btn">Sign in</Link></div>
          )}
        </>
      )}
    </div>
  )
}

function PostActions({ t, signedIn, onReport, onBlock, compact = false }: { t: ThreadItem; signedIn: boolean; onReport: () => void; onBlock: () => void; compact?: boolean }) {
  const v = useVote(t)
  const content = (
    <>
      <button type="button" className={'fcom-pill is-sm' + (v.voted ? ' is-on' : '')} aria-pressed={v.voted} disabled={!signedIn || t.is_author || v.busy} onClick={() => void v.toggle()}>
        ▲ Helpful · {v.count}
      </button>
      {signedIn && !t.is_author && <button type="button" className="fcom-text-btn" onClick={onReport}>Report</button>}
      {!t.is_author && <button type="button" className="fcom-text-btn" onClick={onBlock}>Block user</button>}
    </>
  )
  return compact ? content : <div className="fcom-actions">{content}</div>
}

function ReportForm({ onCancel, onSend }: { onCancel: () => void; onSend: (reason: string, note: string) => void }) {
  const [reason, setReason] = useState('spam')
  const [note, setNote] = useState('')
  return (
    <div className="fcom-report">
      <label>
        Reason{' '}
        <select value={reason} onChange={(e) => setReason(e.target.value)}>
          <option value="spam">Spam</option>
          <option value="harassment">Harassment</option>
          <option value="answer_leak">Leaks a live answer</option>
          <option value="copyright">Copyright</option>
          <option value="other">Something else</option>
        </select>
      </label>
      <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="What is wrong? (at least 10 characters)" aria-label="Report note" />
      <div className="fcom-actions">
        <button type="button" className="fcom-btn is-sm" disabled={note.trim().length < 10} onClick={() => onSend(reason, note.trim())}>Send report</button>
        <button type="button" className="fcom-text-btn" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  )
}

/* ---------------- Study groups ---------------- */

function GroupForms({ onDone }: { onDone: (gid: number) => void }) {
  const [mode, setMode] = useState<'none' | 'new' | 'join'>('none')
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const g = mode === 'new'
        ? await reviewRequest<Group>('/community/groups', { name: value.trim() })
        : await reviewRequest<Group>('/community/groups/join', { invite_code: value.trim().toUpperCase() })
      setMode('none')
      setValue('')
      onDone(g.id)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  if (mode === 'none') {
    return (
      <div className="fcom-nav-row">
        <button type="button" className="fcom-nav-add" onClick={() => setMode('new')}>+ New study group</button>
        <button type="button" className="fcom-nav-add is-quiet" onClick={() => setMode('join')}>Join with a code</button>
      </div>
    )
  }
  return (
    <form className="fcom-mini-form" onSubmit={(e) => void submit(e)}>
      <input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        aria-label={mode === 'new' ? 'Group name' : 'Invite code'}
        placeholder={mode === 'new' ? 'Group name' : '8-letter invite code'}
        maxLength={mode === 'new' ? 60 : 8}
        autoFocus
      />
      <div className="fcom-actions">
        <button type="submit" className="fcom-btn is-sm" disabled={busy || (mode === 'new' ? value.trim().length < 3 : value.trim().length !== 8)}>{mode === 'new' ? 'Create' : 'Join'}</button>
        <button type="button" className="fcom-text-btn" onClick={() => { setMode('none'); setError('') }}>Cancel</button>
      </div>
      {error && <p role="alert" className="fcom-error">{error}</p>}
    </form>
  )
}

function GroupPanel({ id, onLeft }: { id: number; onLeft: () => void }) {
  const [g, setG] = useState<Group | null>(null)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(false)
  const [session, setSession] = useState('')
  const [goal, setGoal] = useState('')
  useEffect(() => {
    let live = true
    reviewRequest<Group>('/community/groups/' + id)
      .then((r) => {
        if (!live) return
        setG(r)
        setSession(r.next_session || '')
        setGoal(String(r.weekly_goal))
      })
      .catch((e) => live && setError((e as Error).message))
    return () => {
      live = false
    }
  }, [id])
  if (error) return <p className="fcom-empty">{error}</p>
  if (!g) return <div className="fcom-skel is-dark" />
  const pct = Math.min(100, Math.round((g.answered_this_week / Math.max(1, g.weekly_goal)) * 100))

  async function save(e: FormEvent) {
    e.preventDefault()
    try {
      const r = await reviewRequest<Group>('/community/groups/' + id + '/settings', { next_session: session.trim() || null, weekly_goal: Number(goal) || g!.weekly_goal })
      setG(r)
      setEditing(false)
    } catch (err) {
      setError((err as Error).message)
    }
  }
  async function leave() {
    const owner = g!.role === 'owner'
    if (!window.confirm(owner ? 'Leaving closes this group for everyone. Close it?' : 'Leave this study group?')) return
    try {
      await reviewRequest('/community/groups/' + id + '/leave', {})
      onLeft()
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <section className="fcom-group">
      <div className="fcom-group-top">
        <span className="fcom-kicker is-gold">This week's group goal</span>
        <span className="fcom-group-meta">Private · {g.members.length} {g.members.length === 1 ? 'member' : 'members'}</span>
      </div>
      <strong className="fcom-group-score">
        {g.answered_this_week.toLocaleString('en-IN')} / {g.weekly_goal.toLocaleString('en-IN')} <span>questions answered together</span>
      </strong>
      <div className="fcom-group-bar" role="img" aria-label={pct + '% of the weekly goal'}><span style={{ width: pct + '%' }} /></div>
      <div className="fcom-group-members">
        {g.members.map((m, i) => (
          <div key={i} className="fcom-member">
            <span className="fcom-avatar is-sm"><Avatar look={m.avatar} initials={m.name.slice(0, 2).toUpperCase()} /></span>
            <span>
              {m.profile_id ? <Link to={'/creators/' + encodeURIComponent(m.profile_id)}>{m.name}</Link> : m.name}
              {m.is_you ? ' (you)' : ''}
              <small>{m.this_week} this week</small>
            </span>
          </div>
        ))}
      </div>
      {g.next_session && <p className="fcom-group-next">Next session: {g.next_session}</p>}
      {g.invite_code && <p className="fcom-group-next">Invite code: <code>{g.invite_code}</code> · share it with people you study with</p>}
      {editing ? (
        <form className="fcom-group-edit" onSubmit={(e) => void save(e)}>
          <label>Next session<input value={session} maxLength={140} onChange={(e) => setSession(e.target.value)} placeholder="Sunday 7 pm · UDC Paper II quick mock" /></label>
          <label>Weekly goal<input type="number" min={10} max={5000} value={goal} onChange={(e) => setGoal(e.target.value)} /></label>
          <button type="submit" className="fcom-btn is-gold is-sm">Save</button>
          <button type="button" className="fcom-text-btn is-light" onClick={() => setEditing(false)}>Cancel</button>
        </form>
      ) : (
        <div className="fcom-actions">
          {g.role === 'owner' && <button type="button" className="fcom-btn is-gold is-sm" onClick={() => setEditing(true)}>Edit goal & session</button>}
          <button type="button" className="fcom-text-btn is-light" onClick={() => void leave()}>{g.role === 'owner' ? 'Close group' : 'Leave group'}</button>
        </div>
      )}
      <p className="fcom-group-note">Members see each other's weekly answered count. Posts here are visible to members only.</p>
    </section>
  )
}
