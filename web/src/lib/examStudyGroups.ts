import type { CollectionSection } from './api'

/** Presentation only: these families never replace a stored learning path. */
export function studyFamily(subject: { id: string; title: string }): string {
  if (subject.id === 'english') return 'English'
  if (subject.id === 'mizo') return 'Mizo'
  if (subject.id === 'computer-science') return 'Computer knowledge'
  if ([
    'mathematics', 'statistics', 'reasoning-and-aptitude', 'psychology',
    'commerce', 'financial-rules-and-accounts',
    'civil-engineering', 'mechanical-engineering', 'electrical-engineering',
    'electronics-and-communication', 'agricultural-engineering',
    'engineering-mechanics', 'architecture', 'town-planning',
    'workshop-calculation-and-science',
  ].includes(subject.id)) {
    return 'Aptitude & quantitative skills'
  }
  return 'General Knowledge & Studies'
}

export function groupStudySubjects<T extends { id: string; title: string }>(subjects: T[]) {
  const groups = new Map<string, T[]>()
  for (const subject of subjects) {
    const title = studyFamily(subject)
    groups.set(title, [...(groups.get(title) || []), subject])
  }
  return [...groups].map(([title, subjects]) => ({ title, subjects }))
}

export function examStudySections(examId: string, sections: CollectionSection[]) {
  if (examId === 'combined-prelims') return ['gs', 'aptitude'].map(path => ({
    path,
    title: path === 'gs' ? 'Paper I · General Studies' : 'Paper II · Aptitude',
    description: path === 'gs'
      ? 'History, geography, polity, economy, environment, science, current affairs and Mizoram.'
      : 'Comprehension, communication, reasoning, decision-making, numeracy and data interpretation.',
  }))
  return sections.length > 1 ? sections.slice().sort((a, b) => a.position - b.position).map(section => ({
    path: section.path, title: section.title, description: '',
  })) : []
}
