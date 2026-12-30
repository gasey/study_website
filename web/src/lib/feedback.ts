import { accountContext, checkSessionRejected } from './accountContext'
import { compressFeedImage, getDeskDeviceId } from './deskFeed'
import { extractApiError } from './extractError'
import { isCapacitorNative } from './nativeBridge'
import { clearAdminReadCache, reviewRequest, reviewSession } from './review'

export { compressFeedImage, getDeskDeviceId }

export type FeedbackCategory =
  | 'bug'
  | 'question_error'
  | 'complaint'
  | 'feature'
  | 'content_request'
  | 'account_billing'
  | 'other'

export type FeedbackSeverity = 'low' | 'normal' | 'urgent'

export type FeedbackPlatform = 'web' | 'android_app' | 'ios_app' | 'expo_native'

export type FeedbackStatus = 'open' | 'in_review' | 'resolved' | 'closed'

export interface FeedbackTicket {
  id: string
  reference_code: string
  category: FeedbackCategory
  severity: FeedbackSeverity
  subject: string
  message: string
  status: FeedbackStatus
  page_url: string
  platform: FeedbackPlatform
  has_screenshot: boolean
  admin_reply: string
  created_at: string
  updated_at: string
  resolved_at: string | null
}

export interface AdminFeedbackTicket extends FeedbackTicket {
  app_version: string
  contact_name: string
  contact_email: string
  screenshot_data: string | null
  user_id: string | null
  admin_notes: string
  resolved_by: string | null
}

export interface FeedbackCounts {
  open: number
  in_review: number
  resolved: number
  closed: number
  all: number
}

export interface FeedbackCreatePayload {
  category: FeedbackCategory
  severity?: FeedbackSeverity
  subject: string
  message: string
  page_url?: string
  platform?: FeedbackPlatform
  app_version?: string
  contact_name?: string
  contact_email?: string
  screenshot_data?: string | null
}

export interface FeedbackAdminUpdatePayload {
  status?: FeedbackStatus
  admin_reply?: string
  admin_notes?: string
}

export interface MyFeedbackResponse {
  items: FeedbackTicket[]
  total: number
}

export interface AdminFeedbackResponse {
  items: AdminFeedbackTicket[]
  total: number
  has_more: boolean
  counts: FeedbackCounts
}

export interface FeedbackCategoryOption {
  id: FeedbackCategory
  label: string
  hint: string
  icon: string
}

export const FEEDBACK_CATEGORIES: readonly FeedbackCategoryOption[] = [
  {
    id: 'bug',
    label: 'Bug / Something broken',
    hint: 'Page errors, buttons not responding, or display issues',
    icon: '🐞',
  },
  {
    id: 'question_error',
    label: 'Wrong question / Answer key',
    hint: 'Typos, missing options, or an answer key that needs checking',
    icon: '📝',
  },
  {
    id: 'complaint',
    label: 'Complaint / Report issue',
    hint: 'Report a concern, moderation problem, or service complaint',
    icon: '⚠️',
  },
  {
    id: 'feature',
    label: 'Feature idea',
    hint: 'Suggest an improvement or study tool you would like to see',
    icon: '💡',
  },
  {
    id: 'content_request',
    label: 'Exam / Paper request',
    hint: 'Ask for a past paper, syllabus guide, or exam track',
    icon: '📚',
  },
  {
    id: 'account_billing',
    label: 'Account / Access help',
    hint: 'Sign-in, profile, plan, or Pro access questions',
    icon: '🔑',
  },
  {
    id: 'other',
    label: 'Other',
    hint: 'General feedback or anything else for the Finna team',
    icon: '💬',
  },
] as const

export const FEEDBACK_SEVERITIES: readonly {
  id: FeedbackSeverity
  label: string
  hint: string
}[] = [
  { id: 'low', label: 'Low', hint: 'Minor note or idea' },
  { id: 'normal', label: 'Normal', hint: 'Standard issue' },
  { id: 'urgent', label: 'Urgent', hint: 'Blocking study right now' },
] as const

export const FEEDBACK_STATUS_META: Record<
  FeedbackStatus,
  { label: string; pillClass: string }
> = {
  open: {
    label: 'Open',
    pillClass: 'border-exams/40 bg-exams-soft text-exams-dark',
  },
  in_review: {
    label: 'In review',
    pillClass: 'border-practice/40 bg-practice-soft text-practice-dark',
  },
  resolved: {
    label: 'Resolved',
    pillClass: 'border-correct/40 bg-correct-soft text-correct-dark',
  },
  closed: {
    label: 'Closed',
    pillClass: 'border-hairline2 bg-canvas text-secondary',
  },
}

export const FEEDBACK_PLATFORM_LABELS: Record<FeedbackPlatform, string> = {
  web: 'Web',
  android_app: 'Android App',
  ios_app: 'iOS App',
  expo_native: 'Finna Native',
}

export function feedbackCategoryMeta(category: string): FeedbackCategoryOption {
  return (
    FEEDBACK_CATEGORIES.find((item) => item.id === category) ||
    FEEDBACK_CATEGORIES[FEEDBACK_CATEGORIES.length - 1]
  )
}

