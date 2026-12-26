import type { ExamStudySubject } from './api'
export type PrelimsTopicRoute = { subject: string; topic?: string; title: string; questions: number }
/** Syllabus navigation only. Exact stored paths and original paper scope survive. */
export function prelimsStudyTopics(subjects: ExamStudySubject[], section: string) {
  const groups = new Map<string, PrelimsTopicRoute[]>()
  const gs: Record<string, string> = {
    'indian-history': 'History', 'world-history': 'History', geography: 'Geography',
    'indian-polity': 'Polity & governance', 'indian-economy': 'Economy', environment: 'Environment',
    'current-affairs': 'Current affairs', mizoram: 'Mizo', science: 'Science',
    'science-in-the-news': 'Science', 'art-and-culture': 'History', sports: 'Sports', 'static-gk': 'General knowledge',
  }
  for (const subject of subjects) {
    // Science's projected GK copy is a discovery alias, not a second study topic.
    const topics = subject.topics.filter(t => !(subject.id === 'gk-gs' && t.id === 'gk-gs:science' && subjects.some(s => s.id === 'science')))
    const routes: PrelimsTopicRoute[] = topics.map(t => ({ subject: subject.id, topic: t.id, title: t.title, questions: t.questions }))
    if (!topics.length || subject.questions > 0 && !subject.topics.length) routes.push({ subject: subject.id, title: subject.title, questions: subject.questions })
    for (const route of routes) {
      const tail = route.topic?.split(/[:/]/).pop() || ''
      let title: string
      if (section === 'gs') {
        title = subject.id === 'gk-gs' ? gs[tail] || 'General knowledge'
          : ['science', 'dental', 'medicine', 'public-health', 'agriculture', 'animal-husbandry'].includes(subject.id) ? 'Science'
          : subject.id === 'mizo' ? 'Mizo'
          : subject.id === 'computer-science' ? 'Science'
          : subject.id === 'education' ? 'Polity & governance'
          : subject.id === 'civil-engineering' && tail === 'environmental-engineering' ? 'Environment'
          : ['mathematics', 'statistics'].includes(subject.id) ? 'Numeracy & data interpretation' : subject.title
      } else {
        title = subject.id === 'english' ? (tail === 'comprehension' ? 'Comprehension' : 'English usage & vocabulary')
          : ['mathematics', 'statistics'].includes(subject.id) ? 'Numeracy & data interpretation'
          : subject.id === 'reasoning-and-aptitude' ? (
              tail === 'data-interpretation' ? 'Numeracy & data interpretation'
              : ['interpersonal-and-communication', 'decision-making-and-problem-solving'].includes(tail) ? 'Communication & decision-making'
              : ['series', 'numerical-ability'].includes(tail) ? 'General mental ability'
              : 'Logical & analytical reasoning'
            )
          : ['psychology', 'commerce', 'education'].includes(subject.id) ? 'Communication & decision-making'
          : subject.id === 'gk-gs' ? gs[tail] || 'General knowledge'
          : ['science', 'public-health', 'computer-science'].includes(subject.id) ? 'Science'
          : subject.id === 'financial-rules-and-accounts' ? 'Governance & administration'
          : subject.id === 'civil-engineering' ? 'Applied science' : subject.title
      }
      groups.set(title, [...groups.get(title) || [], route])
    }
    if (section === 'aptitude' && subject.id === 'reasoning-and-aptitude') groups.set('Communication & decision-making', [...groups.get('Communication & decision-making') || [], { subject: subject.id, title: 'All aptitude skills, including communication and situational judgement', questions: subject.questions }])
  }
  const order = section === 'gs'
    ? ['History', 'Geography', 'Polity & governance', 'Economy', 'Environment', 'Science', 'Current affairs', 'Mizo', 'General knowledge', 'Sports', 'Numeracy & data interpretation']
    : ['Comprehension', 'English usage & vocabulary', 'Logical & analytical reasoning', 'Communication & decision-making', 'General mental ability', 'Numeracy & data interpretation', 'Geography', 'Environment', 'Polity & governance', 'Science', 'Governance & administration', 'Applied science', 'General knowledge']
  return [...groups].map(([title, routes]) => ({ title, routes })).sort((a, b) => (order.indexOf(a.title) < 0 ? order.length : order.indexOf(a.title)) - (order.indexOf(b.title) < 0 ? order.length : order.indexOf(b.title)))
}
