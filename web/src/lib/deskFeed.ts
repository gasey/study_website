import { accountContext, checkSessionRejected } from './accountContext'
import { extractApiError } from './extractError'
import { reviewRequest, reviewSession } from './review'

export type DeskFeedKind = 'note' | 'poll' | 'poster' | 'tip' | 'news'
export type DeskFeedEmoji = 'fire' | 'like' | 'bulb' | 'heart' | 'clap'
export type DeskFeedRoleLabel = 'Admin' | 'Mentor' | 'Contributor' | 'Finna Desk'

export const DESK_FEED_EMOJIS: readonly { key: DeskFeedEmoji; symbol: string; label: string }[] = [
  { key: 'fire', symbol: '🔥', label: 'Fire' },
  { key: 'like', symbol: '👍', label: 'Helpful' },
  { key: 'bulb', symbol: '💡', label: 'Insightful' },
  { key: 'heart', symbol: '❤️', label: 'Love' },
  { key: 'clap', symbol: '🙏', label: 'Thanks' },
] as const

export const DESK_FEED_ROLES: readonly DeskFeedRoleLabel[] = [
  'Admin',
  'Mentor',
  'Contributor',
  'Finna Desk',
] as const

export const DESK_FEED_TAGS: readonly string[] = [
  'Daily Fact',
  'Quiz Poll',
  'Maths Trick',
  'Mizoram News',
  'MPSC Notice',
  'SSC Tip',
  'Poster',
  'General',
] as const

export const FINNA_CTA_PRESETS: readonly { label: string; ctaLabel: string; path: string }[] = [
  { label: 'UDC', ctaLabel: 'Practise MPSC UDC', path: '/exams/udc' },
  { label: 'LDC', ctaLabel: 'Practise MPSC LDC', path: '/exams/ldc' },
  { label: 'MCS Prelims', ctaLabel: 'Practise MCS Prelims', path: '/exams/combined-prelims' },
  {
    label: 'Group B Non-Gazetted',
    ctaLabel: 'Practise Group B Non-Gazetted',
    path: '/exams/group-b-non-gazetted',
  },
  { label: 'SSC Exam Guide', ctaLabel: 'Open SSC Exam Guide', path: '/exams/ssc' },
  {
    label: 'Computer Knowledge',
    ctaLabel: 'Practise Basic Computer Knowledge',
    path: '/library/subjects/computer-science',
  },
  {
    label: 'Essay & Writing Studio',
    ctaLabel: 'Open Essay & Writing Studio',
    path: '/essay',
  },
  {
    label: 'Daily Current Affairs',
    ctaLabel: 'Read Daily Current Affairs',
    path: '/daily-brief',
  },
] as const

export interface DeskFeedImage {
  data: string
  caption: string
}

export interface DeskFeedReplyRef {
  id: string
  poster_name: string
  title: string
  snippet: string
  has_image?: boolean
}

export interface DeskFeedComment {
  id: string
  post_id: string
  author_name: string
  is_staff: boolean
  body: string
  created_at: string
}

export interface DeskFeedPollOption {
  index: number
  text: string
  votes: number
  pct: number
}

export interface DeskFeedPost {
  id: string
  kind: DeskFeedKind
  tag: string
  title: string
  body: string
  poster_name: string
  poster_role: DeskFeedRoleLabel
  credit_text: string
  source_url: string
  image_data: string | null
  image_caption: string
  images: DeskFeedImage[]
  reply_to_id: string | null
  reply_to: DeskFeedReplyRef | null
  allow_comments: boolean
  comment_count: number
  cta_label: string
  cta_path: string
  view_count: number
  is_saved: boolean
  publish_at: string | null
  poll_question: string
  poll_options: DeskFeedPollOption[]
  poll_total_votes: number
  my_vote: number | null
  is_quiz_poll: boolean
  poll_correct_index: number | null
  poll_explanation: string
  reactions: Record<DeskFeedEmoji, number>
  my_reactions: DeskFeedEmoji[]
  pinned: boolean
  published: boolean
  created_at: string
  updated_at: string
}

