import type { AnswerSource } from '../lib/api'
import { Card, GroupTitle, NotYet } from './ui'
import type { TaxonomyFacet } from '../lib/api'

/** Filter rail, ported from markup line 390: white card, 14px radius, 16px
 *  padding, flex 1 1 220px capped at 260px, groups 22px apart. */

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
  return (
    <Card
      as="aside"
      aria-label="Filters"
      className="flex w-full max-w-full flex-col gap-[22px] p-4 sm:max-w-[260px] sm:flex-[1_1_220px]"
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
                className="h-10 w-full rounded-[6px] border border-hairline2 bg-[#FBF8F1] px-2 font-sans text-sm normal-case tracking-normal text-ink placeholder:text-placeholder focus:border-ink focus:outline-none"
              />
            </label>
          ))}
        </div>
      </div>

      <div>
        <GroupTitle>Topic</GroupTitle>
        {taxonomy.length ? (
          <div className="flex flex-col gap-2">
            <label className="sr-only" htmlFor="bank-subject">Subject</label>
            <select
              id="bank-subject"
              aria-label="Filter by subject"
              value={value.subjectId}
              onChange={(e) => onChange({ ...value, subjectId: e.target.value, topicId: '' })}
              className="h-10 rounded-[6px] border border-hairline2 bg-[#FBF8F1] px-2 text-sm text-ink focus:border-ink focus:outline-none"
            >
              <option value="">All subjects</option>
              {['general-knowledge','general-studies'].includes(value.subjectId)&&<option value={value.subjectId}>GK/GS · original {value.subjectId==='general-knowledge'?'GK':'GS'} tags</option>}
              {[...new Map(taxonomy.map((f) => [f.subject_id, f.subject])).entries()].map(([id, label]) => (
                <option key={id} value={id}>{label}</option>
              ))}
            </select>
            <label className="sr-only" htmlFor="bank-topic">Topic</label>
            <select
              id="bank-topic"
              aria-label="Filter by topic"
              value={value.topicId}
              disabled={!value.subjectId}
              onChange={(e) => onChange({ ...value, topicId: e.target.value })}
              className="h-10 rounded-[6px] border border-hairline2 bg-[#FBF8F1] px-2 text-sm text-ink focus:border-ink focus:outline-none disabled:opacity-50"
            >
              <option value="">All topics</option>
              {value.topicId&&!taxonomy.some(f=>f.topic_id===value.topicId)&&<option value={value.topicId}>Original topic selection</option>}
              {taxonomy.filter((f) => f.subject_id === value.subjectId && f.topic_id).map((f) => (
                <option key={f.topic_id} value={f.topic_id!}>{f.topic} ({f.questions})</option>
              ))}
            </select>
            <p className="text-xs leading-snug text-muted">GK and GS share learning topics. Original paper wording appears on each question’s source.</p>
          </div>
        ) : (
          <NotYet>Reviewed subject and topic tags will appear here as they are added.</NotYet>
        )}
      </div>
    </Card>
  )
}
