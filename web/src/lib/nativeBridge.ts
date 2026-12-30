/**
 * Native bridge helpers for Finna's Capacitor Android shell (`MainActivity.java`)
 * with clean web fallbacks when running in standard browsers or headless tests.
 */

export type NativeNotificationPermissionStatus = 'granted' | 'prompt' | 'denied' | 'unsupported'

export interface NativeExamReminderPayload {
  examId: string
  examTitle: string
  examDate: string
  route: string
  leadDays: number[]
  hour?: number
  minute?: number
}

export interface NativeScheduleRemindersResult {
  ok: boolean
  scheduled: number
  error?: string
}

export interface NativeCancelRemindersResult {
  ok: boolean
  error?: string
}

export const NATIVE_NOTIFICATION_PERMISSION_EVENT = 'finna-notification-permission'

interface FinnaNativeBridge {
  setTheme?: (bgHex: string, isDark: boolean) => void
  printPage?: () => void
  setModalOpen?: (open: boolean) => void
  saveBase64File?: (filename: string, mimeType: string, base64Data: string) => void
  getNotificationPermissionStatus?: () => string
  requestNotificationPermission?: () => void
  scheduleExamReminders?: (payloadJson: string) => string
  cancelExamReminders?: (examId: string) => string
}

interface FinnaWindow extends Window {
  Capacitor?: {
    isNativePlatform?: () => boolean
    getPlatform?: () => string
  }
  FinnaNative?: FinnaNativeBridge
  __finnaHandleBack?: () => boolean
}

function getWin(): FinnaWindow | null {
  return typeof window !== 'undefined' ? (window as FinnaWindow) : null
}

export function isCapacitorNative(): boolean {
  try {
    return Boolean(getWin()?.Capacitor?.isNativePlatform?.())
  } catch {
    return false
  }
}

export function hasNativeReminders(): boolean {
  try {
    const native = getWin()?.FinnaNative
    return Boolean(
      native &&
        typeof native.scheduleExamReminders === 'function' &&
        typeof native.cancelExamReminders === 'function',
    )
  } catch {
    return false
  }
}

function normalizePermissionStatus(raw: unknown): NativeNotificationPermissionStatus {
  if (raw === 'granted' || raw === 'prompt' || raw === 'denied' || raw === 'unsupported') {
    return raw
  }
  return 'unsupported'
}

export function getNativeNotificationPermission(): NativeNotificationPermissionStatus {
  try {
    const fn = getWin()?.FinnaNative?.getNotificationPermissionStatus
    if (typeof fn !== 'function') return 'unsupported'
    return normalizePermissionStatus(fn())
  } catch {
    return 'unsupported'
  }
}

export function requestNativeNotificationPermission(
  timeoutMs = 30_000,
): Promise<'granted' | 'denied' | 'unsupported'> {
  const win = getWin()
  const requestFn = win?.FinnaNative?.requestNotificationPermission
  if (!win || typeof requestFn !== 'function') {
    return Promise.resolve('unsupported')
  }

  const current = getNativeNotificationPermission()
  if (current === 'granted') {
    return Promise.resolve('granted')
  }

  return new Promise((resolve) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | null = null

    const finish = (status: 'granted' | 'denied' | 'unsupported') => {
      if (settled) return
      settled = true
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      try {
        win.removeEventListener(NATIVE_NOTIFICATION_PERMISSION_EVENT, onEvent)
      } catch {
        // Ignore listener cleanup errors in restricted environments
      }
      resolve(status)
    }

    const onEvent = (ev: Event) => {
      const detailStatus = (ev as CustomEvent<{ status?: unknown }>)?.detail?.status
      finish(detailStatus === 'granted' ? 'granted' : 'denied')
    }

    try {
      win.addEventListener(NATIVE_NOTIFICATION_PERMISSION_EVENT, onEvent)
    } catch {
      finish('unsupported')
      return
    }

    const safeTimeout = Math.max(10, Math.floor(timeoutMs))
    timer = setTimeout(() => {
      const fallback = getNativeNotificationPermission()
      finish(fallback === 'granted' ? 'granted' : 'denied')
    }, safeTimeout)

    try {
      requestFn()
    } catch {
      finish('denied')
    }
  })
}