export interface DeskFeedListResponse {
  items: DeskFeedPost[]
  total: number
  has_more: boolean
}

export type DeskFeedAdminStatus = 'all' | 'published' | 'scheduled' | 'draft'

export interface DeskFeedAdminListResponse {
  items: DeskFeedPost[]
  total: number
  has_more: boolean
  counts: {
    all: number
    published: number
    scheduled: number
    draft: number
  }
}

export interface DeskFeedVoteResponse {
  post_id: string
  my_vote: number
  poll_options: DeskFeedPollOption[]
  poll_total_votes: number
  is_quiz_poll: boolean
  poll_correct_index: number | null
  poll_explanation: string
}

export interface DeskFeedReactResponse {
  post_id: string
  reactions: Record<DeskFeedEmoji, number>
  my_reactions: DeskFeedEmoji[]
}

export interface DeskFeedPayload {
  kind?: DeskFeedKind
  tag?: string
  title?: string
  body?: string
  poster_name?: string
  poster_role?: DeskFeedRoleLabel
  credit_text?: string
  source_url?: string
  image_data?: string | null
  image_caption?: string
  images?: DeskFeedImage[]
  reply_to_id?: string | null
  allow_comments?: boolean
  cta_label?: string
  cta_path?: string
  publish_at?: string | null
  poll_question?: string
  poll_options?: string[]
  poll_correct_index?: number | null
  poll_explanation?: string
  pinned?: boolean
  published?: boolean
}

const DESK_DEVICE_KEY = 'finna.desk_device_id.v1'
let memoryDeviceId: string | null = null

function generateDeviceId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  const bytes = new Uint8Array(16)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256)
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Persistent per-browser device ID used for guest poll votes & emoji reactions. */
export function getDeskDeviceId(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      const existing = localStorage.getItem(DESK_DEVICE_KEY)
      if (existing && existing.trim().length >= 8) return existing.trim()
      const fresh = generateDeviceId()
      localStorage.setItem(DESK_DEVICE_KEY, fresh)
      return fresh
    }
  } catch {
    // Fall back to in-memory ID in private/restricted storage contexts.
  }
  if (!memoryDeviceId) memoryDeviceId = generateDeviceId()
  return memoryDeviceId
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  let payload: unknown = null
  try {
    payload = await res.json()
  } catch {
    // Non-JSON response body
  }
  return extractApiError(payload, res.statusText, fallback)
}

async function publicEngagePost<T>(path: string, body?: unknown): Promise<T> {
  const identity = await accountContext().catch(() => null)
  const headers: Record<string, string> = {
    'x-device-id': getDeskDeviceId(),
  }
  if (body !== undefined) {
    headers['content-type'] = 'application/json'
  }
  if (identity?.authenticated && identity.csrf) {
    headers['x-review-csrf'] = identity.csrf
  }

  const res = await fetch(`/api${path}`, {
    method: 'POST',
    credentials: 'include',
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })

  if (!res.ok) {
    if (res.status === 401 && identity) {
      await checkSessionRejected(identity)
    }
    throw new Error(await parseErrorMessage(res, 'Could not save your response. Please try again.'))
  }
  return (await res.json()) as T
}

async function staffMutate<T>(
  method: 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<T> {
  const identity = await accountContext()
  const session = await reviewSession()
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-device-id': getDeskDeviceId(),
    'x-review-csrf': session.csrf,
  }
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'include',
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  if (!res.ok) {
    const message = await parseErrorMessage(res, 'Could not update post. Please try again.')
    if (res.status === 401) {
      await checkSessionRejected(identity)
    }
    if (res.status === 403 && /authenticator/i.test(message)) {
      window.dispatchEvent(new Event('ism-review-session-stale'))
    }
    throw new Error(message)
  }
  return (await res.json()) as T
}

