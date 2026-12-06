import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { scopeLink } from '../lib/examScope'
import { useQuestionStaff } from '../lib/useQuestionStaff'

const QuestionDiscussion = lazy(() => import('./QuestionDiscussion'))

export interface DiscussionContext {
  paper_id?: string | null
  collection_id?: string | null
}

const INPUT =
  'w-full rounded-[6px] border border-hairline bg-card p-3 text-sm text-ink'

export function questionLink(
  qid: string,
  context: DiscussionContext = {},
  post?: number,
) {
  const p = new URLSearchParams()
  if (context.paper_id) p.set('paper', context.paper_id)
  if (context.collection_id && context.paper_id)
    p.set('exam', context.collection_id)
  if (post) p.set('post', String(post))
  return (
    '/bank/' + encodeURIComponent(qid) + (p.size ? '?' + p : '') + '#discussion'
  )
}

export function QuestionActions({
  qid,
  context = {},
  answeredSignal,
  initialOpen = false,
  sourceDetails,
}: {
  qid: string
  context?: DiscussionContext
  answeredSignal?: unknown
  initialOpen?: boolean
  questionType?: 'mcq' | 'descriptive'
  sourceDetails?: ReactNode
}) {
  const staff = useQuestionStaff()
  const [open, setOpen] = useState(initialOpen)
  const [copied, setCopied] = useState(false)
  const [manual, setManual] = useState(false)
  const params = new URLSearchParams()
  if (context.paper_id) params.set('paper', context.paper_id)
  const url =
    window.location.origin +
    scopeLink(
      '/api/questions/' +
        encodeURIComponent(qid) +
        '/share' +
        (params.size ? '?' + params : ''),
    )
  const shareBinding = useRef(url)
  shareBinding.current = url
  useEffect(() => {
    setCopied(false)
    setManual(false)
  }, [url])
  async function share() {
    try {
      await navigator.clipboard.writeText(url)
      if (shareBinding.current === url) {
        setCopied(true)
        setManual(false)
      }
    } catch {
      if (shareBinding.current === url) setManual(true)
    }
  }
  return (
    <details
      key={qid + String(context.paper_id)}
      open={initialOpen || undefined}
      className="mt-0 text-xs text-secondary open:basis-full"
    >
      <summary className="min-h-11 cursor-pointer py-3 font-semibold">More</summary>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {sourceDetails && (
          <details className="text-xs text-secondary open:basis-full">
            <summary className="min-h-11 cursor-pointer py-3">Source</summary>
            {sourceDetails}
          </details>
        )}
        <button
          type="button"
          className="min-h-11 py-2 text-xs text-secondary"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? 'Hide discussion' : 'Discussion'}
        </button>
        <button
          type="button"
          className="min-h-11 py-2 text-xs text-secondary"
          onClick={() => void share()}
        >
          {copied ? 'Link copied' : 'Share'}
        </button>
        <a
          className="inline-flex min-h-11 items-center py-2 text-xs text-link"
          href={
            'https://wa.me/?text=' +
            encodeURIComponent('Practice this question on Finna:\n' + url)
          }
          target="_blank"
          rel="noreferrer"
        >
          Share on WhatsApp ↗
        </a>
        {staff && (
          <Link
            className="inline-flex min-h-11 items-center text-xs text-link underline"
            to={
              '/admin/bank?' +
              new URLSearchParams({
                tab: 'questions',
                question: qid,
                issue: 'all',
              })
            }
          >
            Review / edit
          </Link>
        )}
      </div>
      {open && (
        <p className="mt-2 text-xs text-secondary">
          This conversation stays with the question across papers and practice.{' '}
          <Link
            to="/community/questions"
            className="font-semibold text-link underline"
          >
            Explore Questions &amp; Doubts →
          </Link>
        </p>
      )}
      {manual && (
        <label className="mt-2 block text-xs">
          Copy this question link
          <input
            readOnly
            value={url}
            onFocus={(e) => e.target.select()}
            className={INPUT}
          />
        </label>
      )}
      {open && (
        <Suspense
          fallback={
            <p className="mt-2 text-xs text-muted">Loading discussion…</p>
          }
        >
          <QuestionDiscussion
            key={qid}
            qid={qid}
            context={context}
            answeredSignal={answeredSignal}
          />
        </Suspense>
      )}
    </details>
  )
}