export function scheduleNativeExamReminders(
  payload: NativeExamReminderPayload,
): NativeScheduleRemindersResult {
  try {
    const scheduleFn = getWin()?.FinnaNative?.scheduleExamReminders
    if (typeof scheduleFn !== 'function') {
      return { ok: false, scheduled: 0, error: 'Native reminders unavailable' }
    }
    const normalizedPayload: NativeExamReminderPayload = {
      examId: payload.examId,
      examTitle: payload.examTitle,
      examDate: payload.examDate,
      route: payload.route,
      leadDays: Array.isArray(payload.leadDays) ? payload.leadDays : [],
      hour: payload.hour ?? 9,
      minute: payload.minute ?? 0,
    }
    const raw = scheduleFn(JSON.stringify(normalizedPayload))
    const parsed = JSON.parse(raw) as { ok?: unknown; scheduled?: unknown; error?: unknown }
    return {
      ok: Boolean(parsed?.ok),
      scheduled: typeof parsed?.scheduled === 'number' && Number.isFinite(parsed.scheduled) ? parsed.scheduled : 0,
      ...(parsed?.error ? { error: String(parsed.error) } : {}),
    }
  } catch (err) {
    return {
      ok: false,
      scheduled: 0,
      error: err instanceof Error ? err.message : 'Unable to schedule native reminders',
    }
  }
}

export function cancelNativeExamReminders(examId: string): NativeCancelRemindersResult {
  try {
    const cancelFn = getWin()?.FinnaNative?.cancelExamReminders
    if (typeof cancelFn !== 'function') {
      return { ok: false, error: 'Native reminders unavailable' }
    }
    const raw = cancelFn(examId)
    const parsed = JSON.parse(raw) as { ok?: unknown; error?: unknown }
    return {
      ok: Boolean(parsed?.ok),
      ...(parsed?.error ? { error: String(parsed.error) } : {}),
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to cancel native reminders',
    }
  }
}

export function syncNativeTheme(bgHex: string, isDark: boolean): void {
  try {
    getWin()?.FinnaNative?.setTheme?.(bgHex, isDark)
  } catch {
    // Ignore bridge errors on web or restricted WebViews
  }
}

export function nativePrintPage(): boolean {
  try {
    const printFn = getWin()?.FinnaNative?.printPage
    if (typeof printFn === 'function') {
      printFn()
      return true
    }
  } catch {
    // Fall back to window.print()
  }
  return false
}

const backStack: Array<() => boolean> = []

function notifyNativeModalState(): void {
  try {
    getWin()?.FinnaNative?.setModalOpen?.(backStack.length > 0)
  } catch {
    // Ignore bridge errors
  }
}

function ensureBackDispatcher(): void {
  const win = getWin()
  if (!win || win.__finnaHandleBack) return
  win.__finnaHandleBack = () => {
    for (let i = backStack.length - 1; i >= 0; i -= 1) {
      try {
        if (backStack[i]()) return true
      } catch {
        // Continue down the stack if a handler throws
      }
    }
    return false
  }
}

/**
 * Registers a LIFO back-button handler for open modals, sheets, or drawers.
 * Returns an unsubscribe function that removes the handler and updates native state.
 */
export function registerBackHandler(fn: () => boolean): () => void {
  ensureBackDispatcher()
  backStack.push(fn)
  notifyNativeModalState()
  let active = true
  return () => {
    if (!active) return
    active = false
    const idx = backStack.lastIndexOf(fn)
    if (idx !== -1) backStack.splice(idx, 1)
    notifyNativeModalState()
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      const commaIdx = result.indexOf(',')
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result)
    }
    reader.onerror = () => reject(reader.error || new Error('Could not read file data.'))
    reader.readAsDataURL(blob)
  })
}

export async function downloadOrShareFile(blob: Blob, filename: string): Promise<void> {
  const win = getWin()
  const nativeSave = win?.FinnaNative?.saveBase64File
  if (typeof nativeSave === 'function') {
    const b64 = await blobToBase64(blob)
    nativeSave(filename, blob.type || 'application/octet-stream', b64)
    return
  }

  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => {
    URL.revokeObjectURL(url)
  }, 10_000)
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fall through to legacy textarea copy
  }

  if (typeof document === 'undefined' || !document.body) return false
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.top = '-9999px'
  textarea.style.left = '-9999px'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  try {
    textarea.focus()
    textarea.select()
    textarea.setSelectionRange(0, text.length)
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    textarea.remove()
  }
}
