import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  type ReactNode,
} from 'react'
import { Link } from 'react-router-dom'
import {
  DESK_FEED_EMOJIS,
  DESK_FEED_ROLES,
  DESK_FEED_TAGS,
  FINNA_CTA_PRESETS,
  compressFeedImage,
  createDeskPost,
  deleteDeskComment,
  deleteDeskPost,
  isDeskViewerSignedIn,
  listDeskComments,
  listDeskFeed,
  postDeskComment,
  reactDeskPost,
  recordDeskView,
  toggleDeskBookmark,
  updateDeskPost,
  voteDeskPoll,
  type DeskFeedComment,
  type DeskFeedEmoji,
  type DeskFeedImage,
  type DeskFeedKind,
  type DeskFeedPayload,
  type DeskFeedPost,
  type DeskFeedReplyRef,
  type DeskFeedRoleLabel,
} from '../lib/deskFeed'
import { copyText, registerBackHandler } from '../lib/nativeBridge'

interface Props {
  isStaff?: boolean
  retry?: number
}

type FeedFilter = 'all' | 'poll' | 'poster' | 'notes' | 'news' | 'saved'
type ComposerPreset = 'note' | 'poll' | 'poster'
type PublishMode = 'now' | 'draft' | 'schedule'

const PAGE_SIZE = 6
const INITIAL_VISIBLE = 3
const MAX_COMPOSER_IMAGES = 4
const POSTER_NAME_STORAGE_KEY = 'finna.desk_poster_name.v1'
const POSTER_ROLE_STORAGE_KEY = 'finna.desk_poster_role.v1'

const FILTER_CHIPS: readonly { id: FeedFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'poll', label: 'Quiz Polls' },
  { id: 'poster', label: 'Posters' },
  { id: 'notes', label: 'Notes & Tips' },
  { id: 'news', label: 'Updates' },
  { id: 'saved', label: 'Saved' },
] as const

const NEWS_TAGS = new Set(['Mizoram News', 'MPSC Notice'])
const TIP_TAGS = new Set(['Maths Trick', 'SSC Tip'])

function readSavedPosterName(): string {
  try {
    const raw = localStorage.getItem(POSTER_NAME_STORAGE_KEY)
    if (raw && raw.trim()) return raw.trim()
  } catch {
    // Ignore storage access errors
  }
  return 'Finna Desk'
}

function readSavedPosterRole(): DeskFeedRoleLabel {
  try {
    const raw = localStorage.getItem(POSTER_ROLE_STORAGE_KEY)
    if (raw && (DESK_FEED_ROLES as readonly string[]).includes(raw)) {
      return raw as DeskFeedRoleLabel
    }
  } catch {
    // Ignore storage access errors
  }
  return 'Admin'
}

function savePosterIdentity(name: string, role: DeskFeedRoleLabel): void {
  try {
    if (name.trim()) localStorage.setItem(POSTER_NAME_STORAGE_KEY, name.trim())
    localStorage.setItem(POSTER_ROLE_STORAGE_KEY, role)
  } catch {
    // Ignore storage quota errors
  }
}

function readInitialDeepLinkPostId(): string | null {
  if (typeof window === 'undefined' || !window.location?.search) return null
  try {
    const val = new URLSearchParams(window.location.search).get('post')
    return val && val.trim() ? val.trim() : null
  } catch {
    return null
  }
}

function clearDeepLinkUrlParam(): void {
  if (typeof window === 'undefined' || !window.location?.search || !window.history?.replaceState) {
    return
  }
  try {
    const url = new URL(window.location.href)
    if (!url.searchParams.has('post')) return
    url.searchParams.delete('post')
    const next = url.pathname + (url.search ? url.search : '') + (url.hash || '')
    window.history.replaceState(null, '', next)
  } catch {
    // Ignore URL manipulation errors in non-browser contexts
  }
}

function normalizePostImages(
  post: Pick<DeskFeedPost, 'image_data' | 'image_caption'> & { images?: DeskFeedImage[] },
): DeskFeedImage[] {
  if (Array.isArray(post.images) && post.images.length > 0) {
    return post.images
      .filter((img) => Boolean(img && img.data))
      .slice(0, MAX_COMPOSER_IMAGES)
      .map((img) => ({ data: img.data, caption: img.caption || '' }))
  }
  if (post.image_data) {
    return [{ data: post.image_data, caption: post.image_caption || '' }]
  }
  return []
}

function makeReplyRefFromPost(post: DeskFeedPost): DeskFeedReplyRef {
  const snippetSource = (post.body || post.poll_question || '').replace(/\s+/g, ' ').trim()
  return {
    id: post.id,
    poster_name: post.poster_name,
    title: post.title,
    snippet: snippetSource.length > 140 ? snippetSource.slice(0, 137) + '…' : snippetSource,
    has_image: normalizePostImages(post).length > 0,
  }
}

function isoToDatetimeLocal(iso: string | null | undefined): string {
  if (!iso) return ''
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`
}

function formatScheduleLabel(value: string): string {
  const dt = new Date(value)
  if (Number.isNaN(dt.getTime())) return value
  return dt.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  })
}

function monogramFor(name: string): string {
  const parts = (name || 'FD').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'FD'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

function avatarSlotFor(name: string): number {
  let hash = 0
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0
  }
  return Math.abs(hash) % 6
}

function formatPostTime(iso: string): string {
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) return ''
  const now = new Date()
  const diffMs = now.getTime() - dt.getTime()
  const diffMin = Math.floor(diffMs / 60000)
  if (diffMin >= 0 && diffMin < 1) return 'Just now'
  if (diffMin >= 1 && diffMin < 60) return `${diffMin}m ago`

  const istDay = (d: Date) =>
    d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
  const timeStr = dt.toLocaleTimeString('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  })

  if (istDay(dt) === istDay(now)) {
    const diffHr = Math.floor(diffMin / 60)
    if (diffHr >= 1 && diffHr <= 4) return `${diffHr}h ago`
    return `Today · ${timeStr.toUpperCase()}`
  }

  const yesterday = new Date(now.getTime() - 86400000)
  if (istDay(dt) === istDay(yesterday)) {
    return `Yesterday · ${timeStr.toUpperCase()}`
  }

  return dt.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    ...(dt.getUTCFullYear() !== now.getUTCFullYear() ? { year: 'numeric' } : {}),
    timeZone: 'Asia/Kolkata',
  })
}

function sourceHostLabel(url: string): string {
  try {
    const parsed = new URL(url)
    return parsed.hostname.replace(/^www\./i, '')
  } catch {
    return url
  }
}

function formatCreditDisplay(credit: string): string {
  const trimmed = credit.trim()
  if (!trimmed) return ''
  return /^credit\s*:/i.test(trimmed) ? trimmed : `Credit: ${trimmed}`
}

/**
 * Safely renders WhatsApp-style inline formatting (*bold*, _italic_, and
 * https://... links) plus preserved line breaks using pure React nodes.
 */
function renderRichLine(line: string, lineKey: string): ReactNode[] {
  const pattern = /(https?:\/\/[^\s<>()]+)|(\*[^*\n]+\*)|(_[^_\n]+_)/g
  const nodes: ReactNode[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null
  let tokenIdx = 0

  while ((match = pattern.exec(line)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(line.slice(lastIndex, match.index))
    }
    const [full, urlToken, boldToken, italicToken] = match
    if (urlToken) {
      const cleaned = urlToken.replace(/[.,;:!?)]+$/, '')
      const trailing = urlToken.slice(cleaned.length)
      nodes.push(
        <a
          key={`${lineKey}-u-${tokenIdx}`}
          href={cleaned}
          target="_blank"
          rel="noopener noreferrer"
          className="fhome-feed-inline-link"
        >
          {cleaned}
        </a>,
      )
      if (trailing) nodes.push(trailing)
    } else if (boldToken && boldToken.length > 2) {
      nodes.push(
        <strong key={`${lineKey}-b-${tokenIdx}`}>{boldToken.slice(1, -1)}</strong>,
      )
    } else if (italicToken && italicToken.length > 2) {
      nodes.push(
        <em key={`${lineKey}-i-${tokenIdx}`}>{italicToken.slice(1, -1)}</em>,
      )
    } else {
      nodes.push(full)
    }
    tokenIdx += 1
    lastIndex = match.index + full.length
  }

  if (lastIndex < line.length) {
    nodes.push(line.slice(lastIndex))
  }
  return nodes
}

function renderRichMessage(body: string): ReactNode {
  const lines = body.replace(/\r\n/g, '\n').split('\n')
  return lines.map((line, idx) => (
    <span key={idx}>
      {renderRichLine(line, `l${idx}`)}
      {idx < lines.length - 1 && <br />}
    </span>
  ))
}

function buildShareText(post: DeskFeedPost): string {
  const parts: string[] = []
  if (post.title) parts.push(`*${post.title}*`)
  if (post.body) parts.push(post.body)
  if (post.poll_question && post.poll_options.length >= 2) {
    const opts = post.poll_options
      .map((o, idx) => `${String.fromCharCode(65 + idx)}) ${o.text}`)
      .join('\n')
    parts.push(`Poll: ${post.poll_question}\n${opts}`)
  }
  if (post.credit_text) parts.push(formatCreditDisplay(post.credit_text))
  if (post.source_url) parts.push(post.source_url)
  parts.push(`https://study.hawayu.in/home?post=${encodeURIComponent(post.id)}`)
  parts.push(`— ${post.poster_name} via Finna Desk`)
  return parts.join('\n\n')
}

function sortPosts(items: DeskFeedPost[]): DeskFeedPost[] {
  return [...items].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    const ta = Date.parse(a.created_at) || 0
    const tb = Date.parse(b.created_at) || 0
    if (tb !== ta) return tb - ta
    return b.id.localeCompare(a.id)
  })
}

async function fetchFeedPage(
  filter: FeedFilter,
  offset: number,
  query: string,
  deepLinkPostId: string | null,
): Promise<{ items: DeskFeedPost[]; hasMore: boolean }> {
  if (deepLinkPostId) {
    const res = await listDeskFeed({ post_id: deepLinkPostId })
    return { items: res.items, hasMore: false }
  }
  const q = query.trim() || undefined
  if (filter === 'saved') {
    const res = await listDeskFeed({ limit: PAGE_SIZE, offset, saved_only: true, q })
    return { items: res.items, hasMore: res.has_more }
  }
  if (filter === 'notes') {
    const [notesRes, tipsRes] = await Promise.all([
      listDeskFeed({ limit: PAGE_SIZE, offset, kind: 'note', q }),
      listDeskFeed({ limit: PAGE_SIZE, offset, kind: 'tip', q }),
    ])
    const byId = new Map<string, DeskFeedPost>()
    for (const item of [...notesRes.items, ...tipsRes.items]) {
      byId.set(item.id, item)
    }
    return {
      items: sortPosts(Array.from(byId.values())),
      hasMore: notesRes.has_more || tipsRes.has_more,
    }
  }
  const kind: DeskFeedKind | undefined = filter === 'all' ? undefined : filter
  const res = await listDeskFeed({ limit: PAGE_SIZE, offset, kind, q })
  return { items: res.items, hasMore: res.has_more }
}

