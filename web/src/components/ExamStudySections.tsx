import { Link, useSearchParams } from 'react-router-dom'
import type { CollectionSection, GroupBStudyArea } from '../lib/api'
import { examStudySections } from '../lib/examStudyGroups'
import ExamStudyTopics from './ExamStudyTopics'

export default function ExamStudySections({ examId, sections, area, basePath, isSubjectView = false }: {
  examId: string; sections: CollectionSection[]; area?: GroupBStudyArea; basePath?: string; isSubjectView?: boolean
}) {
  const [params] = useSearchParams()
  const groups = isSubjectView || area ? [] : examStudySections(examId, sections)
  const selected = params.get('section') || ''
  const choose = (section: string) => {
    const next = new URLSearchParams(params)
    for (const key of ['subject_id', 'topic_id', 'subtopic_id', 'paper', 'offset', 'q']) next.delete(key)
    next.set('view', 'topics')
    if (section) next.set('section', section); else next.delete('section')
    return { search: '?' + next.toString() }
  }
  const prelims = examId === 'combined-prelims'
  return <>
    {groups.length > 0 && <section className="mt-5" aria-labelledby="exam-study-heading">
      <h2 id="exam-study-heading" className="font-display text-2xl">Choose an exam section</h2>
      <p className="mt-2 text-sm text-secondary">Start with a paper or section, then open its study topics.</p>
      <nav className="mt-4 grid gap-3 sm:grid-cols-2" aria-label="Study sections">
        {groups.map(group => <Link key={group.path} to={choose(group.path)} aria-current={selected === group.path ? 'page' : undefined} className={'rounded-xl border p-5 ' + (selected === group.path ? 'border-ink bg-exams-soft' : 'border-hairline bg-card hover:border-ink')}>
          <strong className="font-display text-lg">{group.title}</strong>
          {group.description && <p className="mt-2 text-sm text-secondary">{group.description}</p>}
          <span className="mt-3 block text-sm font-semibold text-link">Open topics →</span>
        </Link>)}
      </nav>
      {selected && <Link to={choose('')} className="mt-2 inline-flex min-h-11 items-center text-sm text-link underline">All sections</Link>}
    </section>}
    {(!prelims || selected === 'gs' || selected === 'aptitude') && <ExamStudyTopics key={examId + ':' + selected} examId={examId} area={area} basePath={basePath} isSubjectView={isSubjectView} headingId={groups.length ? 'exam-topic-map-heading' : 'exam-study-heading'} />}
  </>
}
