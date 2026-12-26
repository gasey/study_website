import { useEffect, useState } from 'react'
import { accountContext } from '../lib/accountContext'
import { reviewSession } from '../lib/review'

interface StaffCapabilities {
  isStaff: boolean
  canQuickFix: boolean
}

let cachedCaps: StaffCapabilities | null = null
let pendingCheck: Promise<StaffCapabilities> | null = null

function resetStaffCache() {
  cachedCaps = null
  pendingCheck = null
}

if (typeof window !== 'undefined') {
  window.addEventListener('ism-auth-change', resetStaffCache)
  window.addEventListener('ism-auth-expired', resetStaffCache)
}

function checkStaffCapabilities(): Promise<StaffCapabilities> {
  if (cachedCaps !== null) return Promise.resolve(cachedCaps)
  if (pendingCheck) return pendingCheck
  pendingCheck = accountContext()
    .then(async (ctx) => {
      if (!ctx.authenticated) return { isStaff: false, canQuickFix: false }
      const session = await reviewSession()
      const grants = session.grants || []
      const isStaff = grants.some((g) =>
        ['owner', 'publisher', 'admin', 'editor', 'reviewer', 'moderator', 'curator'].includes(g.role),
      )
      const canQuickFix = grants.some((g) => g.role === 'owner' || g.role === 'publisher')
      return { isStaff, canQuickFix }
    })
    .catch(() => ({ isStaff: false, canQuickFix: false }))
    .then((result) => {
      cachedCaps = result
      return result
    })
    .finally(() => {
      pendingCheck = null
    })
  return pendingCheck
}

function useStaffCapabilities(): StaffCapabilities {
  const [caps, setCaps] = useState<StaffCapabilities>(() => cachedCaps ?? { isStaff: false, canQuickFix: false })

  useEffect(() => {
    let live = true
    void checkStaffCapabilities().then((val) => {
      if (live) setCaps(val)
    })
    const onAuth = () => {
      resetStaffCache()
      void checkStaffCapabilities().then((val) => {
        if (live) setCaps(val)
      })
    }
    window.addEventListener('ism-auth-change', onAuth)
    return () => {
      live = false
      window.removeEventListener('ism-auth-change', onAuth)
    }
  }, [])

  return caps
}

/** Lightweight cached check — returns true only for signed-in owner/staff accounts. */
export function useIsStaff(): boolean {
  return useStaffCapabilities().isStaff
}

/** Lightweight cached check — returns true only for accounts that can save live inline question fixes. */
export function useCanQuickFix(): boolean {
  return useStaffCapabilities().canQuickFix
}
