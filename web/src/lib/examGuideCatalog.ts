/** Small public launcher metadata; full syllabus catalogs stay lazy-loaded. */
export const MES_GUIDE = {
  id: 'mes',
  board: 'mpsc',
  title: 'Mizoram Engineering Service (MES)',
  short: 'MES',
  branchCount: 7,
  paperCount: 159,
  search: 'Engineering Service AE SDO Civil Mechanical Electrical Electronics Computer Science Architecture Agricultural',
} as const;

export const SSC_GUIDE = {
  id: 'ssc',
  board: 'ssc',
  title: 'Staff Selection Commission (SSC)',
  short: 'SSC',
  branchCount: 10,
  paperCount: 0,
  search: 'SSC Staff Selection Commission CGL JSO CHSL LDC JSA DEO MTS Havaldar GD Constable CPO SI Delhi Police CAPF JE Junior Engineer Civil Electrical Mechanical Stenographer Steno',
} as const;

export const SSC_QUICK_EXAMS = [
  { id: 'cgl', short: 'CGL', title: 'SSC CGL — Combined Graduate Level', sub: 'Tier-I & II · Graduate', slot: 1, to: '/exams/ssc?branch=cgl' },
  { id: 'chsl', short: 'CHSL', title: 'SSC CHSL — LDC, JSA & DEO', sub: 'Tier-I & II · 10+2', slot: 0, to: '/exams/ssc?branch=chsl' },
  { id: 'mts', short: 'MTS', title: 'SSC MTS & Havaldar', sub: 'Session I & II · 10th', slot: 3, to: '/exams/ssc?branch=mts' },
  { id: 'gd', short: 'GD', title: 'SSC GD Constable', sub: 'CAPFs, SSF & AR · CBE', slot: 4, to: '/exams/ssc?branch=gd' },
  { id: 'cpo', short: 'CPO', title: 'SSC CPO — Sub-Inspector', sub: 'Delhi Police & CAPFs', slot: 5, to: '/exams/ssc?branch=cpo' },
  { id: 'je-civil', short: 'JE', title: 'SSC Junior Engineer (JE)', sub: 'Civil, Electrical & Mechanical', slot: 2, to: '/exams/ssc?branch=je-civil' },
  { id: 'steno', short: 'STN', title: 'SSC Stenographer Grade C & D', sub: 'CBT + Skill Test', slot: 0, to: '/exams/ssc?branch=steno' },
] as const;

/** MPSC-compatible default exam guides list (keeps MPSC-only callers isolated). */
export const EXAM_GUIDES = [MES_GUIDE] as const;
export const ALL_EXAM_GUIDES = [MES_GUIDE, SSC_GUIDE] as const;