export async function listDeskFeed(
  params: {
    limit?: number
    offset?: number
    kind?: DeskFeedKind
    tag?: string
    q?: string
    saved_only?: boolean
    post_id?: string
  } = {},
): Promise<DeskFeedListResponse> {
  const qs = new URLSearchParams()
  if (params.limit !== undefined) qs.set('limit', String(params.limit))
  if (params.offset !== undefined) qs.set('offset', String(params.offset))
  if (params.kind) qs.set('kind', params.kind)
  if (params.tag) qs.set('tag', params.tag)
  if (params.q && params.q.trim()) qs.set('q', params.q.trim())
  if (params.saved_only) qs.set('saved_only', 'true')
  if (params.post_id && params.post_id.trim()) qs.set('post_id', params.post_id.trim())
  const suffix = qs.toString() ? `?${qs.toString()}` : ''

  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 15000)
  try {
    const res = await fetch(`/api/desk-feed${suffix}`, {
      method: 'GET',
      credentials: 'include',
      signal: controller.signal,
      headers: {
        'x-device-id': getDeskDeviceId(),
      },
    })
    if (!res.ok) {
      throw new Error(await parseErrorMessage(res, 'Study channel could not load right now.'))
    }
    return (await res.json()) as DeskFeedListResponse
  } catch (err) {
    if (controller.signal.aborted) {
      throw new Error('Request timed out. Please try again.')
    }
    throw err
  } finally {
    window.clearTimeout(timer)
  }
}

export function listAdminDeskFeed(
  params: {
    status?: DeskFeedAdminStatus
    q?: string
    limit?: number
    offset?: number
  } = {},
): Promise<DeskFeedAdminListResponse> {
  const qs = new URLSearchParams()
  if (params.status) qs.set('status', params.status)
  if (params.q && params.q.trim()) qs.set('q', params.q.trim())
  if (params.limit !== undefined) qs.set('limit', String(params.limit))
  if (params.offset !== undefined) qs.set('offset', String(params.offset))
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return reviewRequest<DeskFeedAdminListResponse>(`/admin/desk-feed${suffix}`)
}

export function voteDeskPoll(postId: string, optionIndex: number): Promise<DeskFeedVoteResponse> {
  return publicEngagePost<DeskFeedVoteResponse>(
    `/desk-feed/${encodeURIComponent(postId)}/vote`,
    { option_index: optionIndex },
  )
}

export function reactDeskPost(postId: string, emoji: DeskFeedEmoji): Promise<DeskFeedReactResponse> {
  return publicEngagePost<DeskFeedReactResponse>(
    `/desk-feed/${encodeURIComponent(postId)}/react`,
    { emoji },
  )
}

export function toggleDeskBookmark(
  postId: string,
): Promise<{ post_id: string; is_saved: boolean }> {
  return publicEngagePost<{ post_id: string; is_saved: boolean }>(
    `/desk-feed/${encodeURIComponent(postId)}/bookmark`,
  )
}

export async function recordDeskView(postId: string): Promise<void> {
  try {
    const identity = await accountContext().catch(() => null)
    const headers: Record<string, string> = {
      'x-device-id': getDeskDeviceId(),
    }
    if (identity?.authenticated && identity.csrf) {
      headers['x-review-csrf'] = identity.csrf
    }
    await fetch(`/api/desk-feed/${encodeURIComponent(postId)}/view`, {
      method: 'POST',
      credentials: 'include',
      headers,
    })
  } catch {
    // View beacons are best-effort and never block or alert the learner.
  }
}

export async function listDeskComments(
  postId: string,
): Promise<{ items: DeskFeedComment[]; total: number }> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 15000)
  try {
    const res = await fetch(`/api/desk-feed/${encodeURIComponent(postId)}/comments`, {
      method: 'GET',
      credentials: 'include',
      signal: controller.signal,
      headers: {
        'x-device-id': getDeskDeviceId(),
      },
    })
    if (!res.ok) {
      throw new Error(await parseErrorMessage(res, 'Could not load comments right now.'))
    }
    return (await res.json()) as { items: DeskFeedComment[]; total: number }
  } catch (err) {
    if (controller.signal.aborted) {
      throw new Error('Request timed out. Please try again.')
    }
    throw err
  } finally {
    window.clearTimeout(timer)
  }
}

