import { useEffect, useState } from 'react'
import { reviewRequest, reviewSession, type TaxonomyNode } from '../lib/review'
import QuickFixCardEditor, { type QuickFixQuestion, type QuickFixResult } from './QuickFixCardEditor'

let cachedTaxonomy: TaxonomyNode[] | null = null
let taxonomyPromise: Promise<TaxonomyNode[]> | null = null

function loadTaxonomyOnce(): Promise<TaxonomyNode[]> {
  if (cachedTaxonomy) return Promise.resolve(cachedTaxonomy)
  if (taxonomyPromise) return taxonomyPromise
  taxonomyPromise = reviewRequest<{ nodes: TaxonomyNode[] }>('/review/taxonomy')
    .then((res) => {
      cachedTaxonomy = res.nodes || []
      return cachedTaxonomy
    })
    .catch(() => [])
    .finally(() => {
      taxonomyPromise = null
    })
  return taxonomyPromise
}

export async function revertInlineQuickFix(
  canonicalId: string,
  revisionNo: number,
  appearanceId?: string | null,
): Promise<QuickFixQuestion> {
  const res = await reviewRequest<{ item: QuickFixQuestion }>(
    `/admin/cc/questions/${encodeURIComponent(canonicalId)}/revert-revision`,
    { revision_no: revisionNo, appearance_id: appearanceId || null },
  )
  return res.item
}

export default function InlineQuestionFixer({
  canonicalId,
  appearanceId,
  collectionId,
  paperHint,
  onSaved,
  onSavedAndNext,
  onCancel,
}: {
  canonicalId: string
  appearanceId?: string | null
  collectionId?: string | null
  paperHint?: string | null
  onSaved: (res: QuickFixResult) => void
  onSavedAndNext?: (res: QuickFixResult) => void
  onCancel: () => void
}) {
  const [item, setItem] = useState<QuickFixQuestion | null>(null)
  const [taxonomy, setTaxonomy] = useState<TaxonomyNode[]>(() => cachedTaxonomy || [])
  const [mfaRequired, setMfaRequired] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  async function recheckMfa() {
    try {
      const s = await reviewSession()
      setMfaRequired(Boolean(s.mfa_required))
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    let live = true
    setLoading(true)
    setError('')
    const qs = appearanceId ? `?appearance_id=${encodeURIComponent(appearanceId)}` : ''
    Promise.all([
      reviewRequest<{ item: QuickFixQuestion }>(
        `/admin/cc/questions/${encodeURIComponent(canonicalId)}/quick-fix${qs}`,
      ),
      loadTaxonomyOnce(),
      reviewSession().catch(() => null),
    ])
      .then(([qRes, tax, session]) => {
        if (!live) return
        setItem(qRes.item)
        setTaxonomy(tax)
        setMfaRequired(Boolean(session?.mfa_required))
      })
      .catch((err) => {
        if (live) setError((err as Error).message || 'Could not load question for editing.')
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    return () => {
      live = false
    }
  }, [canonicalId, appearanceId])

  if (loading) {
    return (
      <div className="mt-3 rounded-[12px] border border-hairline bg-paper p-3.5 text-xs text-muted">
        Opening editor…
      </div>
    )
  }

  if (error || !item) {
    return (
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900">
        <span>{error || 'Could not open this question for editing.'}</span>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-md border border-rose-300 bg-white px-2.5 py-1 font-semibold text-rose-900"
        >
          Close
        </button>
      </div>
    )
  }

  return (
    <div>
      {mfaRequired && (
        <div
          role="status"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-amber-400 bg-amber-50 px-3 py-2.5 text-xs text-amber-950"
        >
          <span>
            <strong>Security check required before saving:</strong> verify your authenticator code in{' '}
            <a
              href="/account/security"
              target="_blank"
              rel="noreferrer"
              className="font-bold underline"
            >
              Account security ↗
            </a>{' '}
            (stays active for 15 minutes).
          </span>
          <button
            type="button"
            onClick={() => void recheckMfa()}
            className="rounded-md border border-amber-500/60 bg-white px-2.5 py-1 font-semibold text-amber-950 hover:bg-amber-100"
          >
            I verified — recheck
          </button>
        </div>
      )}
      <QuickFixCardEditor
        question={item}
        taxonomy={taxonomy}
        simple
        collectionId={collectionId}
        paperHint={paperHint}
        onSaved={onSaved}
        onSavedAndNext={onSavedAndNext}
        onCancel={onCancel}
      />
    </div>
  )
}
