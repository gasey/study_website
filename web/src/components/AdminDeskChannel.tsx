import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import {
  deleteDeskPost,
  listAdminDeskFeed,
  updateDeskPost,
  type DeskFeedKind,
  type DeskFeedPost,
} from '../lib/deskFeed'
import { registerBackHandler } from '../lib/nativeBridge'
import { DeskPostComposerModal } from './HomeDeskFeed'

type AdminStatusFilter = 'all' | 'published' | 'scheduled' | 'draft'
type PostLifecycleStatus = 'published' | 'scheduled' | 'draft'

interface StatusCounts {
  all: number
  published: number
  scheduled: number
  draft: number
}

type ComposerState =
  | { initialPost: null; replyToPost: null }
  | { initialPost: DeskFeedPost; replyToPost: null }
  | { initialPost: null; replyToPost: DeskFeedPost }

const STATUS_TABS: readonly { id: AdminStatusFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'published', label: 'Published' },
  { id: 'scheduled', label: 'Scheduled' },
  { id: 'draft', label: 'Drafts' },
] as const

const EMPTY_COUNTS: StatusCounts = {
  all: 0,
  published: 0,
  scheduled: 0,
  draft: 0,
}

const PAGE_SIZE = 25

const CONTROL =
  'min-h-[42px] rounded-xl border border-hairline2 bg-card px-3.5 py-2 text-sm text-ink placeholder:text-placeholder focus:border-ink focus:outline-none disabled:opacity-50'

const ACTION_BTN =
  'min-h-[36px] rounded-pill border border-hairline2 bg-card px-3.5 py-1.5 text-xs font-semibold text-ink transition-colors hover:border-ink disabled:opacity-50'

function getPostStatus(post: DeskFeedPost): PostLifecycleStatus {
  if (!post.published) return 'draft'
  if (post.publish_at) {
    const ts = Date.parse(post.publish_at)
    if (!Number.isNaN(ts) && ts > Date.now()) return 'scheduled'
  }
  return 'published'
}