export function postDeskComment(postId: string, body: string): Promise<DeskFeedComment> {
  return publicEngagePost<DeskFeedComment>(
    `/desk-feed/${encodeURIComponent(postId)}/comments`,
    { body },
  )
}

export function deleteDeskComment(
  commentId: string,
): Promise<{ deleted: boolean; id: string }> {
  return staffMutate<{ deleted: boolean; id: string }>(
    'DELETE',
    `/admin/desk-feed/comments/${encodeURIComponent(commentId)}`,
  )
}

export function createDeskPost(payload: DeskFeedPayload): Promise<DeskFeedPost> {
  return reviewRequest<DeskFeedPost>('/admin/desk-feed', payload)
}

export function updateDeskPost(postId: string, payload: DeskFeedPayload): Promise<DeskFeedPost> {
  return staffMutate<DeskFeedPost>('PATCH', `/admin/desk-feed/${encodeURIComponent(postId)}`, payload)
}

export function deleteDeskPost(postId: string): Promise<{ deleted: boolean; id: string }> {
  return staffMutate<{ deleted: boolean; id: string }>(
    'DELETE',
    `/admin/desk-feed/${encodeURIComponent(postId)}`,
  )
}

export async function isDeskViewerSignedIn(): Promise<boolean> {
  try {
    const identity = await accountContext()
    return Boolean(identity?.authenticated)
  } catch {
    return false
  }
}

const MAX_IMAGE_WIDTH = 1200
const MAX_IMAGE_HEIGHT = 1800
const MAX_DATA_URI_CHARS = 450 * 1024

function loadImageElement(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Could not read that image file. Try PNG, JPEG, or WebP.'))
    }
    img.src = url
  })
}

function encodeCanvas(canvas: HTMLCanvasElement, quality: number): string {
  const webp = canvas.toDataURL('image/webp', quality)
  if (webp.startsWith('data:image/webp;base64,')) {
    return webp
  }
  return canvas.toDataURL('image/jpeg', quality)
}

/**
 * Compresses an uploaded or pasted image client-side using HTML <canvas>:
 * max width 1200px, exports WebP (or JPEG fallback) data URI <= 450 KB.
 */
export async function compressFeedImage(file: File | Blob): Promise<string> {
  if (!file || (file.type && !file.type.startsWith('image/'))) {
    throw new Error('Please choose an image file (PNG, JPEG, or WebP).')
  }
  const img = await loadImageElement(file)
  const srcW = img.naturalWidth || img.width
  const srcH = img.naturalHeight || img.height
  if (!srcW || !srcH) {
    throw new Error('Image dimensions could not be read.')
  }

  let scale = Math.min(1, MAX_IMAGE_WIDTH / srcW, MAX_IMAGE_HEIGHT / srcH)
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('Image processing is not available in this browser.')
  }

  const qualities = [0.84, 0.74, 0.62, 0.5]
  let best = ''

  for (let pass = 0; pass < 3; pass += 1) {
    const w = Math.max(1, Math.round(srcW * scale))
    const h = Math.max(1, Math.round(srcH * scale))
    canvas.width = w
    canvas.height = h
    ctx.fillStyle = '#FFFFFF'
    ctx.fillRect(0, 0, w, h)
    ctx.drawImage(img, 0, 0, w, h)

    for (const q of qualities) {
      const candidate = encodeCanvas(canvas, q)
      best = candidate
      if (candidate.length <= MAX_DATA_URI_CHARS) {
        return candidate
      }
    }
    scale *= 0.78
  }

  if (best && best.length <= 850_000) {
    return best
  }
  throw new Error('Image is still too large after compression. Try a smaller screenshot or crop it first.')
}
