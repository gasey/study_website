import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { ConceptCardData } from '../data/conceptCards'

export default function ConceptLearnCard({
  concept,
  questionCount,
}: {
  concept: ConceptCardData
  questionCount?: number
}) {
  const [collapsed, setCollapsed] = useState(false)
  const [showExample, setShowExample] = useState(false)

  useEffect(() => {
    setCollapsed(false)
    setShowExample(false)
  }, [concept.id])

  return (
    <section
      aria-label={`Learn concept: ${concept.title}`}
      className="mb-4 rounded-[14px] border border-hairline bg-card p-4 shadow-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-ink px-2 py-0.5 font-mono text-[10.5px] font-bold uppercase tracking-wide text-paper">
              Learn · {concept.category}
            </span>
            {typeof questionCount === 'number' && questionCount > 0 && (
              <span className="text-xs font-medium text-secondary">
                {questionCount} exam PYQ{questionCount === 1 ? '' : 's'} below
              </span>
            )}
          </div>
          <h3 className="mt-1.5 font-display text-lg font-bold text-ink">{concept.title}</h3>
          <p className="mt-1 text-sm leading-relaxed text-secondary">{concept.intuition}</p>
        </div>

        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="min-h-8 shrink-0 rounded-full border border-hairline bg-paper px-3 text-xs font-semibold text-ink hover:border-ink"
        >
          {collapsed ? 'Show notes ▾' : 'Hide notes ▴'}
        </button>
      </div>

      {!collapsed && (
        <div className="mt-3 space-y-3 border-t border-hairline/80 pt-3">
          {/* Core Rules / Formulas */}
          <ul className="grid gap-1.5 sm:grid-cols-2">
            {concept.rules.map((rule, idx) => (
              <li
                key={idx}
                className="rounded-lg border border-hairline/80 bg-paper px-3 py-2 text-xs leading-relaxed text-ink"
              >
                {rule}
              </li>
            ))}
          </ul>

          {/* Worked Example + Exam Trap + Full Guide Link */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowExample((v) => !v)}
              className="min-h-8 rounded-full border border-ink/40 bg-paper px-3 text-xs font-semibold text-ink hover:border-ink"
            >
              {showExample ? 'Hide worked example ▴' : 'See 1 worked example ▾'}
            </button>
            <Link
              to={concept.guideHref}
              className="text-xs font-semibold text-link hover:underline"
            >
              {concept.guideLabel}
            </Link>
          </div>

          {showExample && (
            <div className="rounded-lg border border-emerald-300/80 bg-emerald-50/70 p-3 text-xs text-ink">
              <p className="font-semibold text-ink">Example: {concept.workedExample.question}</p>
              <ol className="mt-1.5 list-decimal space-y-1 pl-4 text-secondary">
                {concept.workedExample.steps.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
              <p className="mt-2 font-bold text-emerald-900">
                Answer: {concept.workedExample.answer}
              </p>
            </div>
          )}

          <p className="rounded-lg border border-amber-300/80 bg-amber-50/70 px-3 py-2 text-xs text-amber-950">
            <strong>Exam trap:</strong> {concept.examTrap}
          </p>
        </div>
      )}
    </section>
  )
}
