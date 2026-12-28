import { FINISHED, PARTICIPATION, PLAN_HELPED, UNDERSTANDING, WORKSHEET, type Question, type TuteeReport } from '@tpr/shared';
import { SENT } from './labels';

const READY = { yes: 'Yes', review: 'Yes, with a refresher', no: 'No, stays on this module' };

interface Props {
  report: TuteeReport['report'];
  /** The choices picked on the report. */
  picked: TuteeReport['picked'];
  /** Left out when the reader is the tutor who sent it. */
  tutorName?: string;
}

/** A sent report, to read only. */
export function ReportDetail({ report, picked, tutorName }: Props) {
  const labels = (question: Question) =>
    picked
      .filter((o) => o.question === question)
      .map((o) => o.label)
      .join(', ');
  const submitted = new Date(report.submittedAt).toLocaleString('en-US', {
    timeZone: 'Asia/Manila',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  const rows: [string, string | undefined][] = [
    ['Tutor', tutorName],
    ['Submitted', `${submitted}, ${SENT[report.status]?.label ?? ''}`],
    ['Activities', labels('activity')],
    ['Finished', FINISHED[report.finished]],
    ['Worksheet', report.worksheet === null ? '' : WORKSHEET[report.worksheet]],
    ['Understanding', UNDERSTANDING[report.understanding]],
    ['Participation', PARTICIPATION[report.participation]],
    ['Difficult', labels('difficulty')],
    ['What helped', labels('helped')],
    ['Seemed', labels('mood')],
    ['Interventions', labels('intervention') || 'None picked'],
    ['Follow up', labels('follow_up')],
    ['Last plan helped', report.lastPlanHelped === null ? '' : PLAN_HELPED[report.lastPlanHelped]],
    ['Ready to move', READY[report.ready]],
    ['Notes', report.notes || 'None'],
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