function formatIstDateTime(iso: string | null | undefined): string {
  if (!iso) return ''
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) return iso
  const now = new Date()
  const datePart = dt.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    ...(dt.getUTCFullYear() !== now.getUTCFullYear() ? { year: 'numeric' } : {}),
    timeZone: 'Asia/Kolkata',
  })
  const timePart = dt.toLocaleTimeString('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  })
  return `${datePart} · ${timePart.toUpperCase()} IST`
}

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso)
  if (Number.isNaN(ts)) return ''
  const diffMin = Math.floor((Date.now() - ts) / 60000)
  if (diffMin < 0) return 'Upcoming'
  if (diffMin < 1) return 'Just now'
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h ago`
  const diffDays = Math.floor(diffHr / 24)
  if (diffDays < 7) return `${diffDays}d ago`
  return formatIstDateTime(iso)
}

function kindLabel(post: DeskFeedPost): string {
  const kind: DeskFeedKind = post.kind
  if (kind === 'poll') return post.is_quiz_poll ? 'Quiz Poll' : 'Poll'
  if (kind === 'poster') return 'Poster'
  if (kind === 'tip') return 'Study Tip'
  if (kind === 'news') return 'Update'
  return 'Note'
}

function getPostImages(post: DeskFeedPost): { data: string; caption: string }[] {
  if (Array.isArray(post.images) && post.images.length > 0) {
    return post.images.filter((img) => Boolean(img && img.data))
  }
  if (post.image_data) {
    return [{ data: post.image_data, caption: '' }]
  }
  return []
}

function totalReactions(post: DeskFeedPost): number {
  if (!post.reactions) return 0
  return Object.values(post.reactions).reduce((sum, count) => sum + (Number(count) || 0), 0)
}

function bodySnippet(body: string, maxLen = 240): string {
  const normalized = body.replace(/\r\n/g, '\n').trim()
  if (normalized.length <= maxLen) return normalized
  return `${normalized.slice(0, maxLen).trimEnd()}…`
}

function sourceHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '')
  } catch {
    return url
  }
}

function DeskPostCard({
  post,
  onPublishNow,
  onTogglePin,
  onQuote,
  onEdit,
  onDelete,
  onPreviewImage,
}: {
  post: DeskFeedPost
  onPublishNow: (post: DeskFeedPost) => Promise<void>
  onTogglePin: (post: DeskFeedPost) => Promise<void>
  onQuote: (post: DeskFeedPost) => void
  onEdit: (post: DeskFeedPost) => void
  onDelete: (post: DeskFeedPost) => Promise<void>
  onPreviewImage: (src: string, caption: string, title: string) => void
}) {
  const [busy, setBusy] = useState<'publish' | 'pin' | 'delete' | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [cardError, setCardError] = useState('')

  const status = getPostStatus(post)
  const images = getPostImages(post)
  const reactionsCount = totalReactions(post)
  const viewsCount = post.view_count ?? 0
  const votesCount = post.poll_total_votes ?? 0
  const commentsCount = post.comment_count ?? 0
  const hasPoll = Boolean(post.poll_question || (post.poll_options && post.poll_options.length > 0))
  const hasCta = Boolean((post.cta_label && post.cta_label.trim()) || (post.cta_path && post.cta_path.trim()))
  const snippet = bodySnippet(post.body || '')

  async function runAction(
    kind: 'publish' | 'pin' | 'delete',
    fn: () => Promise<void>,
  ) {
    if (busy) return
    setBusy(kind)
    setCardError('')
    try {
      await fn()
    } catch (err) {
      setCardError(err instanceof Error ? err.message : 'Action failed. Please try again.')
      if (kind === 'delete') setConfirmDelete(false)
    } finally {
      setBusy(null)
    }
  }

  const statusPillClass =
    status === 'published'
      ? 'border-correct/40 bg-correct-soft text-correct-dark'
      : status === 'scheduled'
        ? 'border-attention/50 bg-attention-soft text-ink'
        : 'border-hairline2 bg-paper text-secondary'

  const statusLabel =
    status === 'published'
      ? 'Published'
      : status === 'scheduled'
        ? `Scheduled · ${formatIstDateTime(post.publish_at)}`
        : 'Draft'

  return (
    <article className="rounded-2xl border border-hairline bg-card p-5 sm:p-6">
      {/* Top badges & timestamps */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`rounded-pill border px-2.5 py-0.5 font-mono text-xs font-semibold ${statusPillClass}`}
          >
            {statusLabel}
          </span>
          {post.pinned && (
            <span className="rounded-pill border border-ink/30 bg-ink px-2.5 py-0.5 font-mono text-xs font-semibold text-paper">
              Pinned
            </span>
          )}
          <span className="rounded-pill border border-hairline bg-paper px-2.5 py-0.5 text-xs font-semibold text-ink">
            {kindLabel(post)}
          </span>
          {post.tag && (
            <span className="rounded-pill border border-hairline bg-canvas px-2.5 py-0.5 text-xs font-medium text-secondary">
              {post.tag}
            </span>
          )}
        </div>

        <span
          className="font-mono text-xs text-muted"
          title={formatIstDateTime(post.created_at)}
        >
          {formatRelativeTime(post.created_at)} · {formatIstDateTime(post.created_at)}
        </span>
      </div>

      {/* Poster attribution */}
      <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-secondary">
        <span>
          Posted by{' '}
          <strong className="font-semibold text-ink">
            {post.poster_name || 'Finna Desk'}
          </strong>
          {post.poster_role ? ` · ${post.poster_role}` : ''}
        </span>
        {post.credit_text && <span>Credit: {post.credit_text}</span>}
        {post.source_url && (
          <a
            href={post.source_url}
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono text-link underline"
          >
            {sourceHost(post.source_url)} ↗
          </a>
        )}
      </div>

      {/* Quoted / reply-to reference */}
      {post.reply_to && (
        <div className="mt-3 rounded-xl border-l-4 border-ink/50 bg-paper px-3.5 py-2 text-xs text-secondary">
          <span className="font-semibold text-ink">
            Follow-up to {post.reply_to.poster_name || 'Finna Desk'}
            {post.reply_to.title ? ` · ${post.reply_to.title}` : ''}
          </span>
          {post.reply_to.snippet && (
            <p className="mt-0.5 line-clamp-2 text-secondary">{post.reply_to.snippet}</p>
          )}
        </div>
      )}

      {/* Main content + optional thumbnails */}
      <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          {post.title ? (
            <h3 className="font-display text-lg font-bold leading-snug text-ink">
              {post.title}
            </h3>
          ) : (
            <h3 className="font-display text-base font-semibold text-secondary">
              Untitled {kindLabel(post).toLowerCase()}
            </h3>
          )}

          {snippet && (
            <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-secondary">
              {snippet}
            </p>
          )}

          {hasPoll && (
            <div className="mt-2.5 rounded-xl border border-hairline bg-paper px-3.5 py-2.5 text-xs text-ink">
              <div className="font-semibold">
                {post.is_quiz_poll ? 'Quiz Poll: ' : 'Poll: '}
                {post.poll_question || 'Poll question'}
              </div>
              <div className="mt-1 text-secondary">
                {post.poll_options?.length || 0} option
                {(post.poll_options?.length || 0) === 1 ? '' : 's'} ·{' '}
                {votesCount.toLocaleString('en-IN')} vote{votesCount === 1 ? '' : 's'}
              </div>
            </div>
          )}

          {hasCta && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-pill border border-hairline2 bg-paper px-3 py-1 text-xs font-semibold text-ink">
                <span>CTA: {post.cta_label || 'Open link'}</span>
                {post.cta_path && (
                  <span className="font-mono font-normal text-link">
                    → {post.cta_path}
                  </span>
                )}
              </span>
            </div>
          )}
        </div>

        {images.length > 0 && (
          <div className="flex shrink-0 items-center gap-2">
            {images.slice(0, 2).map((img, idx) => (
              <button
                key={`${post.id}-img-${idx}`}
                type="button"
                onClick={() =>
                  onPreviewImage(
                    img.data,
                    img.caption || '',
                    post.title || 'Finna Desk image',
                  )
                }
                aria-label={`Preview image ${idx + 1} for ${post.title || 'post'}`}
                className="group relative overflow-hidden rounded-xl border border-hairline2 bg-paper p-1 transition-colors hover:border-ink"
              >
                <img
                  src={img.data}
                  alt={img.caption || post.title || 'Desk channel attachment'}
                  className="h-20 w-24 rounded-lg object-cover"
                />
                {idx === 1 && images.length > 2 && (
                  <span className="absolute inset-1 flex items-center justify-center rounded-lg bg-ink/70 font-mono text-xs font-bold text-paper">
                    +{images.length - 2}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Metrics strip */}
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-hairline pt-3 text-xs text-secondary">
        <span className="inline-flex items-center gap-1.5">
          <span className="font-medium">Views</span>
          <strong className="font-mono text-sm text-ink">
            {viewsCount.toLocaleString('en-IN')}
          </strong>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="font-medium">Votes</span>
          <strong className="font-mono text-sm text-ink">
            {votesCount.toLocaleString('en-IN')}
          </strong>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="font-medium">Reactions</span>
          <strong className="font-mono text-sm text-ink">
            {reactionsCount.toLocaleString('en-IN')}
          </strong>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="font-medium">Comments</span>
          <strong className="font-mono text-sm text-ink">
            {commentsCount.toLocaleString('en-IN')}
          </strong>
          {post.allow_comments === false && (
            <span className="rounded-pill border border-hairline bg-paper px-2 py-0.5 font-mono text-[10px] uppercase text-muted">
              Closed
            </span>
          )}
        </span>
      </div>

      {cardError && (
        <p role="alert" className="mt-3 text-xs font-medium text-wrong-dark">
          {cardError}
        </p>
      )}

      {/* 1-click actions bar */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5 border-t border-hairline pt-3.5">
        <div className="flex flex-wrap items-center gap-2">
          {(status === 'draft' || status === 'scheduled') && (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void runAction('publish', () => onPublishNow(post))}
              className="min-h-[36px] rounded-pill bg-ink px-4 py-1.5 text-xs font-semibold text-paper transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {busy === 'publish' ? 'Publishing…' : 'Publish now'}
            </button>
          )}

          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void runAction('pin', () => onTogglePin(post))}
            className={ACTION_BTN}
          >
            {busy === 'pin'
              ? 'Updating…'
              : post.pinned
                ? 'Unpin'
                : 'Pin to top'}
          </button>

          <button
            type="button"
            disabled={busy !== null}
            onClick={() => onQuote(post)}
            className={ACTION_BTN}
          >
            Quote / Follow-up
          </button>

          <button
            type="button"
            disabled={busy !== null}
            onClick={() => onEdit(post)}
            className={ACTION_BTN}
          >
            Edit
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {confirmDelete ? (
            <>
              <span className="text-xs font-medium text-wrong-dark">
                Delete permanently?
              </span>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void runAction('delete', () => onDelete(post))}
                className="min-h-[36px] rounded-pill border border-wrong bg-wrong px-3.5 py-1.5 text-xs font-semibold text-paper disabled:opacity-50"
              >
                {busy === 'delete' ? 'Deleting…' : 'Confirm delete'}
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => setConfirmDelete(false)}
                className={ACTION_BTN}
              >
                Cancel
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => setConfirmDelete(true)}
              className="min-h-[36px] rounded-pill border border-wrong/40 bg-wrong-soft px-3.5 py-1.5 text-xs font-semibold text-wrong-dark transition-colors hover:border-wrong disabled:opacity-50"
            >
              Delete
            </button>
          )}
        </div>
      </div>
    </article>
  )
}

export default function AdminDeskChannel() {
  const [statusFilter, setStatusFilter] = useState<AdminStatusFilter>('all')
  const [queryInput, setQueryInput] = useState('')
  const [searchQuery, setSearchQuery] = useState('')

  const [posts, setPosts] = useState<DeskFeedPost[]>([])
  const [counts, setCounts] = useState<StatusCounts>(EMPTY_COUNTS)
  const [total, setTotal] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [refreshEpoch, setRefreshEpoch] = useState(0)

  const [composerState, setComposerState] = useState<ComposerState | null>(null)
  const [lightbox, setLightbox] = useState<{
    src: string
    caption: string
    title: string
  } | null>(null)

  const requestIdRef = useRef(0)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearchQuery(queryInput.trim())
    }, 250)
    return () => window.clearTimeout(timer)
  }, [queryInput])

  useEffect(() => {
    if (!lightbox) return
    const unregister = registerBackHandler(() => {
      setLightbox(null)
      return true
    })
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightbox(null)
    }
    window.addEventListener('keydown', onKey)
    return () => {
      unregister()
      window.removeEventListener('keydown', onKey)
    }
  }, [lightbox])

  const showNotice = useCallback((message: string) => {
    setNotice(message)
    window.setTimeout(() => {
      setNotice((curr) => (curr === message ? '' : curr))
    }, 4000)
  }, [])

  const loadPosts = useCallback(
    async (offset = 0, append = false) => {
      const reqId = ++requestIdRef.current
      if (append) setLoadingMore(true)
      else setLoading(true)
      setError('')

      try {
        const res = await listAdminDeskFeed({
          status: statusFilter,
          q: searchQuery || undefined,
          limit: PAGE_SIZE,
          offset,
        })
        if (reqId !== requestIdRef.current) return
        setCounts(res.counts || EMPTY_COUNTS)
        setTotal(res.total)
        setHasMore(Boolean(res.has_more))
        setPosts((prev) => {
          if (!append) return res.items
          const seen = new Set(prev.map((item) => item.id))
          return [...prev, ...res.items.filter((item) => !seen.has(item.id))]
        })
      } catch (err) {
        if (reqId !== requestIdRef.current) return
        setError(
          err instanceof Error
            ? err.message
            : 'Could not load Finna Desk posts.',
        )
      } finally {
        if (reqId === requestIdRef.current) {
          setLoading(false)
          setLoadingMore(false)
        }
      }
    },
    [statusFilter, searchQuery],
  )

  useEffect(() => {
    void loadPosts(0, false)
  }, [loadPosts, refreshEpoch])

  const loadedEngagement = useMemo(() => {
    let views = 0
    let votes = 0
    let reactions = 0
    let comments = 0
    for (const post of posts) {
      views += post.view_count ?? 0
      votes += post.poll_total_votes ?? 0
      reactions += totalReactions(post)
      comments += post.comment_count ?? 0
    }
    return { views, votes, reactions, comments }
  }, [posts])

  async function handlePublishNow(post: DeskFeedPost) {
    const updated = await updateDeskPost(post.id, {
      published: true,
      publish_at: null,
    })
    setPosts((prev) => {
      if (statusFilter === 'draft' || statusFilter === 'scheduled') {
        return prev.filter((item) => item.id !== updated.id)
      }
      return prev.map((item) => (item.id === updated.id ? updated : item))
    })
    showNotice(`Published "${updated.title || 'post'}" to the live channel.`)
    setRefreshEpoch((n) => n + 1)
  }

  async function handleTogglePin(post: DeskFeedPost) {
    const updated = await updateDeskPost(post.id, { pinned: !post.pinned })
    setPosts((prev) => {
      const next = prev.map((item) => (item.id === updated.id ? updated : item))
      return [...next].sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
        return (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0)
      })
    })
    showNotice(updated.pinned ? 'Pinned post to top of channel.' : 'Unpinned post.')
  }

  async function handleDelete(post: DeskFeedPost) {
    await deleteDeskPost(post.id)
    setPosts((prev) => prev.filter((item) => item.id !== post.id))
    setTotal((prev) => Math.max(0, prev - 1))
    showNotice('Deleted post permanently.')
    setRefreshEpoch((n) => n + 1)
  }

  function handleComposerSaved(savedPost: DeskFeedPost, isEdit: boolean) {
    setComposerState(null)
    const status = getPostStatus(savedPost)
    if (isEdit) {
      showNotice(`Saved changes to "${savedPost.title || 'post'}".`)
    } else if (status === 'draft') {
      showNotice('Saved post as a draft.')
    } else if (status === 'scheduled') {
      showNotice(`Scheduled post for ${formatIstDateTime(savedPost.publish_at)}.`)
    } else {
      showNotice('Published new post to Finna Desk.')
    }
    setRefreshEpoch((n) => n + 1)
  }

  return (
    <section
      aria-label="Finna Desk Study Channel Manager"
      className="mt-5 space-y-5"
    >
      <header className="rounded-2xl border border-hairline bg-card p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.08em] text-muted">
              Study channel broadcasts
            </p>
            <h2 className="mt-1 font-display text-2xl font-bold text-ink">
              Finna Desk · Study Channel Manager
            </h2>
            <p className="mt-1.5 max-w-2xl text-sm text-secondary">
              Publish, schedule, pin, quote, and track study notes, quiz polls, visual
              posters, and exam notices shown on the Finna Home channel.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              to="/home"
              className="inline-flex min-h-[42px] items-center rounded-xl border border-hairline2 bg-card px-3.5 py-2 text-sm font-semibold text-ink no-underline transition-colors hover:border-ink"
            >
              View live feed →
            </Link>
            <button
              type="button"
              onClick={() =>
                setComposerState({ initialPost: null, replyToPost: null })
              }
              className="min-h-[42px] rounded-xl bg-ink px-4 py-2 text-sm font-semibold text-paper transition-opacity hover:opacity-90"
            >
              + New Post
            </button>
          </div>
        </div>

        {/* Live summary stats & status filter tabs */}
        <div
          role="tablist"
          aria-label="Desk channel status filter"
          className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4"
        >
          {STATUS_TABS.map((tabItem) => {
            const active = statusFilter === tabItem.id
            const count = counts[tabItem.id] ?? 0
            return (
              <button
                key={tabItem.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStatusFilter(tabItem.id)}
                className={`rounded-xl border px-4 py-3 text-left transition-colors ${
                  active
                    ? 'border-ink bg-paper'
                    : 'border-hairline bg-card hover:border-hairline2'
                }`}
              >
                <span className="block text-xs font-medium text-secondary">
                  {tabItem.label}
                </span>
                <span className="mt-1 block font-mono text-xl font-bold text-ink">
                  {count.toLocaleString('en-IN')}
                </span>
              </button>
            )
          })}
        </div>

        {/* Live engagement totals for currently loaded posts */}
        {!loading && posts.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 rounded-xl border border-hairline bg-paper px-4 py-2.5 text-xs text-secondary">
            <span className="font-mono uppercase tracking-[0.06em] text-muted">
              Loaded view totals
            </span>
            <span>
              <strong className="font-mono text-ink">
                {loadedEngagement.views.toLocaleString('en-IN')}
              </strong>{' '}
              views
            </span>
            <span>
              <strong className="font-mono text-ink">
                {loadedEngagement.votes.toLocaleString('en-IN')}
              </strong>{' '}
              poll votes
            </span>
            <span>
              <strong className="font-mono text-ink">
                {loadedEngagement.reactions.toLocaleString('en-IN')}
              </strong>{' '}
              reactions
            </span>
            <span>
              <strong className="font-mono text-ink">
                {loadedEngagement.comments.toLocaleString('en-IN')}
              </strong>{' '}
              comments
            </span>
          </div>
        )}

        {/* Search & Refresh */}
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label className="min-w-[220px] flex-1 text-xs font-semibold text-secondary">
            Search channel posts
            <input
              type="search"
              maxLength={100}
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              placeholder="Headline, body, tag, poll question, or poster name…"
              className={`${CONTROL} mt-1 w-full`}
            />
          </label>
          <button
            type="button"
            disabled={loading}
            onClick={() => setRefreshEpoch((n) => n + 1)}
            className={CONTROL}
          >
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </header>

      {notice && (
        <div
          role="status"
          className="rounded-2xl border border-correct/40 bg-correct-soft px-4 py-3 text-sm font-medium text-correct-dark"
        >
          {notice}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-2xl border border-wrong/40 bg-wrong-soft p-4 text-sm text-wrong-dark"
        >
          <p>{error}</p>
          <button
            type="button"
            onClick={() => setRefreshEpoch((n) => n + 1)}
            className={`${CONTROL} mt-3`}
          >
            Retry
          </button>
        </div>
      )}

      <div className="flex items-center justify-between text-xs text-secondary">
        <span role="status">
          {loading
            ? 'Loading channel posts…'
            : `Showing ${posts.length} of ${total} matching post${total === 1 ? '' : 's'} · Pinned first, then newest`}
        </span>
      </div>

      {!loading && !error && posts.length === 0 && (
        <div className="rounded-2xl border border-hairline bg-card p-8 text-center">
          <h3 className="font-display text-lg font-bold text-ink">
            No posts in this view
          </h3>
          <p className="mt-1.5 text-sm text-secondary">
            {searchQuery
              ? 'Try clearing your search query or switching to All posts.'
              : statusFilter === 'scheduled'
                ? 'No upcoming scheduled posts right now.'
                : statusFilter === 'draft'
                  ? 'No saved drafts right now.'
                  : 'Create your first Finna Desk post to publish to learners.'}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
            {(statusFilter !== 'all' || searchQuery) && (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('all')
                  setQueryInput('')
                  setSearchQuery('')
                }}
                className={CONTROL}
              >
                Show all posts
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                setComposerState({ initialPost: null, replyToPost: null })
              }
              className="min-h-[42px] rounded-xl bg-ink px-4 py-2 text-sm font-semibold text-paper"
            >
              + New Post
            </button>
          </div>
        </div>
      )}

      <div className="space-y-4">
        {posts.map((post) => (
          <DeskPostCard
            key={post.id}
            post={post}
            onPublishNow={handlePublishNow}
            onTogglePin={handleTogglePin}
            onQuote={(target) =>
              setComposerState({ initialPost: null, replyToPost: target })
            }
            onEdit={(target) =>
              setComposerState({ initialPost: target, replyToPost: null })
            }
            onDelete={handleDelete}
            onPreviewImage={(src, caption, title) =>
              setLightbox({ src, caption, title })
            }
          />
        ))}
      </div>

      {hasMore && !loading && (
        <div className="flex justify-center py-3">
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => void loadPosts(posts.length, true)}
            className={CONTROL}
          >
            {loadingMore ? 'Loading more…' : `Load ${PAGE_SIZE} more posts`}
          </button>
        </div>
      )}

      {composerState && (
        <DeskPostComposerModal
          initialPost={composerState.initialPost}
          replyToPost={composerState.replyToPost}
          onClose={() => setComposerState(null)}
          onSaved={handleComposerSaved}
        />
      )}

      {lightbox &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="presentation"
            onClick={(e) => {
              if (e.target === e.currentTarget) setLightbox(null)
            }}
            className="fixed inset-0 z-[100] flex items-center justify-center bg-ink/80 p-4 backdrop-blur-sm"
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={`Image preview for ${lightbox.title}`}
              className="max-h-[92vh] max-w-[92vw] overflow-auto rounded-2xl border border-hairline bg-card p-4 shadow-xl"
            >
              <div className="mb-3 flex items-center justify-between gap-4">
                <span className="text-xs font-bold text-ink">
                  {lightbox.title}
                </span>
                <button
                  type="button"
                  onClick={() => setLightbox(null)}
                  className="min-h-[36px] rounded-pill border border-hairline2 bg-paper px-3.5 py-1 text-xs font-semibold text-ink hover:border-ink"
                >
                  Close
                </button>
              </div>
              <img
                src={lightbox.src}
                alt={lightbox.caption || lightbox.title}
                className="max-h-[76vh] w-auto rounded-xl border border-hairline object-contain"
              />
              {lightbox.caption && (
                <p className="mt-2.5 text-center text-xs text-secondary">
                  {lightbox.caption}
                </p>
              )}
            </div>
          </div>,
          document.body,
        )}
    </section>
  )
}
