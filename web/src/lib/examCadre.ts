/**
 * MPSC Mizoram cadre classification: Gazetted vs Non-Gazetted vs Promotion (LDE).
 * Used across Home, /exams, and Exam Module headers so direct-recruitment learners
 * can filter out Departmental/LDE promotion exams by default and see every exam's
 * Gazetted / Non-Gazetted status at a glance.
 */

export type ExamCadre = 'gazetted' | 'non-gazetted' | 'lde'

const GAZETTED_IDS = new Set<string>([
  'combined-prelims',
  'mcs-main',
  'mes',
  'mizoram-health-service',
  'acf',
  'group-b-gazetted',
  'combined-gazetted',
  'ae-civil-2016-contract-under-tra',
  'assistant-controller-of-mines-ma',
  'assistant-director-town-planning',
  'assistant-leso-april-2026',
  'assistant-professor-stage-i-geog',
  'assistant-public-prosecutor',
  'assistant-tourist-officer-ato-un',
  'cdpo-under-social-welfare-deptt',
  'circle-education-officer',
  'circle-officer',
  'civil-judge-grade-iii-july-2017',
  'clinical-research-officer',
  'cooperative-audit-officer',
  'district-organiser-contract-2016',
  'employment-officer',
  'fisheries-extension-officer-dec',
  'geologist-junior',
  'inspector-fcs-ca',
  'inspector-of-excise',
  'inspector-of-legal-metrology',
  'inspector-of-statistics-under-pl',
  'inspector-of-taxes',
  'jag-of-mizoram-legal-service-201',
  'jr-grade-of-mah-and-vety-science',
  'junior-scientific-officer-chemis',
  'labour-officer',
  'lecturer-obstetric-obstetrical-n',
  'mizoram-horticulture-service',
  'mpe-ss-2015',
  'programmer-under-phe-deptt-2018',
  'sericulture-extension-officer-se',
  'tourist-officer-2012',
])

const LDE_RE = /\b(departmental|lde|promotion)\b/i

export function isLdeExam(id: string, title = ''): boolean {
  return LDE_RE.test(id.replace(/-/g, ' ') + ' ' + title)
}

export function examCadre(id: string, title = ''): ExamCadre {
  if (isLdeExam(id, title)) return 'lde'
  if (GAZETTED_IDS.has(id)) return 'gazetted'
  if (/\bgazetted\b/i.test(id.replace(/-/g, ' ') + ' ' + title) && !/\bnon[\s-]?gazetted\b/i.test(id.replace(/-/g, ' ') + ' ' + title)) {
    return 'gazetted'
  }
  return 'non-gazetted'
}

export function cadreLabel(cadre: ExamCadre): string {
  if (cadre === 'gazetted') return 'Gazetted'
  if (cadre === 'lde') return 'Promotion · LDE'
  return 'Non-Gazetted'
}