function DeskQuoteCard({ replyTo }: { replyTo: DeskFeedReplyRef }) {
  return (
    <div className="fhome-feed-quote">
      <div className="fhome-feed-quote-head">
        <span className="fhome-feed-quote-author">{replyTo.poster_name}</span>
        {replyTo.has_image && <span className="fhome-feed-quote-badge">Photo</span>}
      </div>
      {replyTo.title && <div className="fhome-feed-quote-title">{replyTo.title}</div>}
      {replyTo.snippet && <div className="fhome-feed-quote-snippet">{replyTo.snippet}</div>}
    </div>
  )
}

function DeskImageCarousel({
  images,
  title,
  onOpenLightbox,
}: {
  images: DeskFeedImage[]
  title: string
  onOpenLightbox?: (index: number) => void
}) {
  const [slideIndex, setSlideIndex] = useState(0)

  useEffect(() => {
    if (slideIndex >= images.length) {
      setSlideIndex(Math.max(0, images.length - 1))
    }
  }, [images.length, slideIndex])

  if (images.length === 0) return null

  const safeIndex = Math.min(slideIndex, images.length - 1)
  const active = images[safeIndex]
  const multi = images.length > 1

  const handlePrev = () => {
    setSlideIndex((i) => (i <= 0 ? images.length - 1 : i - 1))
  }
  const handleNext = () => {
    setSlideIndex((i) => (i >= images.length - 1 ? 0 : i + 1))
  }

  return (
    <figure className={'fhome-feed-figure' + (multi ? ' is-carousel' : '')}>
      <div className="fhome-carousel-stage">
        {onOpenLightbox ? (
          <button
            type="button"
            className="fhome-feed-img-btn"
            aria-label={
              active.caption
                ? `View full image: ${active.caption}`
                : multi
                  ? `View full image ${safeIndex + 1} of ${images.length}`
                  : 'View full image'
            }
            onClick={() => onOpenLightbox(safeIndex)}
          >
            <img
              src={active.data}
              alt={active.caption || title || 'Study channel attachment'}
              className="fhome-feed-img"
              loading="lazy"
            />
            <span className="fhome-feed-img-hint" aria-hidden="true">
              Tap to zoom
            </span>
          </button>
        ) : (
          <div className="fhome-feed-img-btn is-static">
            <img
              src={active.data}
              alt={active.caption || title || 'Preview attachment'}
              className="fhome-feed-img"
            />
          </div>
        )}

        {multi && (
          <>
            <span className="fhome-carousel-counter" aria-live="polite">
              {safeIndex + 1} / {images.length}
            </span>
            <button
              type="button"
              className="fhome-carousel-nav is-prev"
              aria-label="Previous slide"
              onClick={handlePrev}
            >
              ‹
            </button>
            <button
              type="button"
              className="fhome-carousel-nav is-next"
              aria-label="Next slide"
              onClick={handleNext}
            >
              ›
            </button>
          </>
        )}
      </div>

      {multi && (
        <div className="fhome-carousel-dots" role="tablist" aria-label="Image slides">
          {images.map((_, idx) => (
            <button
              key={idx}
              type="button"
              role="tab"
              aria-selected={idx === safeIndex}
              aria-label={`Slide ${idx + 1} of ${images.length}`}
              className={'fhome-carousel-dot' + (idx === safeIndex ? ' is-active' : '')}
              onClick={() => setSlideIndex(idx)}
            />
          ))}
        </div>
      )}

      {active.caption && (
        <figcaption className="fhome-feed-caption">{active.caption}</figcaption>
      )}
    </figure>
  )
}

