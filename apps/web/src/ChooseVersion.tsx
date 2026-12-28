import type { ReportDraft, ReportForm } from '@tpr/shared';
import { answerRows } from './ReportDetail';

interface Props {
  form: ReportForm;
  saved: NonNullable<ReportForm['report']>;
  mine: ReportDraft;
  onKeepSaved: () => void;
  onKeepMine: () => void;
}

/** The saved report changed after this device's copy was started. Shows only what differs. */
export function ChooseVersion({ form, saved, mine, onKeepSaved, onKeepMine }: Props) {
  const rows = (answers: ReportDraft) => answerRows(answers, form.options.filter((o) => answers.optionIds.includes(o.id)));
  const mineRows = rows(mine);
  const different = rows(saved)
    .map(([label, value], i) => ({ label, saved: value, mine: mineRows[i]![1] }))
    .filter((row) => row.saved !== row.mine);

  if (different.length === 0) {
    return (
      <>
        <p>The report on this device is the same as the saved one, so there is nothing to choose.</p>
        <button type="button" onClick={onKeepSaved}>
          Continue
        </button>
      </>
    );
  }
  return (
    <>
      <p>This report was changed somewhere else, such as on another phone. Here is what's different. Which one do you want to keep?</p>
      <div className="compare">
        {different.map((row) => (
          <dl key={row.label}>
            <dt>{row.label}</dt>
            <div>
              <dt>Saved</dt>
              <dd>{row.saved || 'No answer'}</dd>
            </div>
            <div>
              <dt>This device</dt>
              <dd>{row.mine || 'No answer'}</dd>
            </div>
          </dl>
        ))}
      </div>
      <button type="button" onClick={onKeepSaved}>
        Keep the saved report
      </button>
      <button type="button" className="alt" onClick={onKeepMine}>
        Use the one on this device
      </button>
      <p className="mute">The one you don't keep is deleted. You can check yours before it replaces the saved one.</p>
    </>
  );
}
