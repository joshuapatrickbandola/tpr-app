import { FINISHED, PARTICIPATION, PLAN_HELPED, UNDERSTANDING, WORKSHEET, type Question, type ReportForm } from '@tpr/shared';
import { SENT } from './labels';

const READY = { yes: 'Yes', review: 'Yes, with a refresher', no: 'No, stays on this module' };

/** A sent report, to read only. */
export function ReportDetail({ form, report }: { form: ReportForm; report: NonNullable<ReportForm['report']> }) {
  const picked = (question: Question) =>
    form.options
      .filter((o) => o.question === question && report.optionIds.includes(o.id))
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
    ['Submitted', `${submitted}, ${SENT[report.status]?.label ?? ''}`],
    ['Activities', picked('activity')],
    ['Finished', FINISHED[report.finished]],
    ['Worksheet', report.worksheet === null ? '' : WORKSHEET[report.worksheet]],
    ['Understanding', UNDERSTANDING[report.understanding]],
    ['Participation', PARTICIPATION[report.participation]],
    ['Difficult', picked('difficulty')],
    ['What helped', picked('helped')],
    ['Seemed', picked('mood')],
    ['Interventions', picked('intervention') || 'None picked'],
    ['Follow up', picked('follow_up')],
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
