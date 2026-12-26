import type { ExamStudySubject } from './api'
import { prelimsStudyTopics, type PrelimsTopicRoute } from './prelimsStudyTopics'

/** A study map across different recruitments, not a shared Group B syllabus. */
export function groupBStudyTopics(subjects: ExamStudySubject[]) {
  const groups = new Map<string, PrelimsTopicRoute[]>()
  const add = (title: string, routes: PrelimsTopicRoute[]) => groups.set(title, [...groups.get(title) || [], ...routes])
  for (const subject of subjects) {
    if (['gk-gs', 'general-studies', 'general-knowledge'].includes(subject.id)) {
      const source = {...subject, topics: subject.topics.filter(topic => !(subject.id === 'gk-gs' && topic.id === 'gk-gs:science' && subjects.some(item => item.id === 'science')))}
      const projected = subject.id === 'gk-gs' ? source : {
        ...source, id: 'gk-gs', topics: source.topics.map(topic => ({...topic, id: 'gk-gs:' + topic.id.split('/').pop()})),
      }
      for (const group of prelimsStudyTopics([projected], 'gs')) add(group.title === 'History' ? 'History & culture' : group.title === 'Mizo' ? 'Mizoram' : group.title, group.routes.map(route => ({
        ...route, subject: subject.id,
        topic: subject.id === 'gk-gs' ? route.topic : subject.topics.find(topic => topic.id.split('/').pop() === route.topic?.split(':').pop())?.id,
      })))
      continue
    }
    const title = subject.id === 'english' ? 'English'
      : subject.id === 'mizo' ? 'Mizo'
      : ['science', 'physics', 'chemistry', 'biology', 'home-science', 'biochemistry', 'microbiology', 'public-health', 'medicine', 'nursing', 'pharmacy', 'dental', 'veterinary', 'workshop-calculation-and-science', 'engineering-mechanics', 'civil-engineering', 'mechanical-engineering', 'electrical-engineering', 'electronics-and-communication', 'agricultural-engineering', 'architecture', 'town-planning'].includes(subject.id) ? 'Science'
      : ['environmental-science', 'forestry', 'agriculture', 'horticulture', 'fisheries', 'animal-husbandry'].includes(subject.id) ? 'Environment'
      : ['geography', 'geology', 'mining'].includes(subject.id) ? 'Geography'
      : ['political-science', 'law', 'mizoram-administration-and-law', 'service-rules-and-office-procedure'].includes(subject.id) ? 'Polity & governance'
      : ['economics', 'commerce', 'financial-rules-and-accounts'].includes(subject.id) ? 'Economy'
      : subject.id === 'history' ? 'History & culture'
      : subject.id === 'physical-education' ? 'Sports'
      : ['mathematics', 'statistics'].includes(subject.id) ? 'Mathematics & data interpretation'
      : ['reasoning-and-aptitude', 'psychology'].includes(subject.id) ? 'Reasoning & aptitude'
      : subject.id === 'computer-science' ? 'Computer knowledge'
      : 'General knowledge'
    const routes = !subject.topics.length
      ? [{subject: subject.id, title: subject.title, questions: subject.questions}]
      : subject.topics.map(topic => ({subject: subject.id, topic: topic.id, title: topic.title, questions: topic.questions}))
    add(title, routes)
  }
  const order = ['English', 'Mizo', 'History & culture', 'Geography', 'Polity & governance', 'Economy', 'Environment', 'Science', 'Current affairs', 'Mizoram', 'Mathematics & data interpretation', 'Reasoning & aptitude', 'Computer knowledge', 'General knowledge', 'Sports']
  return [...groups].map(([title, routes]) => ({title, routes})).sort((a,b) => order.indexOf(a.title) - order.indexOf(b.title))
}