export function feedbackPlatformLabel(platform: string): string {
  return (
    (FEEDBACK_PLATFORM_LABELS as Record<string, string>)[platform] || platform || 'Web'
  )
}

export function detectFeedbackPlatform(): FeedbackPlatform {
  return isCapacitorNative() ? 'android_app' : 'web'
}

export function formatFeedbackRelativeTime(iso: string): string {
  const ts = Date.parse(iso)
  if (Number.isNaN(ts)) return iso
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (diffSec < 60) return 'Just now'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h ago`
  const diffDay = Math.floor(diffHr / 24)
  if (diffDay < 14) return `${diffDay}d ago`
  return new Date(ts).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  let payload: unknown = null
  try {
    payload = await res.json()
  } catch {
    // Non-JSON response body
  }
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>
    if (Array.isArray(obj.detail)) {
      const msgs = obj.detail
        .map((item) =>
          item && typeof item === 'object' && typeof (item as { msg?: unknown }).msg === 'string'
            ? (item as { msg: string }).msg
            : '',
        )
        .filter(Boolean)
      if (msgs.length) return msgs.join('; ')
    }
  }
  return extractApiError(payload, res.statusText, fallback)
}

export async function submitFeedback(
  payload: FeedbackCreatePayload,
): Promise<FeedbackTicket> {
  const identity = await accountContext().catch(() => null)
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-device-id': getDeskDeviceId(),
  }
  if (identity?.authenticated && identity.csrf) {
    headers['x-review-csrf'] = identity.csrf
  }

  const body: FeedbackCreatePayload = {
    category: payload.category,
    severity: payload.severity ?? 'normal',
    subject: payload.subject.trim(),
    message: payload.message.trim(),
    page_url: (payload.page_url ?? '').trim().slice(0, 500),
    platform: payload.platform ?? detectFeedbackPlatform(),
    app_version: (payload.app_version ?? '').trim().slice(0, 60),
    contact_name: (payload.contact_name ?? '').trim().slice(0, 100),
    contact_email: (payload.contact_email ?? '').trim().slice(0, 180),
    screenshot_data: payload.screenshot_data ?? null,
  }

  const res = await fetch('/api/feedback', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(body),
  })

  if (!res.ok) {
    if (res.status === 401 && identity) {
      await checkSessionRejected(identity)
    }
    throw new Error(
      await parseErrorMessage(
        res,
        'Could not send your feedback right now. Please try again.',
      ),
    )
  }

  return (await res.json()) as FeedbackTicket
}

export async function listMyFeedback(): Promise<MyFeedbackResponse> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  try {
    const res = await fetch('/api/feedback/mine', {
      method: 'GET',
      credentials: 'include',
      signal: controller.signal,
      headers: {
        'x-device-id': getDeskDeviceId(),
      },
    })
    if (!res.ok) {
      throw new Error(
        await parseErrorMessage(
          res,
          'Could not load your submitted tickets right now.',
        ),
      )
    }
    return (await res.json()) as MyFeedbackResponse
  } catch (err) {
    if (controller.signal.aborted) {
      throw new Error('Request timed out. Please try again.')
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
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
    const message = await parseErrorMessage(
      res,
      'Could not update feedback ticket. Please try again.',
    )
    if (res.status === 401) {
      await checkSessionRejected(identity)
    }
    if (res.status === 403 && /authenticator/i.test(message)) {
      window.dispatchEvent(new Event('ism-review-session-stale'))
    }
    throw new Error(message)
  }
  clearAdminReadCache()
  return (await res.json()) as T
}

export function listAdminFeedback(
  params: {
    status?: FeedbackStatus | 'all' | ''
    category?: FeedbackCategory | 'all' | ''
    q?: string
    limit?: number
    offset?: number
  } = {},
): Promise<AdminFeedbackResponse> {
  const qs = new URLSearchParams()
  if (params.status && params.status !== 'all') qs.set('status', params.status)
  if (params.category && params.category !== 'all') qs.set('category', params.category)
  if (params.q && params.q.trim()) qs.set('q', params.q.trim())
  if (params.limit !== undefined) qs.set('limit', String(params.limit))
  if (params.offset !== undefined) qs.set('offset', String(params.offset))
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return reviewRequest<AdminFeedbackResponse>(`/admin/feedback${suffix}`)
}

export function updateAdminFeedback(
  id: string,
  patch: FeedbackAdminUpdatePayload,
): Promise<AdminFeedbackTicket> {
  return staffMutate<AdminFeedbackTicket>(
    'PATCH',
    `/admin/feedback/${encodeURIComponent(id)}`,
    patch,
  )
}

export function deleteAdminFeedback(
  id: string,
): Promise<{ deleted: boolean; id: string }> {
  return staffMutate<{ deleted: boolean; id: string }>(
    'DELETE',
    `/admin/feedback/${encodeURIComponent(id)}`,
  )
}
