/**
 * Native bridge helpers for Finna's Capacitor Android shell (`MainActivity.java`)
 * with clean web fallbacks when running in standard browsers or headless tests.
 */

interface FinnaNativeBridge {
  setTheme?: (bgHex: string, isDark: boolean) => void
  printPage?: () => void
  setModalOpen?: (open: boolean) => void
  saveBase64File?: (filename: string, mimeType: string, base64Data: string) => void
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