function DeskCommentsDrawer({
  post,
  showStaffControls,
  onCountChange,
}: {
  post: DeskFeedPost
  showStaffControls: boolean
  onCountChange: (postId: string, nextCount: number) => void
}) {
  const [comments, setComments] = useState<DeskFeedComment[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [signedIn, setSignedIn] = useState<boolean>(showStaffControls)
  const [draft, setDraft] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const loadComments = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await listDeskComments(post.id)
      setComments(res.items)
      onCountChange(post.id, res.total)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load comments.')
    } finally {
      setLoading(false)
    }
  }, [onCountChange, post.id])

  useEffect(() => {
    void loadComments()
    if (!showStaffControls && typeof isDeskViewerSignedIn === 'function') {
      void isDeskViewerSignedIn().then((ok) => setSignedIn(ok))
    } else if (showStaffControls) {
      setSignedIn(true)
    }
  }, [loadComments, showStaffControls])

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const clean = draft.trim()
    if (!clean || submitting) return
    setSubmitting(true)
    setError(null)
    try {
      const created = await postDeskComment(post.id, clean)
      setComments((curr) => {
        const next = [...curr, created]
        onCountChange(post.id, next.length)
        return next
      })
      setDraft('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not post comment.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleDelete = async (commentId: string) => {
    setDeletingId(commentId)
    setError(null)
    try {
      await deleteDeskComment(commentId)
      setComments((curr) => {
        const next = curr.filter((c) => c.id !== commentId)
        onCountChange(post.id, next.length)
        return next
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete comment.')
    } finally {
      setDeletingId(null)
    }
  }

  const canReply = Boolean(post.allow_comments || showStaffControls)

  return (
    <div className="fhome-comments-drawer" aria-label="Comments">
      {error && (
        <div className="fhome-comments-error" role="alert">
          <span>{error}</span>
          <button type="button" className="fhome-link" onClick={() => void loadComments()}>
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <p className="fhome-comments-status">Loading comments…</p>
      ) : comments.length === 0 ? (
        <p className="fhome-comments-status">
          {canReply ? 'No comments yet — be the first to reply.' : 'No comments on this post.'}
        </p>
      ) : (
        <ul className="fhome-comments-list">
          {comments.map((c) => (
            <li key={c.id} className="fhome-comment-item">
              <div className="fhome-comment-head">
                <div className="fhome-comment-author-row">
                  <span className="fhome-comment-author">{c.author_name}</span>
                  {c.is_staff && <span className="fhome-comment-staff-pill">Staff</span>}
                  <time className="fhome-comment-time" dateTime={c.created_at}>
                    {formatPostTime(c.created_at)}
                  </time>
                </div>
                {showStaffControls && (
                  <button
                    type="button"
                    className="fhome-feed-staff-btn is-quiet-danger"
                    disabled={deletingId === c.id}
                    onClick={() => void handleDelete(c.id)}
                  >
                    {deletingId === c.id ? 'Removing…' : 'Delete'}
                  </button>
                )}
              </div>
              <div className="fhome-comment-body">{renderRichMessage(c.body)}</div>
            </li>
          ))}
        </ul>
      )}

      {canReply ? (
        signedIn || showStaffControls ? (
          <form className="fhome-comment-form" onSubmit={(e) => void handleSubmit(e)}>
            <input
              type="text"
              className="fhome-field-input fhome-comment-input"
              value={draft}
              maxLength={600}
              disabled={submitting}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Write a helpful reply or question…"
              aria-label="Add a comment"
            />
            <button
              type="submit"
              className="fhome-feed-new-btn fhome-comment-submit"
              disabled={submitting || !draft.trim()}
            >
              {submitting ? 'Sending…' : 'Send'}
            </button>
          </form>
        ) : (
          <p className="fhome-comments-signin">
            <Link to="/login" className="fhome-feed-inline-link">
              Sign in
            </Link>{' '}
            to join the discussion on this post.
          </p>
        )
      ) : (
        <p className="fhome-comments-status">Comments are closed on this post.</p>
      )}
    </div>
  )
}

export default function HomeDeskFeed({ isStaff = false, retry = 0 }: Props) {
  const [filter, setFilter] = useState<FeedFilter>('all')
  const [searchInput, setSearchInput] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [deepLinkPostId, setDeepLinkPostId] = useState<string | null>(() =>
    readInitialDeepLinkPostId(),
  )
  const [posts, setPosts] = useState<DeskFeedPost[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [offset, setOffset] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [statusNotice, setStatusNotice] = useState<string | null>(null)
  const [lightbox, setLightbox] = useState<{
    images: DeskFeedImage[]
    index: number
    title: string
  } | null>(null)
  const [composerOpen, setComposerOpen] = useState(false)
  const [editingPost, setEditingPost] = useState<DeskFeedPost | null>(null)
  const [replyToPost, setReplyToPost] = useState<DeskFeedPost | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [busyPostId, setBusyPostId] = useState<string | null>(null)
  const [learnerPreview, setLearnerPreview] = useState(false)
  const [expandedStream, setExpandedStream] = useState(false)
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_VISIBLE)
  const [openCommentsIds, setOpenCommentsIds] = useState<Record<string, boolean>>({})

  const viewedIdsRef = useRef<Set<string>>(new Set())

  const showStaffControls = isStaff && !learnerPreview
  const visiblePosts = expandedStream ? posts : posts.slice(0, visibleLimit)
  const hiddenLoadedCount = Math.max(0, posts.length - visiblePosts.length)

  // Debounce channel search input by 250ms
  useEffect(() => {
    const trimmed = searchInput.trim()
    if (trimmed === debouncedQuery) return
    const timer = window.setTimeout(() => {
      setDebouncedQuery(trimmed)
    }, 250)
    return () => window.clearTimeout(timer)
  }, [searchInput, debouncedQuery])

  const loadInitial = useCallback(
    async (activeFilter: FeedFilter, activeQuery: string, activePostId: string | null) => {
      setLoading(true)
      setError(null)
      try {
        const res = await fetchFeedPage(activeFilter, 0, activeQuery, activePostId)
        setPosts(res.items)
        setHasMore(res.hasMore)
        setOffset(PAGE_SIZE)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Study channel could not load right now.')
      } finally {
        setLoading(false)
      }
    },
    [],
  )

  useEffect(() => {
    let live = true
    setLoading(true)
    setError(null)
    setVisibleLimit(INITIAL_VISIBLE)
    setExpandedStream(false)
    fetchFeedPage(filter, 0, debouncedQuery, deepLinkPostId)
      .then((res) => {
        if (!live) return
        setPosts(res.items)
        setHasMore(res.hasMore)
        setOffset(PAGE_SIZE)
      })
      .catch((err) => {
        if (!live) return
        setError(err instanceof Error ? err.message : 'Study channel could not load right now.')
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    return () => {
      live = false
    }
  }, [filter, debouncedQuery, deepLinkPostId, retry])

  // Record views once per session as posts become visible
  useEffect(() => {
    if (loading || typeof recordDeskView !== 'function') return
    for (const post of visiblePosts) {
      if (!viewedIdsRef.current.has(post.id)) {
        viewedIdsRef.current.add(post.id)
        void recordDeskView(post.id)
      }
    }
  }, [loading, visiblePosts])

  const handleLoadMore = async () => {
    if (loadingMore || !hasMore || deepLinkPostId) return
    setLoadingMore(true)
    setActionError(null)
    try {
      const res = await fetchFeedPage(filter, offset, debouncedQuery, null)
      setPosts((prev) => {
        const seen = new Set(prev.map((p) => p.id))
        const next = [...prev, ...res.items.filter((p) => !seen.has(p.id))]
        return filter === 'notes' ? sortPosts(next) : next
      })
      setHasMore(res.hasMore)
      setOffset((o) => o + PAGE_SIZE)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not load older posts.')
    } finally {
      setLoadingMore(false)
    }
  }

  const handleVote = async (post: DeskFeedPost, optionIndex: number) => {
    setActionError(null)
    const prevSnapshot = post
    const alreadyVoted = post.my_vote
    const nextTotal = alreadyVoted === null ? post.poll_total_votes + 1 : post.poll_total_votes
    const optimisticOptions = post.poll_options.map((opt) => {
      let votes = opt.votes
      if (alreadyVoted === opt.index && alreadyVoted !== optionIndex) {
        votes = Math.max(0, votes - 1)
      }
      if (opt.index === optionIndex && alreadyVoted !== optionIndex) {
        votes += 1
      }
      const pct = nextTotal > 0 ? Math.round((votes * 100) / nextTotal) : 0
      return { ...opt, votes, pct }
    })

    setPosts((curr) =>
      curr.map((p) =>
        p.id === post.id
          ? {
              ...p,
              my_vote: optionIndex,
              poll_options: optimisticOptions,
              poll_total_votes: nextTotal,
            }
          : p,
      ),
    )

    try {
      const res = await voteDeskPoll(post.id, optionIndex)
      setPosts((curr) =>
        curr.map((p) =>
          p.id === post.id
            ? {
                ...p,
                my_vote: res.my_vote,
                poll_options: res.poll_options,
                poll_total_votes: res.poll_total_votes,
                is_quiz_poll: res.is_quiz_poll,
                poll_correct_index: res.poll_correct_index,
                poll_explanation: res.poll_explanation,
              }
            : p,
        ),
      )
    } catch (err) {
      setPosts((curr) => curr.map((p) => (p.id === post.id ? prevSnapshot : p)))
      setActionError(err instanceof Error ? err.message : 'Could not save your vote.')
    }
  }

  const handleReact = async (post: DeskFeedPost, emoji: DeskFeedEmoji) => {
    setActionError(null)
    const prevSnapshot = post
    const hasReacted = post.my_reactions.includes(emoji)
    const nextMyReactions = hasReacted
      ? post.my_reactions.filter((e) => e !== emoji)
      : [...post.my_reactions, emoji]
    const nextReactions = {
      ...post.reactions,
      [emoji]: Math.max(0, (post.reactions[emoji] || 0) + (hasReacted ? -1 : 1)),
    }

    setPosts((curr) =>
      curr.map((p) =>
        p.id === post.id
          ? { ...p, reactions: nextReactions, my_reactions: nextMyReactions }
          : p,
      ),
    )

    try {
      const res = await reactDeskPost(post.id, emoji)
      setPosts((curr) =>
        curr.map((p) =>
          p.id === post.id
            ? { ...p, reactions: res.reactions, my_reactions: res.my_reactions }
            : p,
        ),
      )
    } catch (err) {
      setPosts((curr) => curr.map((p) => (p.id === post.id ? prevSnapshot : p)))
      setActionError(err instanceof Error ? err.message : 'Could not save your reaction.')
    }
  }

  const handleBookmark = async (post: DeskFeedPost) => {
    if (typeof toggleDeskBookmark !== 'function') return
    setActionError(null)
    const prevSnapshot = post
    const nextSaved = !post.is_saved
    setPosts((curr) =>
      curr.map((p) => (p.id === post.id ? { ...p, is_saved: nextSaved } : p)),
    )
    try {
      const res = await toggleDeskBookmark(post.id)
      setPosts((curr) => {
        if (filter === 'saved' && !res.is_saved) {
          return curr.filter((p) => p.id !== post.id)
        }
        return curr.map((p) => (p.id === post.id ? { ...p, is_saved: res.is_saved } : p))
      })
    } catch (err) {
      setPosts((curr) => curr.map((p) => (p.id === post.id ? prevSnapshot : p)))
      setActionError(err instanceof Error ? err.message : 'Could not update saved state.')
    }
  }

  const handleCopyShare = async (post: DeskFeedPost) => {
    const ok = await copyText(buildShareText(post))
    if (ok) {
      setCopiedId(post.id)
      window.setTimeout(() => {
        setCopiedId((curr) => (curr === post.id ? null : curr))
      }, 2000)
    }
  }

  const handleTogglePin = async (post: DeskFeedPost) => {
    setBusyPostId(post.id)
    setActionError(null)
    try {
      const updated = await updateDeskPost(post.id, { pinned: !post.pinned })
      setPosts((curr) => sortPosts(curr.map((p) => (p.id === updated.id ? updated : p))))
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not update pin state.')
    } finally {
      setBusyPostId(null)
    }
  }

  const handleDelete = async (post: DeskFeedPost) => {
    setBusyPostId(post.id)
    setActionError(null)
    try {
      await deleteDeskPost(post.id)
      setPosts((curr) => curr.filter((p) => p.id !== post.id))
      setConfirmDeleteId(null)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not delete post.')
    } finally {
      setBusyPostId(null)
    }
  }

  const handleCommentCountChange = useCallback((postId: string, nextCount: number) => {
    setPosts((curr) =>
      curr.map((p) => (p.id === postId ? { ...p, comment_count: nextCount } : p)),
    )
  }, [])

  const handleSavedPost = (saved: DeskFeedPost, isEdit: boolean) => {
    const isScheduledFuture = Boolean(
      saved.publish_at && Date.parse(saved.publish_at) > Date.now(),
    )
    const isLivePublic = Boolean(saved.published) && !isScheduledFuture

    if (!isLivePublic) {
      setPosts((curr) => curr.filter((p) => p.id !== saved.id))
      setStatusNotice(
        !saved.published
          ? 'Saved as draft. Manage drafts any time in Manage all.'
          : `Scheduled for ${formatScheduleLabel(saved.publish_at!)}. Manage scheduled posts in Manage all.`,
      )
      setComposerOpen(false)
      setEditingPost(null)
      setReplyToPost(null)
      return
    }

    setStatusNotice(null)
    const matchesFilter =
      filter === 'all' ||
      (filter === 'saved'
        ? Boolean(saved.is_saved)
        : filter === 'notes'
          ? saved.kind === 'note' || saved.kind === 'tip'
          : saved.kind === filter)

    setPosts((curr) => {
      if (isEdit) {
        if (!matchesFilter) return curr.filter((p) => p.id !== saved.id)
        return sortPosts(curr.map((p) => (p.id === saved.id ? saved : p)))
      }
      if (!matchesFilter) return curr
      return sortPosts([saved, ...curr.filter((p) => p.id !== saved.id)])
    })
    if (!matchesFilter && !isEdit) {
      setFilter('all')
    }
    setComposerOpen(false)
    setEditingPost(null)
    setReplyToPost(null)
  }

  const handleExitDeepLink = () => {
    clearDeepLinkUrlParam()
    setDeepLinkPostId(null)
  }

  return (
    <section className="fhome-panel fhome-feed-panel" aria-labelledby="home-desk-feed-heading">
      <div className="fhome-panel-head">
        <div>
          <span className="fhome-eyebrow fhome-eyebrow--channel">
            Finna Desk · Study Channel
          </span>
          <h2 id="home-desk-feed-heading" className="fhome-panel-title">
            Study tricks, polls &amp; posters
          </h2>
          <p className="fhome-panel-sub">
            Short tricks, quick quiz polls, visual study posters &amp; highlights from the Finna team — separate from{' '}
            <Link to="/daily-brief" className="fhome-feed-inline-link">
              Today’s Current Affairs
            </Link>
            .
          </p>
        </div>
        {isStaff && (
          <div className="fhome-panel-actions">
            <button
              type="button"
              aria-pressed={learnerPreview}
              className={'fhome-feed-preview-btn' + (learnerPreview ? ' is-active' : '')}
              onClick={() => {
                setLearnerPreview((v) => !v)
                setConfirmDeleteId(null)
              }}
            >
              {learnerPreview ? '← Back to Admin view' : 'Preview as learner'}
            </button>
            {showStaffControls && (
              <>
                <Link to="/admin/bank?tab=desk-channel" className="fhome-feed-staff-btn">
                  Manage all
                </Link>
                <button
                  type="button"
                  className="fhome-feed-new-btn"
                  onClick={() => {
                    setEditingPost(null)
                    setReplyToPost(null)
                    setComposerOpen(true)
                  }}
                >
                  + Post to channel
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {isStaff && learnerPreview && (
        <div className="fhome-feed-preview-banner" role="status">
          <span>
            <strong>Learner view preview:</strong> admin post, quote, pin, edit &amp; delete controls are hidden — this is exactly what students see.
          </span>
          <button
            type="button"
            className="fhome-feed-staff-btn"
            onClick={() => setLearnerPreview(false)}
          >
            Exit preview
          </button>
        </div>
      )}

      {deepLinkPostId && (
        <div className="fhome-feed-deeplink-banner" role="status">
          <span>
            <strong>Showing shared post</strong> — opened from a direct Finna Desk link.
          </span>
          <button
            type="button"
            className="fhome-feed-staff-btn"
            onClick={handleExitDeepLink}
          >
            Show full channel
          </button>
        </div>
      )}

      {statusNotice && (
        <div className="fhome-feed-preview-banner" role="status">
          <span>{statusNotice}</span>
          <button
            type="button"
            className="fhome-feed-staff-btn"
            onClick={() => setStatusNotice(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Channel Filter Chips + Compact Search */}
      <div className="fhome-feed-toolbar">
        <div className="fhome-filter-row" role="group" aria-label="Filter study channel">
          {FILTER_CHIPS.map((chip) => (
            <button
              key={chip.id}
              type="button"
              aria-pressed={!deepLinkPostId && filter === chip.id}
              className={
                'fhome-cadre-pill' + (!deepLinkPostId && filter === chip.id ? ' is-active' : '')
              }
              onClick={() => {
                if (deepLinkPostId) handleExitDeepLink()
                setFilter(chip.id)
              }}
            >
              {chip.label}
            </button>
          ))}
        </div>

        <div className="fhome-feed-search">
          <span className="fhome-feed-search-icon" aria-hidden="true">
            ⌕
          </span>
          <input
            type="search"
            className="fhome-feed-search-input"
            value={searchInput}
            aria-label="Search study channel"
            placeholder="Search tricks, polls, posters…"
            onChange={(e) => {
              if (deepLinkPostId) handleExitDeepLink()
              setSearchInput(e.target.value)
            }}
          />
          {searchInput && (
            <button
              type="button"
              className="fhome-feed-search-clear"
              aria-label="Clear search"
              onClick={() => {
                setSearchInput('')
                setDebouncedQuery('')
              }}
            >
              ×
            </button>
          )}
        </div>
      </div>

      {actionError && (
        <div className="fhome-feed-alert" role="alert">
          <span>{actionError}</span>
          <button
            type="button"
            className="fhome-feed-alert-close"
            aria-label="Dismiss message"
            onClick={() => setActionError(null)}
          >
            ×
          </button>
        </div>
      )}

      {/* Feed Stream */}
      {loading ? (
        <div className="fhome-feed-list" aria-hidden="true">
          {[1, 2].map((i) => (
            <div key={i} className="fhome-feed-card fhome-skel fhome-feed-skel" />
          ))}
        </div>
      ) : error ? (
        <div className="fhome-empty-box">
          <p>{error}</p>
          <button
            type="button"
            className="fhome-link"
            onClick={() => void loadInitial(filter, debouncedQuery, deepLinkPostId)}
          >
            Try again
          </button>
        </div>
      ) : posts.length === 0 ? (
        <div className="fhome-empty-box">
          {deepLinkPostId ? (
            <>
              <p>That shared post is no longer available.</p>
              <button type="button" className="fhome-link" onClick={handleExitDeepLink}>
                Show full channel
              </button>
            </>
          ) : debouncedQuery ? (
            <>
              <p>No channel posts matched “{debouncedQuery}”.</p>
              <button
                type="button"
                className="fhome-link"
                onClick={() => {
                  setSearchInput('')
                  setDebouncedQuery('')
                }}
              >
                Clear search
              </button>
            </>
          ) : filter === 'saved' ? (
            <>
              <p>You haven’t saved any Finna Desk posts yet.</p>
              <button type="button" className="fhome-link" onClick={() => setFilter('all')}>
                Browse all channel posts
              </button>
            </>
          ) : filter !== 'all' ? (
            <>
              <p>No posts in this category yet.</p>
              <button type="button" className="fhome-link" onClick={() => setFilter('all')}>
                Show all channel posts
              </button>
            </>
          ) : showStaffControls ? (
            <>
              <p>Your study channel is ready for its first post.</p>
              <button
                type="button"
                className="fhome-link"
                onClick={() => {
                  setEditingPost(null)
                  setReplyToPost(null)
                  setComposerOpen(true)
                }}
              >
                Publish your first study note, poll or poster →
              </button>
            </>
          ) : (
            <p>
              Fresh study notes, quiz polls and posters from the Finna desk will appear here soon.
            </p>
          )}
        </div>
      ) : (
        <div className={'fhome-feed-viewport' + (expandedStream ? ' is-expanded' : '')}>
          <div className="fhome-feed-list">
            {visiblePosts.map((post) => {
              const hasPoll = Boolean(post.poll_question && post.poll_options.length >= 2)
              const hasVoted = post.my_vote !== null
              const isBusy = busyPostId === post.id
              const slot = avatarSlotFor(post.poster_name)
              const postImages = normalizePostImages(post)
              const commentCount = post.comment_count ?? 0
              const showCommentsToggle = Boolean(post.allow_comments || commentCount > 0)
              const commentsOpen = Boolean(openCommentsIds[post.id])
              const hasCta = Boolean(
                post.cta_label && post.cta_path && post.cta_path.startsWith('/'),
              )

              return (
                <article
                  key={post.id}
                  className={
                    'fhome-feed-card' +
                    (post.pinned ? ' is-pinned' : '') +
                    (deepLinkPostId === post.id ? ' is-highlighted' : '')
                  }
                >
                  {/* Author & Attribution Row */}
                  <div className="fhome-feed-head">
                    <div className="fhome-feed-author">
                      <span
                        className={`fhome-feed-avatar fh-slot-${slot}`}
                        aria-hidden="true"
                      >
                        {monogramFor(post.poster_name)}
                      </span>
                      <div className="fhome-feed-author-meta">
                        <div className="fhome-feed-author-top">
                          <span className="fhome-feed-poster">{post.poster_name}</span>
                          <span className="fhome-feed-role">{post.poster_role}</span>
                          {post.tag && <span className="fhome-feed-tag">{post.tag}</span>}
                          {post.pinned && <span className="fhome-feed-pin-pill">Pinned</span>}
                        </div>
                        <div className="fhome-feed-time-row">
                          <time className="fhome-feed-time" dateTime={post.created_at}>
                            {formatPostTime(post.created_at)}
                          </time>
                          {showStaffControls && typeof post.view_count === 'number' && (
                            <span className="fhome-feed-views">
                              · {post.view_count.toLocaleString('en-IN')}{' '}
                              {post.view_count === 1 ? 'view' : 'views'}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {showStaffControls && (
                      <div className="fhome-feed-staff-actions">
                        <button
                          type="button"
                          className="fhome-feed-staff-btn"
                          disabled={isBusy}
                          onClick={() => {
                            setEditingPost(null)
                            setReplyToPost(post)
                            setComposerOpen(true)
                          }}
                        >
                          Quote
                        </button>
                        <button
                          type="button"
                          className="fhome-feed-staff-btn"
                          disabled={isBusy}
                          onClick={() => void handleTogglePin(post)}
                        >
                          {post.pinned ? 'Unpin' : 'Pin'}
                        </button>
                        <button
                          type="button"
                          className="fhome-feed-staff-btn"
                          disabled={isBusy}
                          onClick={() => {
                            setReplyToPost(null)
                            setEditingPost(post)
                            setComposerOpen(true)
                          }}
                        >
                          Edit
                        </button>
                        {confirmDeleteId === post.id ? (
                          <>
                            <button
                              type="button"
                              className="fhome-feed-staff-btn is-danger"
                              disabled={isBusy}
                              onClick={() => void handleDelete(post)}
                            >
                              {isBusy ? 'Deleting…' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              className="fhome-feed-staff-btn"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="fhome-feed-staff-btn is-quiet-danger"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteId(post.id)}
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Quoted Parent Follow-Up */}
                  {post.reply_to && <DeskQuoteCard replyTo={post.reply_to} />}

                  {/* Poster / Multi-Image Carousel */}
                  {postImages.length > 0 && (
                    <DeskImageCarousel
                      images={postImages}
                      title={post.title || post.poster_name}
                      onOpenLightbox={(idx) =>
                        setLightbox({
                          images: postImages,
                          index: idx,
                          title: post.title || post.poster_name,
                        })
                      }
                    />
                  )}

                  {/* Title & Rich WhatsApp-style Message Body */}
                  {post.title && <h3 className="fhome-feed-title">{post.title}</h3>}
                  {post.body && (
                    <div className="fhome-feed-body">{renderRichMessage(post.body)}</div>
                  )}

                  {/* Interactive Poll / Quiz Poll */}
                  {hasPoll && (
                    <div
                      className={
                        'fhome-poll-box' + (post.is_quiz_poll ? ' is-quiz' : '')
                      }
                    >
                      <div className="fhome-poll-head">
                        <span className="fhome-poll-question">{post.poll_question}</span>
                        <span
                          className={
                            'fhome-poll-badge' + (post.is_quiz_poll ? ' is-quiz' : '')
                          }
                        >
                          {post.is_quiz_poll ? 'Quiz poll' : 'Poll'}
                        </span>
                      </div>

                      <div className="fhome-poll-options" role="group" aria-label={post.poll_question}>
                        {post.poll_options.map((opt) => {
                          const isMine = post.my_vote === opt.index
                          const showAnswer =
                            hasVoted &&
                            post.is_quiz_poll &&
                            post.poll_correct_index !== null
                          const isCorrect =
                            showAnswer && post.poll_correct_index === opt.index
                          const isWrongPick = showAnswer && isMine && !isCorrect

                          const cls = [
                            'fhome-poll-opt',
                            hasVoted ? 'has-voted' : '',
                            isMine ? 'is-chosen' : '',
                            isCorrect ? 'is-correct' : '',
                            isWrongPick ? 'is-wrong' : '',
                          ]
                            .filter(Boolean)
                            .join(' ')

                          return (
                            <button
                              key={opt.index}
                              type="button"
                              className={cls}
                              aria-pressed={isMine}
                              onClick={() => void handleVote(post, opt.index)}
                            >
                              <span
                                className="fhome-poll-fill"
                                style={{ width: hasVoted ? `${opt.pct}%` : '0%' }}
                                aria-hidden="true"
                              />
                              <span className="fhome-poll-opt-inner">
                                <span className="fhome-poll-opt-left">
                                  <span className="fhome-poll-opt-mark" aria-hidden="true">
                                    {isCorrect
                                      ? '✓'
                                      : isWrongPick
                                        ? '✕'
                                        : isMine
                                          ? '✓'
                                          : String.fromCharCode(65 + opt.index)}
                                  </span>
                                  <span className="fhome-poll-opt-text">{opt.text}</span>
                                </span>
                                {hasVoted && (
                                  <span className="fhome-poll-opt-stat">
                                    <strong>{opt.pct}%</strong>
                                    <span>({opt.votes})</span>
                                  </span>
                                )}
                              </span>
                            </button>
                          )
                        })}
                      </div>

                      <div className="fhome-poll-foot">
                        <span>
                          {post.poll_total_votes === 0
                            ? 'Be the first to vote'
                            : `${post.poll_total_votes.toLocaleString('en-IN')} ${
                                post.poll_total_votes === 1 ? 'vote' : 'votes'
                              }`}
                        </span>
                        {post.is_quiz_poll && !hasVoted && (
                          <span>Tap an option to check the answer</span>
                        )}
                        {hasVoted && post.is_quiz_poll && post.poll_correct_index !== null && (
                          <span
                            className={
                              post.my_vote === post.poll_correct_index
                                ? 'fhome-poll-verdict is-right'
                                : 'fhome-poll-verdict is-wrong'
                            }
                          >
                            {post.my_vote === post.poll_correct_index
                              ? 'Spot on ✓'
                              : `Answer: ${String.fromCharCode(65 + post.poll_correct_index)}`}
                          </span>
                        )}
                      </div>

                      {hasVoted && post.is_quiz_poll && post.poll_explanation && (
                        <div className="fhome-poll-explain">
                          <span className="fhome-poll-explain-label">Worked note</span>
                          <div className="fhome-poll-explain-body">
                            {renderRichMessage(post.poll_explanation)}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Finna Internal Study CTA */}
                  {hasCta && (
                    <Link to={post.cta_path} className="fhome-feed-cta">
                      <span className="fhome-feed-cta-copy">
                        <span className="fhome-feed-cta-kicker">Finna Study Link</span>
                        <span className="fhome-feed-cta-label">{post.cta_label}</span>
                      </span>
                      <span className="fhome-feed-cta-arrow" aria-hidden="true">
                        →
                      </span>
                    </Link>
                  )}

                  {/* Source Link Preview & Credit Strip */}
                  {(post.source_url || post.credit_text) && (
                    <div className="fhome-feed-provenance">
                      {post.source_url && (
                        <a
                          href={post.source_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="fhome-feed-source-pill"
                        >
                          <span>{sourceHostLabel(post.source_url)}</span>
                          <span aria-hidden="true">↗</span>
                        </a>
                      )}
                      {post.credit_text && (
                        <span className="fhome-feed-credit">
                          {formatCreditDisplay(post.credit_text)}
                        </span>
                      )}
                    </div>
                  )}

                  {/* Bottom Engagement Bar */}
                  <div className="fhome-feed-engage">
                    <div className="fhome-feed-reactions" role="group" aria-label="Reactions">
                      {DESK_FEED_EMOJIS.map((item) => {
                        const count = post.reactions[item.key] || 0
                        const active = post.my_reactions.includes(item.key)
                        return (
                          <button
                            key={item.key}
                            type="button"
                            aria-pressed={active}
                            aria-label={`${item.label}${count > 0 ? `, ${count}` : ''}`}
                            className={
                              'fhome-react-pill' +
                              (active ? ' is-active' : '') +
                              (count === 0 ? ' is-empty' : '')
                            }
                            onClick={() => void handleReact(post, item.key)}
                          >
                            <span aria-hidden="true">{item.symbol}</span>
                            {count > 0 && <span className="fhome-react-count">{count}</span>}
                          </button>
                        )
                      })}
                    </div>

                    <div className="fhome-feed-engage-actions">
                      {showCommentsToggle && (
                        <button
                          type="button"
                          aria-expanded={commentsOpen}
                          className={
                            'fhome-feed-comments-btn' + (commentsOpen ? ' is-active' : '')
                          }
                          onClick={() =>
                            setOpenCommentsIds((curr) => ({
                              ...curr,
                              [post.id]: !curr[post.id],
                            }))
                          }
                        >
                          💬 Comments{commentCount > 0 ? ` (${commentCount})` : ''}
                        </button>
                      )}

                      <button
                        type="button"
                        aria-pressed={Boolean(post.is_saved)}
                        className={
                          'fhome-feed-bookmark' + (post.is_saved ? ' is-saved' : '')
                        }
                        onClick={() => void handleBookmark(post)}
                      >
                        {post.is_saved ? '★ Saved' : '☆ Save'}
                      </button>

                      <button
                        type="button"
                        className={'fhome-feed-share' + (copiedId === post.id ? ' is-copied' : '')}
                        onClick={() => void handleCopyShare(post)}
                      >
                        {copiedId === post.id ? 'Copied ✓' : 'Copy / Share'}
                      </button>
                    </div>
                  </div>

                  {/* Inline Comments Thread */}
                  {showCommentsToggle && commentsOpen && (
                    <DeskCommentsDrawer
                      post={post}
                      showStaffControls={showStaffControls}
                      onCountChange={handleCommentCountChange}
                    />
                  )}
                </article>
              )
            })}
          </div>
        </div>
      )}

      {/* Channel Footer & Pagination */}
      {!loading &&
        !deepLinkPostId &&
        posts.length > 0 &&
        (hiddenLoadedCount > 0 || hasMore || posts.length > 1) && (
          <div className="fhome-feed-more-bar">
            <span className="fhome-feed-count-note">
              Showing {visiblePosts.length}
              {hasMore ? '+' : ` of ${posts.length}`} {posts.length === 1 ? 'post' : 'posts'}
              {!expandedStream && posts.length > 1 ? ' · scroll inside channel' : ''}
            </span>
            <div className="fhome-feed-more-actions">
              {hiddenLoadedCount > 0 && (
                <button
                  type="button"
                  className="fhome-feed-more-btn"
                  onClick={() => setVisibleLimit((n) => n + PAGE_SIZE)}
                >
                  Show {Math.min(hiddenLoadedCount, PAGE_SIZE)} more
                </button>
              )}
              {hiddenLoadedCount === 0 && hasMore && (
                <button
                  type="button"
                  className="fhome-feed-more-btn"
                  disabled={loadingMore}
                  onClick={() => {
                    setVisibleLimit((n) => n + PAGE_SIZE)
                    void handleLoadMore()
                  }}
                >
                  {loadingMore ? 'Loading older posts…' : 'Load older posts'}
                </button>
              )}
              {posts.length > 1 && (
                <button
                  type="button"
                  className="fhome-feed-staff-btn"
                  onClick={() => {
                    setExpandedStream((v) => !v)
                    if (!expandedStream) setVisibleLimit(Math.max(visibleLimit, posts.length))
                  }}
                >
                  {expandedStream ? 'Compact scroll ▲' : 'Expand full height ▾'}
                </button>
              )}
            </div>
          </div>
        )}

      {/* Image Lightbox */}
      {lightbox && (
        <DeskImageLightbox
          images={lightbox.images}
          initialIndex={lightbox.index}
          title={lightbox.title}
          onClose={() => setLightbox(null)}
        />
      )}

      {/* Staff Composer Modal */}
      {isStaff && composerOpen && (
        <DeskPostComposerModal
          initialPost={editingPost}
          replyToPost={replyToPost}
          onClose={() => {
            setComposerOpen(false)
            setEditingPost(null)
            setReplyToPost(null)
          }}
          onSaved={handleSavedPost}
        />
      )}
    </section>
  )
}

function DeskImageLightbox({
  images,
  initialIndex,
  title,
  onClose,
}: {
  images: DeskFeedImage[]
  initialIndex: number
  title: string
  onClose: () => void
}) {
  const [activeIndex, setActiveIndex] = useState(
    Math.max(0, Math.min(initialIndex, images.length - 1)),
  )
  const multi = images.length > 1
  const current = images[activeIndex] || images[0]

  useEffect(() => {
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (multi && e.key === 'ArrowLeft') {
        setActiveIndex((i) => (i <= 0 ? images.length - 1 : i - 1))
      }
      if (multi && e.key === 'ArrowRight') {
        setActiveIndex((i) => (i >= images.length - 1 ? 0 : i + 1))
      }
    }
    window.addEventListener('keydown', onKey)
    const unreg = registerBackHandler(() => {
      onClose()
      return true
    })
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKey)
      unreg()
    }
  }, [images.length, multi, onClose])

  if (!current) return null

  return (
    <div
      className="fhome-lightbox-scrim"
      role="dialog"
      aria-modal="true"
      aria-label={current.caption || title || 'Image preview'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="fhome-lightbox-inner">
        <button
          type="button"
          className="fhome-lightbox-close"
          aria-label="Close image preview"
          onClick={onClose}
        >
          ×
        </button>

        {multi && (
          <span className="fhome-lightbox-counter">
            {activeIndex + 1} / {images.length}
          </span>
        )}

        <div className="fhome-lightbox-stage">
          {multi && (
            <button
              type="button"
              className="fhome-lightbox-nav is-prev"
              aria-label="Previous image"
              onClick={() => setActiveIndex((i) => (i <= 0 ? images.length - 1 : i - 1))}
            >
              ‹
            </button>
          )}
          <img
            src={current.data}
            alt={current.caption || title || 'Full size preview'}
            className="fhome-lightbox-img"
          />
          {multi && (
            <button
              type="button"
              className="fhome-lightbox-nav is-next"
              aria-label="Next image"
              onClick={() => setActiveIndex((i) => (i >= images.length - 1 ? 0 : i + 1))}
            >
              ›
            </button>
          )}
        </div>

        {current.caption && <p className="fhome-lightbox-cap">{current.caption}</p>}
      </div>
    </div>
  )
}

export function DeskPostComposerModal({
  initialPost,
  replyToPost = null,
  onClose,
  onSaved,
}: {
  initialPost: DeskFeedPost | null
  replyToPost?: DeskFeedPost | null
  onClose: () => void
  onSaved: (post: DeskFeedPost, isEdit: boolean) => void
}) {
  const isEdit = Boolean(initialPost)
  const initialImages = initialPost ? normalizePostImages(initialPost) : []
  const initialHasPoll = Boolean(initialPost?.poll_question)
  const initialPreset: ComposerPreset = initialPost
    ? initialPost.kind === 'poll' || (initialHasPoll && initialImages.length === 0)
      ? 'poll'
      : initialPost.kind === 'poster' || initialImages.length > 0
        ? 'poster'
        : 'note'
    : 'note'

  const initialPublishMode: PublishMode = initialPost
    ? !initialPost.published
      ? 'draft'
      : initialPost.publish_at && Date.parse(initialPost.publish_at) > Date.now()
        ? 'schedule'
        : 'now'
    : 'now'

  const [preset, setPreset] = useState<ComposerPreset>(initialPreset)
  const [kind, setKind] = useState<DeskFeedKind>(initialPost?.kind || 'note')
  const [posterName, setPosterName] = useState(
    initialPost?.poster_name || readSavedPosterName(),
  )
  const [posterRole, setPosterRole] = useState<DeskFeedRoleLabel>(
    initialPost?.poster_role || readSavedPosterRole(),
  )
  const [tag, setTag] = useState(initialPost?.tag || 'Daily Fact')
  const [creditText, setCreditText] = useState(initialPost?.credit_text || '')
  const [title, setTitle] = useState(initialPost?.title || '')
  const [body, setBody] = useState(initialPost?.body || '')
  const [sourceUrl, setSourceUrl] = useState(initialPost?.source_url || '')

  const [quotedRef, setQuotedRef] = useState<DeskFeedReplyRef | null>(() => {
    if (replyToPost) return makeReplyRefFromPost(replyToPost)
    return initialPost?.reply_to || null
  })
  const [replyToId, setReplyToId] = useState<string | null>(() => {
    if (replyToPost) return replyToPost.id
    return initialPost?.reply_to_id || initialPost?.reply_to?.id || null
  })

  const [images, setImages] = useState<DeskFeedImage[]>(initialImages)
  const [compressing, setCompressing] = useState(false)
  const [dragActive, setDragActive] = useState(false)

  const [ctaLabel, setCtaLabel] = useState(initialPost?.cta_label || '')
  const [ctaPath, setCtaPath] = useState(initialPost?.cta_path || '')

  const [includePoll, setIncludePoll] = useState(initialHasPoll)
  const [pollQuestion, setPollQuestion] = useState(initialPost?.poll_question || '')
  const [pollOptions, setPollOptions] = useState<string[]>(
    initialPost && initialPost.poll_options.length >= 2
      ? initialPost.poll_options.map((o) => o.text)
      : ['', ''],
  )
  const [quizMode, setQuizMode] = useState(
    Boolean(initialPost?.is_quiz_poll && initialPost.poll_correct_index !== null),
  )
  const [correctIndex, setCorrectIndex] = useState<number>(
    initialPost?.poll_correct_index ?? 0,
  )
  const [pollExplanation, setPollExplanation] = useState(initialPost?.poll_explanation || '')
  const [pinned, setPinned] = useState(Boolean(initialPost?.pinned))
  const [allowComments, setAllowComments] = useState(
    initialPost ? Boolean(initialPost.allow_comments) : true,
  )
  const [publishMode, setPublishMode] = useState<PublishMode>(initialPublishMode)
  const [scheduleLocal, setScheduleLocal] = useState(() =>
    isoToDatetimeLocal(initialPost?.publish_at),
  )

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [composerTab, setComposerTab] = useState<'write' | 'preview'>('write')
  const [previewVote, setPreviewVote] = useState<number | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const pollInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose()
    }
    window.addEventListener('keydown', onKey)
    const unreg = registerBackHandler(() => {
      if (!saving) onClose()
      return true
    })
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKey)
      unreg()
    }
  }, [onClose, saving])

  const handleSelectPreset = (next: ComposerPreset) => {
    setPreset(next)
    if (next === 'note') {
      setKind(NEWS_TAGS.has(tag) ? 'news' : TIP_TAGS.has(tag) ? 'tip' : 'note')
      window.setTimeout(() => bodyRef.current?.focus(), 0)
    } else if (next === 'poll') {
      setKind('poll')
      setIncludePoll(true)
      if (tag === 'Daily Fact' || tag === 'Poster') setTag('Quiz Poll')
      window.setTimeout(() => pollInputRef.current?.focus(), 0)
    } else {
      setKind('poster')
      if (tag === 'Daily Fact' || tag === 'Quiz Poll') setTag('Poster')
    }
  }

  const handleTagPick = (picked: string) => {
    setTag(picked)
    if (NEWS_TAGS.has(picked)) {
      setKind('news')
    } else if (picked === 'Quiz Poll') {
      setKind('poll')
      setIncludePoll(true)
    } else if (picked === 'Poster') {
      setKind('poster')
    } else if (TIP_TAGS.has(picked) && preset === 'note') {
      setKind('tip')
    } else if (preset === 'note') {
      setKind('note')
    }
  }

  const handleImageFiles = async (incoming: (File | Blob)[]) => {
    const remainingSlots = MAX_COMPOSER_IMAGES - images.length
    if (remainingSlots <= 0) {
      setError(`You can attach up to ${MAX_COMPOSER_IMAGES} images per post.`)
      return
    }
    const batch = incoming.slice(0, remainingSlots)
    if (batch.length === 0) return

    setError(null)
    setCompressing(true)
    try {
      const added: DeskFeedImage[] = []
      for (const file of batch) {
        const dataUri = await compressFeedImage(file)
        added.push({ data: dataUri, caption: '' })
      }
      if (added.length > 0) {
        setImages((curr) => [...curr, ...added].slice(0, MAX_COMPOSER_IMAGES))
        if (!includePoll && preset === 'note' && !body.trim()) {
          setKind('poster')
        }
      }
      if (incoming.length > remainingSlots) {
        setError(`Attached the first ${remainingSlots} image(s) — maximum ${MAX_COMPOSER_IMAGES} slides per post.`)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not process image.')
    } finally {
      setCompressing(false)
    }
  }

  const handlePaste = (e: ClipboardEvent<HTMLDivElement>) => {
    const items = e.clipboardData?.items
    if (!items) return
    const files: File[] = []
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i]
      if (item.type && item.type.startsWith('image/')) {
        const file = item.getAsFile()
        if (file) files.push(file)
      }
    }
    if (files.length > 0) {
      e.preventDefault()
      void handleImageFiles(files)
    }
  }

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragActive(false)
    const files = Array.from(e.dataTransfer?.files || []).filter((f) =>
      f.type.startsWith('image/'),
    )
    if (files.length > 0) void handleImageFiles(files)
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)

    const cleanTitle = title.trim()
    const cleanBody = body.trim()
    const cleanImages = images.map((img) => ({
      data: img.data,
      caption: img.caption.trim(),
    }))
    const cleanPollQ = includePoll ? pollQuestion.trim() : ''
    const indexedPollOpts = includePoll
      ? pollOptions
          .map((o, idx) => ({ idx, text: o.trim() }))
          .filter((item) => item.text.length > 0)
      : []
    const cleanPollOpts = indexedPollOpts.map((item) => item.text)
    const resolvedCorrectIndex =
      includePoll && quizMode
        ? indexedPollOpts.findIndex((item) => item.idx === correctIndex)
        : null

    if (!cleanTitle && !cleanBody && cleanImages.length === 0 && !cleanPollQ) {
      setError('Add a headline, message, image, or poll question before saving.')
      return
    }

    if (includePoll) {
      if (!cleanPollQ) {
        setError('Enter a poll question or turn off the poll section.')
        return
      }
      if (cleanPollOpts.length < 2) {
        setError('Add at least 2 non-empty poll options.')
        return
      }
      if (quizMode && (resolvedCorrectIndex === null || resolvedCorrectIndex < 0)) {
        setError('Select a non-empty poll option as the correct answer.')
        return
      }
    }

    const cleanCtaLabel = ctaLabel.trim()
    const cleanCtaPath = ctaPath.trim()
    if ((cleanCtaLabel && !cleanCtaPath) || (!cleanCtaLabel && cleanCtaPath)) {
      setError('Provide both a Finna study link label and internal path, or clear both.')
      return
    }
    if (cleanCtaPath && !cleanCtaPath.startsWith('/')) {
      setError('Internal Finna study path must start with "/".')
      return
    }

    let publishAtIso: string | null = null
    if (publishMode === 'schedule') {
      if (!scheduleLocal.trim()) {
        setError('Choose a date and time for your scheduled post.')
        return
      }
      const parsed = new Date(scheduleLocal)
      if (Number.isNaN(parsed.getTime())) {
        setError('Enter a valid schedule date and time.')
        return
      }
      publishAtIso = parsed.toISOString()
    }

    let normalizedSourceUrl = sourceUrl.trim()
    if (normalizedSourceUrl && !/^https?:\/\//i.test(normalizedSourceUrl)) {
      normalizedSourceUrl = 'https://' + normalizedSourceUrl
    }

    let resolvedKind: DeskFeedKind = kind
    if (NEWS_TAGS.has(tag.trim())) {
      resolvedKind = 'news'
    } else if (includePoll && preset === 'poll') {
      resolvedKind = 'poll'
    } else if (cleanImages.length > 0 && preset === 'poster') {
      resolvedKind = 'poster'
    }

    const cleanPosterName = posterName.trim() || 'Finna Desk'
    const payload: DeskFeedPayload = {
      kind: resolvedKind,
      tag: tag.trim(),
      title: cleanTitle,
      body: cleanBody,
      poster_name: cleanPosterName,
      poster_role: posterRole,
      credit_text: creditText.trim(),
      source_url: normalizedSourceUrl,
      image_data: cleanImages[0]?.data ?? null,
      image_caption: cleanImages[0]?.caption ?? '',
      images: cleanImages,
      reply_to_id: replyToId,
      allow_comments: allowComments,
      cta_label: cleanCtaLabel,
      cta_path: cleanCtaPath,
      poll_question: cleanPollQ,
      poll_options: cleanPollOpts,
      poll_correct_index: resolvedCorrectIndex,
      poll_explanation: includePoll && quizMode ? pollExplanation.trim() : '',
      pinned,
      published: publishMode !== 'draft',
      publish_at: publishAtIso,
    }

    setSaving(true)
    try {
      savePosterIdentity(cleanPosterName, posterRole)
      const saved =
        isEdit && initialPost
          ? await updateDeskPost(initialPost.id, payload)
          : await createDeskPost(payload)
      onSaved(saved, isEdit)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save post. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  const submitLabel = saving
    ? isEdit
      ? 'Saving…'
      : publishMode === 'draft'
        ? 'Saving draft…'
        : publishMode === 'schedule'
          ? 'Scheduling…'
          : 'Publishing…'
    : publishMode === 'draft'
      ? isEdit
        ? 'Save draft'
        : 'Save as draft'
      : publishMode === 'schedule'
        ? isEdit
          ? 'Save schedule'
          : 'Schedule post'
        : isEdit
          ? 'Save changes'
          : 'Publish post'

  return (
    <div
      className="fhome-modal-scrim"
      role="dialog"
      aria-modal="true"
      aria-labelledby="desk-composer-heading"
      onPaste={handlePaste}
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose()
      }}
    >
      <div className="fhome-composer-sheet">
        <div className="fhome-composer-head">
          <div>
            <span className="fhome-eyebrow fhome-eyebrow--channel">Finna Desk Channel</span>
            <h3 id="desk-composer-heading" className="fhome-composer-title">
              {isEdit
                ? 'Edit channel post'
                : quotedRef
                  ? 'Quoted follow-up post'
                  : 'New channel post'}
            </h3>
          </div>
          <button
            type="button"
            className="fhome-composer-close"
            aria-label="Close composer"
            disabled={saving}
            onClick={onClose}
          >
            ×
          </button>
        </div>

        {/* Quick Preset Tabs + Live Learner Preview Switch */}
        <div className="fhome-composer-bar">
          <div className="fhome-composer-presets" role="tablist" aria-label="Post format preset">
            {(
              [
                ['note', '📝 Study Note'],
                ['poll', '📊 Poll / Quiz'],
                ['poster', '🖼️ Poster / Image'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={composerTab === 'write' && preset === id}
                className={
                  'fhome-composer-preset' +
                  (composerTab === 'write' && preset === id ? ' is-active' : '')
                }
                onClick={() => {
                  setComposerTab('write')
                  handleSelectPreset(id)
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-pressed={composerTab === 'preview'}
            className={
              'fhome-feed-preview-btn' + (composerTab === 'preview' ? ' is-active' : '')
            }
            onClick={() => {
              setComposerTab((t) => (t === 'preview' ? 'write' : 'preview'))
              setPreviewVote(null)
            }}
          >
            {composerTab === 'preview' ? '✎ Back to edit' : 'Learner preview'}
          </button>
        </div>

        <form className="fhome-composer-form" onSubmit={(e) => void handleSubmit(e)}>
          {error && (
            <div className="fhome-feed-alert" role="alert">
              <span>{error}</span>
            </div>
          )}

          {composerTab === 'preview' ? (
            <div className="fhome-composer-preview-wrap">
              <p className="fhome-composer-preview-note">
                Exact learner view — tap any poll option or slide below to test how students see this post.
              </p>

              {publishMode === 'draft' && (
                <div className="fhome-composer-status-pill is-draft">
                  Draft — hidden from learners until published.
                </div>
              )}
              {publishMode === 'schedule' && (
                <div className="fhome-composer-status-pill is-schedule">
                  Scheduled —{' '}
                  {scheduleLocal
                    ? `goes live on ${formatScheduleLabel(scheduleLocal)}`
                    : 'pick a date & time before saving'}
                </div>
              )}

              {(() => {
                const cleanPoster = posterName.trim() || 'Finna Desk'
                const slot = avatarSlotFor(cleanPoster)
                const previewOpts = includePoll
                  ? pollOptions
                      .map((o, idx) => ({ idx, text: o.trim() }))
                      .filter((x) => x.text.length > 0)
                  : []
                const previewCorrectIdx =
                  includePoll && quizMode
                    ? previewOpts.findIndex((item) => item.idx === correctIndex)
                    : null
                const hasPreviewPoll = Boolean(
                  includePoll && pollQuestion.trim() && previewOpts.length >= 2,
                )
                const hasPreviewCta = Boolean(
                  ctaLabel.trim() && ctaPath.trim().startsWith('/'),
                )
                const hasContent = Boolean(
                  title.trim() || body.trim() || images.length > 0 || hasPreviewPoll,
                )

                if (!hasContent) {
                  return (
                    <div className="fhome-empty-box">
                      <p>Add a headline, message, image, or poll to preview your post.</p>
                    </div>
                  )
                }

                return (
                  <article className={'fhome-feed-card' + (pinned ? ' is-pinned' : '')}>
                    <div className="fhome-feed-head">
                      <div className="fhome-feed-author">
                        <span className={`fhome-feed-avatar fh-slot-${slot}`} aria-hidden="true">
                          {monogramFor(cleanPoster)}
                        </span>
                        <div className="fhome-feed-author-meta">
                          <div className="fhome-feed-author-top">
                            <span className="fhome-feed-poster">{cleanPoster}</span>
                            <span className="fhome-feed-role">{posterRole}</span>
                            {tag.trim() && <span className="fhome-feed-tag">{tag.trim()}</span>}
                            {pinned && <span className="fhome-feed-pin-pill">Pinned</span>}
                          </div>
                          <span className="fhome-feed-time">Just now</span>
                        </div>
                      </div>
                    </div>

                    {quotedRef && <DeskQuoteCard replyTo={quotedRef} />}

                    {images.length > 0 && (
                      <DeskImageCarousel
                        images={images}
                        title={title.trim() || cleanPoster}
                      />
                    )}

                    {title.trim() && <h3 className="fhome-feed-title">{title.trim()}</h3>}
                    {body.trim() && (
                      <div className="fhome-feed-body">{renderRichMessage(body.trim())}</div>
                    )}

                    {hasPreviewPoll && (
                      <div className={'fhome-poll-box' + (quizMode ? ' is-quiz' : '')}>
                        <div className="fhome-poll-head">
                          <span className="fhome-poll-question">{pollQuestion.trim()}</span>
                          <span className={'fhome-poll-badge' + (quizMode ? ' is-quiz' : '')}>
                            {quizMode ? 'Quiz poll' : 'Poll'}
                          </span>
                        </div>
                        <div className="fhome-poll-options">
                          {previewOpts.map((opt, idx) => {
                            const voted = previewVote !== null
                            const isMine = previewVote === idx
                            const showAns =
                              voted && quizMode && previewCorrectIdx !== null && previewCorrectIdx >= 0
                            const isRight = showAns && previewCorrectIdx === idx
                            const isWrong = showAns && isMine && !isRight
                            const pct = isMine ? 100 : 0
                            const cls = [
                              'fhome-poll-opt',
                              voted ? 'has-voted' : '',
                              isMine ? 'is-chosen' : '',
                              isRight ? 'is-correct' : '',
                              isWrong ? 'is-wrong' : '',
                            ]
                              .filter(Boolean)
                              .join(' ')
                            return (
                              <button
                                key={idx}
                                type="button"
                                className={cls}
                                onClick={() => setPreviewVote(idx)}
                              >
                                <span
                                  className="fhome-poll-fill"
                                  style={{ width: voted ? `${pct}%` : '0%' }}
                                  aria-hidden="true"
                                />
                                <span className="fhome-poll-opt-inner">
                                  <span className="fhome-poll-opt-left">
                                    <span className="fhome-poll-opt-mark" aria-hidden="true">
                                      {isRight
                                        ? '✓'
                                        : isWrong
                                          ? '✕'
                                          : isMine
                                            ? '✓'
                                            : String.fromCharCode(65 + idx)}
                                    </span>
                                    <span className="fhome-poll-opt-text">{opt.text}</span>
                                  </span>
                                  {voted && (
                                    <span className="fhome-poll-opt-stat">
                                      <strong>{pct}%</strong>
                                      <span>({isMine ? 1 : 0})</span>
                                    </span>
                                  )}
                                </span>
                              </button>
                            )
                          })}
                        </div>
                        <div className="fhome-poll-foot">
                          <span>
                            {previewVote !== null
                              ? '1 vote · tap another option to test'
                              : 'Tap an option to test voting'}
                          </span>
                        </div>
                        {previewVote !== null && quizMode && pollExplanation.trim() && (
                          <div className="fhome-poll-explain">
                            <span className="fhome-poll-explain-label">Worked note</span>
                            <div className="fhome-poll-explain-body">
                              {renderRichMessage(pollExplanation.trim())}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {hasPreviewCta && (
                      <div className="fhome-feed-cta is-preview">
                        <span className="fhome-feed-cta-copy">
                          <span className="fhome-feed-cta-kicker">Finna Study Link</span>
                          <span className="fhome-feed-cta-label">{ctaLabel.trim()}</span>
                        </span>
                        <span className="fhome-feed-cta-arrow" aria-hidden="true">
                          →
                        </span>
                      </div>
                    )}

                    {(sourceUrl.trim() || creditText.trim()) && (
                      <div className="fhome-feed-provenance">
                        {sourceUrl.trim() && (
                          <span className="fhome-feed-source-pill">
                            <span>
                              {sourceHostLabel(
                                /^https?:\/\//i.test(sourceUrl.trim())
                                  ? sourceUrl.trim()
                                  : 'https://' + sourceUrl.trim(),
                              )}
                            </span>
                            <span aria-hidden="true">↗</span>
                          </span>
                        )}
                        {creditText.trim() && (
                          <span className="fhome-feed-credit">
                            {formatCreditDisplay(creditText)}
                          </span>
                        )}
                      </div>
                    )}

                    <div className="fhome-feed-engage">
                      <div className="fhome-feed-reactions">
                        {DESK_FEED_EMOJIS.map((item) => (
                          <span key={item.key} className="fhome-react-pill is-empty">
                            <span aria-hidden="true">{item.symbol}</span>
                          </span>
                        ))}
                      </div>
                      <div className="fhome-feed-engage-actions">
                        {allowComments && (
                          <span className="fhome-feed-comments-btn">💬 Comments</span>
                        )}
                        <span className="fhome-feed-bookmark">☆ Save</span>
                        <span className="fhome-feed-share">Copy / Share</span>
                      </div>
                    </div>
                  </article>
                )
              })()}
            </div>
          ) : (
            <>
              {/* Quoted Parent Preview Bar */}
              {quotedRef && (
                <div className="fhome-composer-quote-bar">
                  <div className="fhome-composer-quote-body">
                    <span className="fhome-field-label">
                      Quoting {quotedRef.poster_name}
                    </span>
                    <span className="fhome-composer-quote-preview">
                      {quotedRef.title || quotedRef.snippet || 'Channel post'}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="fhome-feed-staff-btn is-quiet-danger"
                    onClick={() => {
                      setQuotedRef(null)
                      setReplyToId(null)
                    }}
                  >
                    Clear quote
                  </button>
                </div>
              )}

              {/* Multi-Image Dropzone / Paste Zone (up to 4 slides) */}
              <div
                className={
                  'fhome-dropzone' +
                  (dragActive ? ' is-drag' : '') +
                  (preset === 'poster' && images.length === 0 ? ' is-emphasized' : '')
                }
                onDragOver={(e) => {
                  e.preventDefault()
                  setDragActive(true)
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={handleDrop}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="sr-only"
                  onChange={(e) => {
                    const files = Array.from(e.target.files || [])
                    if (files.length > 0) void handleImageFiles(files)
                    e.target.value = ''
                  }}
                />

                {images.length > 0 ? (
                  <div className="fhome-dropzone-multi">
                    <div className="fhome-dropzone-multi-head">
                      <span className="fhome-field-label">
                        Attached images ({images.length}/{MAX_COMPOSER_IMAGES}) — paste (Ctrl+V) or add more
                      </span>
                      {images.length < MAX_COMPOSER_IMAGES && (
                        <button
                          type="button"
                          className="fhome-feed-staff-btn"
                          disabled={compressing}
                          onClick={() => fileInputRef.current?.click()}
                        >
                          {compressing
                            ? 'Compressing…'
                            : `+ Add image (${images.length}/${MAX_COMPOSER_IMAGES})`}
                        </button>
                      )}
                    </div>

                    <div className="fhome-dropzone-slides">
                      {images.map((img, idx) => (
                        <div key={idx} className="fhome-dropzone-slide">
                          <div className="fhome-dropzone-slide-thumb-wrap">
                            <img
                              src={img.data}
                              alt={`Slide ${idx + 1}`}
                              className="fhome-dropzone-slide-img"
                            />
                            <span className="fhome-dropzone-slide-badge">
                              {idx + 1} / {images.length}
                            </span>
                          </div>
                          <div className="fhome-dropzone-slide-meta">
                            <input
                              type="text"
                              className="fhome-field-input"
                              value={img.caption}
                              maxLength={300}
                              onChange={(e) => {
                                const val = e.target.value
                                setImages((curr) =>
                                  curr.map((item, i) =>
                                    i === idx ? { ...item, caption: val } : item,
                                  ),
                                )
                              }}
                              placeholder={`Optional caption for image ${idx + 1}`}
                            />
                            <button
                              type="button"
                              className="fhome-feed-staff-btn is-quiet-danger"
                              onClick={() =>
                                setImages((curr) => curr.filter((_, i) => i !== idx))
                              }
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="fhome-dropzone-empty">
                    <p className="fhome-dropzone-label">
                      {compressing
                        ? 'Compressing image…'
                        : `Paste screenshots (Ctrl+V), drop up to ${MAX_COMPOSER_IMAGES} images, or browse`}
                    </p>
                    <button
                      type="button"
                      className="fhome-feed-staff-btn"
                      disabled={compressing}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      Choose poster / screenshots
                    </button>
                  </div>
                )}
              </div>

              {/* Poster Identity & Role */}
              <div className="fhome-composer-grid">
                <label className="fhome-field">
                  <span className="fhome-field-label">Posted by</span>
                  <input
                    type="text"
                    className="fhome-field-input"
                    value={posterName}
                    maxLength={80}
                    onChange={(e) => setPosterName(e.target.value)}
                    placeholder="e.g. Sir Mapuia or Finna Desk"
                  />
                </label>
                <label className="fhome-field">
                  <span className="fhome-field-label">Role</span>
                  <select
                    className="fhome-field-input"
                    value={posterRole}
                    onChange={(e) => setPosterRole(e.target.value as DeskFeedRoleLabel)}
                  >
                    {DESK_FEED_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {/* Quick Tag Selector */}
              <div className="fhome-field">
                <span className="fhome-field-label">Tag</span>
                <div className="fhome-tag-picker">
                  {DESK_FEED_TAGS.map((t) => (
                    <button
                      key={t}
                      type="button"
                      aria-pressed={tag === t}
                      className={'fhome-tag-choice' + (tag === t ? ' is-active' : '')}
                      onClick={() => handleTagPick(t)}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>

              {/* Message Fields */}
              <label className="fhome-field">
                <span className="fhome-field-label">Headline (optional)</span>
                <input
                  type="text"
                  className="fhome-field-input"
                  value={title}
                  maxLength={220}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Short bold heading for the card"
                />
              </label>

              <label className="fhome-field">
                <span className="fhome-field-label-row">
                  <span className="fhome-field-label">Message</span>
                  <span className="fhome-field-hint">Supports *bold*, _italic_, and links</span>
                </span>
                <textarea
                  ref={bodyRef}
                  className="fhome-field-textarea"
                  rows={4}
                  maxLength={4000}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder="Write a crisp fact, exam shortcut, news brief, or explanation…"
                />
              </label>

              {/* Attach Finna Study Link (CTA) */}
              <div className="fhome-cta-builder">
                <div className="fhome-poll-builder-head">
                  <span className="fhome-field-label">Attach Finna study link (optional)</span>
                  {(ctaLabel || ctaPath) && (
                    <button
                      type="button"
                      className="fhome-feed-staff-btn is-quiet-danger"
                      onClick={() => {
                        setCtaLabel('')
                        setCtaPath('')
                      }}
                    >
                      Clear link
                    </button>
                  )}
                </div>
                <div className="fhome-tag-picker">
                  {FINNA_CTA_PRESETS.map((presetItem) => {
                    const active = ctaPath === presetItem.path
                    return (
                      <button
                        key={presetItem.path}
                        type="button"
                        aria-pressed={active}
                        className={'fhome-tag-choice' + (active ? ' is-active' : '')}
                        onClick={() => {
                          if (active) {
                            setCtaLabel('')
                            setCtaPath('')
                          } else {
                            setCtaLabel(presetItem.ctaLabel)
                            setCtaPath(presetItem.path)
                          }
                        }}
                      >
                        {presetItem.label}
                      </button>
                    )
                  })}
                </div>
                <div className="fhome-composer-grid">
                  <label className="fhome-field">
                    <span className="fhome-field-label">Button label</span>
                    <input
                      type="text"
                      className="fhome-field-input"
                      value={ctaLabel}
                      maxLength={80}
                      onChange={(e) => setCtaLabel(e.target.value)}
                      placeholder="e.g. Practise Basic Computer Knowledge"
                    />
                  </label>
                  <label className="fhome-field">
                    <span className="fhome-field-label">Internal Finna path</span>
                    <input
                      type="text"
                      className="fhome-field-input"
                      value={ctaPath}
                      maxLength={200}
                      onChange={(e) => setCtaPath(e.target.value)}
                      placeholder="/exams/udc"
                    />
                  </label>
                </div>
              </div>

              {/* Credit & Source URL */}
              <div className="fhome-composer-grid">
                <label className="fhome-field">
                  <span className="fhome-field-label">Credit / Source (optional)</span>
                  <input
                    type="text"
                    className="fhome-field-input"
                    value={creditText}
                    maxLength={160}
                    onChange={(e) => setCreditText(e.target.value)}
                    placeholder="e.g. Vanglaini · Mar 14, 2025 or MPSC 2024"
                  />
                </label>
                <label className="fhome-field">
                  <span className="fhome-field-label">Source URL (optional)</span>
                  <input
                    type="url"
                    className="fhome-field-input"
                    value={sourceUrl}
                    maxLength={2000}
                    onChange={(e) => setSourceUrl(e.target.value)}
                    placeholder="https://mpsc.mizoram.gov.in/..."
                  />
                </label>
              </div>

              {/* Toggleable Poll / Quiz Builder */}
              <div className="fhome-poll-builder">
                <div className="fhome-poll-builder-head">
                  <span className="fhome-field-label">Poll / Quiz</span>
                  <button
                    type="button"
                    className="fhome-feed-staff-btn"
                    onClick={() => {
                      setIncludePoll((v) => !v)
                    }}
                  >
                    {includePoll ? 'Remove poll' : '+ Add Poll / Quiz'}
                  </button>
                </div>

                {includePoll && (
                  <div className="fhome-poll-builder-body">
                    <label className="fhome-field">
                      <span className="fhome-field-label">Poll question</span>
                      <input
                        ref={pollInputRef}
                        type="text"
                        className="fhome-field-input"
                        value={pollQuestion}
                        maxLength={300}
                        onChange={(e) => setPollQuestion(e.target.value)}
                        placeholder="e.g. Which Article grants special provisions to Mizoram?"
                      />
                    </label>

                    <label className="fhome-check-row">
                      <input
                        type="checkbox"
                        checked={quizMode}
                        onChange={(e) => setQuizMode(e.target.checked)}
                      />
                      <span>Quiz mode (mark correct answer &amp; show explanation after vote)</span>
                    </label>

                    <div className="fhome-poll-builder-opts">
                      {pollOptions.map((opt, idx) => (
                        <div key={idx} className="fhome-poll-builder-opt">
                          {quizMode && (
                            <input
                              type="radio"
                              name="desk-poll-correct"
                              aria-label={`Mark option ${idx + 1} as correct`}
                              checked={correctIndex === idx}
                              onChange={() => setCorrectIndex(idx)}
                            />
                          )}
                          <input
                            type="text"
                            className="fhome-field-input"
                            value={opt}
                            maxLength={140}
                            placeholder={`Option ${String.fromCharCode(65 + idx)}`}
                            onChange={(e) => {
                              const val = e.target.value
                              setPollOptions((prev) => prev.map((o, i) => (i === idx ? val : o)))
                            }}
                          />
                          {pollOptions.length > 2 && (
                            <button
                              type="button"
                              className="fhome-feed-staff-btn is-quiet-danger"
                              aria-label={`Remove option ${idx + 1}`}
                              onClick={() => {
                                setPollOptions((prev) => prev.filter((_, i) => i !== idx))
                                if (correctIndex === idx) setCorrectIndex(0)
                                else if (correctIndex > idx) setCorrectIndex((c) => c - 1)
                              }}
                            >
                              ×
                            </button>
                          )}
                        </div>
                      ))}
                      {pollOptions.length < 6 && (
                        <button
                          type="button"
                          className="fhome-feed-staff-btn"
                          onClick={() => setPollOptions((prev) => [...prev, ''])}
                        >
                          + Add option
                        </button>
                      )}
                    </div>

                    {quizMode && (
                      <label className="fhome-field">
                        <span className="fhome-field-label">Explanation shown after voting (optional)</span>
                        <textarea
                          className="fhome-field-textarea"
                          rows={2}
                          maxLength={1500}
                          value={pollExplanation}
                          onChange={(e) => setPollExplanation(e.target.value)}
                          placeholder="Short note explaining why the marked option is right"
                        />
                      </label>
                    )}
                  </div>
                )}
              </div>

              {/* Publish Mode & Schedule */}
              <div className="fhome-schedule-box">
                <span className="fhome-field-label">Publishing</span>
                <div className="fhome-publish-modes" role="radiogroup" aria-label="Publish mode">
                  {(
                    [
                      ['now', 'Publish now'],
                      ['draft', 'Save as draft'],
                      ['schedule', 'Schedule for later'],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      role="radio"
                      aria-checked={publishMode === mode}
                      className={
                        'fhome-publish-mode-btn' + (publishMode === mode ? ' is-active' : '')
                      }
                      onClick={() => setPublishMode(mode)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {publishMode === 'schedule' && (
                  <label className="fhome-field">
                    <span className="fhome-field-label">Go-live date &amp; time</span>
                    <input
                      type="datetime-local"
                      className="fhome-field-input"
                      value={scheduleLocal}
                      onChange={(e) => setScheduleLocal(e.target.value)}
                    />
                  </label>
                )}
              </div>
            </>
          )}

          {/* Footer: Options + Submit */}
          <div className="fhome-composer-foot">
            <div className="fhome-composer-checks">
              <label className="fhome-check-row">
                <input
                  type="checkbox"
                  checked={pinned}
                  onChange={(e) => setPinned(e.target.checked)}
                />
                <span>Pin to top</span>
              </label>
              <label className="fhome-check-row">
                <input
                  type="checkbox"
                  checked={allowComments}
                  onChange={(e) => setAllowComments(e.target.checked)}
                />
                <span>Allow learner comments</span>
              </label>
            </div>

            <div className="fhome-composer-foot-btns">
              <button
                type="button"
                className="fhome-feed-staff-btn"
                disabled={saving}
                onClick={onClose}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="fhome-feed-new-btn"
                disabled={saving || compressing}
              >
                {submitLabel}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}
