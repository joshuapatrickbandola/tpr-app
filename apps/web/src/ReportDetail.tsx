import {
  FINISHED,
  PARTICIPATION,
  PLAN_HELPED,
  UNDERSTANDING,
  WORKSHEET,
  type Question,
  type ReportDraft,
  type TuteeReport,
} from '@tpr/shared';
import { SENT } from './labels';

const READY = { yes: 'Yes', review: 'Yes, with a refresher', no: 'No, stays on this module' };

type Row = [label: string, value: string];
type Answers = Omit<ReportDraft, 'optionIds'>;

/** The answers in words. An unanswered question has an empty value. */
export function answerRows(answers: Answers, picked: TuteeReport['picked']): Row[] {
  const labels = (question: Question) =>
    picked
      .filter((o) => o.question === question)
      .map((o) => o.label)
      .join(', ');
  const word = (list: readonly string[], position: number | null) => (position === null ? '' : (list[position] ?? ''));
  return [
    ['Activities', labels('activity')],
    ['Finished', word(FINISHED, answers.finished)],
    ['Worksheet', word(WORKSHEET, answers.worksheet)],
    ['Understanding', word(UNDERSTANDING, answers.understanding)],
    ['Participation', word(PARTICIPATION, answers.participation)],
    ['Difficult', labels('difficulty')],
    ['What helped', labels('helped')],
    ['Seemed', labels('mood')],
    ['Interventions', labels('intervention') || 'None picked'],
    ['Follow up', labels('follow_up')],
    ['Last plan helped', word(PLAN_HELPED, answers.lastPlanHelped)],
    ['Ready to move', answers.ready ? READY[answers.ready] : ''],
    ['Notes', answers.notes.trim() || 'None'],
  ];
}

interface Props {
  report: TuteeReport['report'];
  /** The choices picked on the report. */
  picked: TuteeReport['picked'];
  /** Left out when the reader is the tutor who sent it. */
  tutorName?: string;
}

/** A sent report, to read only. */
export function ReportDetail({ report, picked, tutorName = '' }: Props) {
  const submitted = new Date(report.submittedAt).toLocaleString('en-US', {
    timeZone: 'Asia/Manila',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  const rows: Row[] = [
    ['Tutor', tutorName],
    ['Submitted', `${submitted}, ${SENT[report.status]?.label ?? ''}`],
    ...answerRows(report, picked),
  ];
  return (
    <dl>
      {rows
        .filter(([, value]) => value)
        .map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
    </dl>
  );
}
