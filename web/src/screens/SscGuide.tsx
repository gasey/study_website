import data from '@/data/exam-guides/ssc.json';
import { ExamGuidePage } from '../components/exam-guide/ExamGuidePage';
import type { ExamGuide } from '@/lib/examGuides';

export default function SscGuide() {
  return <ExamGuidePage guide={data as ExamGuide} />;
}
