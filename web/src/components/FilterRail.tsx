import '../styles/flagship-modules.css'
import type { AnswerSource, TaxonomyFacet } from '../lib/api'
import { Card, GroupTitle, NotYet } from './ui'
import { MasonryCheckboxFilter } from './flagship/MasonryCheckboxFilter'

export interface Filters {
  sources: AnswerSource[]
  yearFrom: string
  yearTo: string
  subjectId: string
  topicId: string
}

export default function FilterRail({
  value,
  pool: _pool,
  taxonomy,
  onChange,
}: {
  value: Filters
  pool: 'all' | 'scorable' | 'practice'
  taxonomy: TaxonomyFacet[]
  onChange: (f: Filters) => void
}) {
  void _pool
  const subjectEntries = [...new Map(taxonomy.map((f) => [f.subject_id, f.subject])).entries()]
  const topicEntries = taxonomy.filter((f) => f.subject_id === value.subjectId && f.topic_id)

  return (
    <Card
      as="aside"
      aria-label="Filters"
      className="flex w-full max-w-full flex-col gap-5 p-4 lg:max-w-[280px] lg:flex-[0_0_280px]"
    >
      <div>
        <GroupTitle>Exam year</GroupTitle>
        <div className="grid grid-cols-2 gap-2">
          {(['yearFrom', 'yearTo'] as const).map((key) => (
            <label key={key} className="flex flex-col gap-1 font-mono text-xs uppercase tracking-[0.06em] text-muted">
              {key === 'yearFrom' ? 'From' : 'To'}
              <input
                aria-label={key === 'yearFrom' ? 'From exam year' : 'To exam year'}
                type="number"
                min={1900}
                max={2100}
                placeholder="Any"
                value={value[key]}
                onChange={(e) => onChange({ ...value, [key]: e.target.value })}
                className="h-9 w-full rounded-lg border border-hairline bg-paper px-2.5 font-sans text-sm normal-case tracking-normal text-ink placeholder:text-placeholder focus:border-ink focus:outline-none"
              />
            </label>
          ))}
        </div>
      </div>

      <div>
        <GroupTitle>Subject</GroupTitle>
        {subjectEntries.length ? (
          <div className="flex flex-col gap-2.5">
            <MasonryCheckboxFilter
              label="Filter by subject"
              compact
              maxVisible={10}
              options={subjectEntries.map(([id, label]) => ({ id, label }))}
              selectedIds={value.subjectId ? [value.subjectId] : []}
              onToggle={(id) =>
                onChange({ ...value, subjectId: value.subjectId === id ? '' : id, topicId: '' })
              }
            />
            {subjectEntries.length > 10 && (
              <>
                <label className="sr-only" htmlFor="bank-subject">All subjects</label>
                <select
                  id="bank-subject"
                  aria-label="Filter by subject"
                  value={value.subjectId}
                  onChange={(e) => onChange({ ...value, subjectId: e.target.value, topicId: '' })}
                  className="h-9 w-full truncate rounded-lg border border-hairline bg-paper px-2.5 text-xs font-medium text-ink focus:border-ink focus:outline-none"
                >
                  <option value="">All subjects</option>
                  {['general-knowledge', 'general-studies'].includes(value.subjectId) && (
                    <option value={value.subjectId}>
                      GK/GS · original {value.subjectId === 'general-knowledge' ? 'GK' : 'GS'} tags
                    </option>
                  )}
                  {subjectEntries.map(([id, label]) => (
                    <option key={id} value={id}>{label}</option>
                  ))}
                </select>
              </>
            )}

            {value.subjectId && topicEntries.length > 0 && (
              <div className="pt-1">
                <GroupTitle>Topic</GroupTitle>
                <MasonryCheckboxFilter
                  label="Filter by topic"
                  compact
                  maxVisible={12}
                  options={topicEntries.map((f) => ({
                    id: f.topic_id!,
                    label: f.topic || f.topic_id!,
                    count: f.questions,
                  }))}
                  selectedIds={value.topicId ? [value.topicId] : []}
                  onToggle={(id) =>
                    onChange({ ...value, topicId: value.topicId === id ? '' : id })
                  }
                />
              </div>
            )}

            <p className="text-[11px] leading-snug text-muted">
              GK and GS share learning topics. Original paper wording appears on each question’s source.
            </p>
          </div>
        ) : (
          <NotYet>Reviewed subject and topic tags will appear here as they are added.</NotYet>
        )}
      </div>
    </Card>
  )
}
