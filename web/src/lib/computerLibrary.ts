export type ComputerTrackId = 'all' | 'non-technical' | 'technical'

export interface ComputerSyllabusTopic {
  id: string
  label: string
  shortLabel: string
}

export interface ComputerTrackConfig {
  id: ComputerTrackId
  label: string
  title: string
  subtitle: string
  collectionIds: string[] | undefined
  topicIds: string[] | undefined
  syllabusTopics: ComputerSyllabusTopic[]
}

const ALL_SYLLABUS_TOPICS: ComputerSyllabusTopic[] = [
  {
    id: 'computer-science/office-applications',
    label: 'MS Word, Excel & PowerPoint',
    shortLabel: 'MS Office',
  },
  {
    id: 'computer-science/computer-systems-and-architecture',
    label: 'Computer Fundamentals & Architecture',
    shortLabel: 'Fundamentals & Hardware',
  },
  {
    id: 'computer-science/operating-systems',
    label: 'Operating Systems',
    shortLabel: 'Operating Systems',
  },
  {
    id: 'computer-science/networking',
    label: 'Internet, Networking & Cyber Security',
    shortLabel: 'Networking & Cyber',
  },
  {
    id: 'computer-science/databases',
    label: 'Databases, MS Access & SQL',
    shortLabel: 'Databases & SQL',
  },
  {
    id: 'computer-science/programming',
    label: 'Programming Languages',
    shortLabel: 'Programming',
  },
  {
    id: 'computer-science/data-structures',
    label: 'Data Structures & Algorithms',
    shortLabel: 'Data Structures',
  },
]

const NON_TECHNICAL_SYLLABUS_TOPICS: ComputerSyllabusTopic[] = [
  {
    id: 'computer-science/office-applications',
    label: 'MS Word, Excel & PowerPoint',
    shortLabel: 'MS Office',
  },
  {
    id: 'computer-science/computer-systems-and-architecture',
    label: 'Computer Fundamentals & Hardware',
    shortLabel: 'Fundamentals & Hardware',
  },
  {
    id: 'computer-science/operating-systems',
    label: 'Operating Systems (Windows)',
    shortLabel: 'Windows OS',
  },
  {
    id: 'computer-science/networking',
    label: 'Internet, Networking & Cyber Security',
    shortLabel: 'Internet & Networking',
  },
  {
    id: 'computer-science/databases',
    label: 'Basic Databases (MS Access)',
    shortLabel: 'MS Access & DB',
  },
]

const TECHNICAL_SYLLABUS_TOPICS: ComputerSyllabusTopic[] = [
  {
    id: 'computer-science/programming',
    label: 'Programming Languages',
    shortLabel: 'Programming',
  },
  {
    id: 'computer-science/data-structures',
    label: 'Data Structures & Algorithms',
    shortLabel: 'DSA',
  },
  {
    id: 'computer-science/databases',
    label: 'DBMS & SQL',
    shortLabel: 'DBMS & SQL',
  },
  {
    id: 'computer-science/operating-systems',
    label: 'Operating Systems Internals',
    shortLabel: 'OS Internals',
  },
  {
    id: 'computer-science/networking',
    label: 'Computer Networks & Protocols',
    shortLabel: 'Networks',
  },
  {
    id: 'computer-science/computer-systems-and-architecture',
    label: 'Digital Logic & Architecture',
    shortLabel: 'Architecture',
  },
]

export const COMPUTER_TRACKS: Record<ComputerTrackId, ComputerTrackConfig> = {
  all: {
    id: 'all',
    label: 'All Computer',
    title: 'Computer Knowledge & Computer Science',
    subtitle:
      'Every past computer question across both non-technical (UDC, LDC, Group B, SSC) and technical (MES, Programmer, Computer Operator) syllabi.',
    collectionIds: undefined,
    topicIds: undefined,
    syllabusTopics: ALL_SYLLABUS_TOPICS,
  },
  'non-technical': {
    id: 'non-technical',
    label: 'Non-Technical · Basic Computer',
    title: 'Basic Computer Knowledge (Non-Technical)',
    subtitle:
      'UDC, LDC, Assistant Grade, Group B Non-Gazetted & SSC Computer Knowledge syllabus: fundamentals, MS Office, Windows OS, Internet, networking & basic databases.',
    collectionIds: [
      'udc',
      'ldc',
      'assistant',
      'group-b-non-gazetted',
      'assistant-udc-combined',
      'combined-non-gazetted',
      'cooperative-audit-officer',
      'junior-accounts-officer',
      'group-b-gazetted',
      'si-receptionist-combined',
      'sub-inspector-fcs-ca',
      'stenographer',
    ],
    topicIds: [
      'computer-science/office-applications',
      'computer-science/computer-systems-and-architecture',
      'computer-science/operating-systems',
      'computer-science/networking',
      'computer-science/databases',
    ],
    syllabusTopics: NON_TECHNICAL_SYLLABUS_TOPICS,
  },
  technical: {
    id: 'technical',
    label: 'Technical · CS & IT',
    title: 'Computer Science & IT (Technical)',
    subtitle:
      'MES Computer Science, Programmer (PHE), Computer Operator, ITI Instructor & Technical Engineering syllabus: programming, data structures, DBMS, OS, networks & computer architecture.',
    collectionIds: [
      'mes',
      'programmer-under-phe-deptt-2018',
      'computer-operator',
      'iti-instructor-2026',
      'junior-engineer',
    ],
    topicIds: [
      'computer-science/programming',
      'computer-science/data-structures',
      'computer-science/databases',
      'computer-science/operating-systems',
      'computer-science/networking',
      'computer-science/computer-systems-and-architecture',
    ],
    syllabusTopics: TECHNICAL_SYLLABUS_TOPICS,
  },
}

export const COMPUTER_TRACK_IDS: readonly ComputerTrackId[] = [
  'all',
  'non-technical',
  'technical',
]

export function parseComputerTrack(raw?: string | null): ComputerTrackId {
  const normalized = (raw || '').trim().toLowerCase()
  if (normalized === 'non-technical') return 'non-technical'
  if (normalized === 'technical') return 'technical'
  return 'all'
}
