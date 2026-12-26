const CLERICAL = new Set(['udc', 'ldc', 'assistant', 'assistant-udc-combined', 'combined-non-gazetted', 'group-b-non-gazetted'])
/** Learning labels never claim to be the original examination paper title. */
export function questionTopicLabel(q: {taxonomy_topic?: string | null; taxonomy_subject?: string | null; taxonomy_subject_id?: string | null}, collectionId?: string): string {
  if (q.taxonomy_topic) return q.taxonomy_topic
  if (['general-knowledge', 'general-studies'].includes(q.taxonomy_subject_id || '')) return CLERICAL.has(collectionId || '') ? 'General Knowledge' : 'GK/GS'
  if (q.taxonomy_subject_id === 'computer-science' && CLERICAL.has(collectionId || '')) return 'Basic Computer Knowledge'
  return q.taxonomy_subject || 'Unclassified'
}
