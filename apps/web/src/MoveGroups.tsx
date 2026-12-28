import { cohortOf, type MoveGroup, type Subject, type TuteeProfile } from '@tpr/shared';
import { useState } from 'react';
import { messageOf, send } from './api';
import { groupCode, SUBJECTS } from './labels';

const ALL = [1, 2, 3, 4, 5, 6];

/** The part of P1 where ERDA moves a tutee. `path` is the tutee's address. */
export function MoveGroups({ tutee, path, onChange }: { tutee: TuteeProfile; path: string; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string }>();
  const groups = Object.fromEntries(tutee.subjects.map((s) => [s.subject, s.group])) as Record<Subject, number | null>;

  async function move(subject: Subject, group: number) {
    const body: MoveGroup = { subject, group, was: groups[subject] };
    setBusy(true);
    setResult(undefined);
    try {
      await send(`${path}/groups`, body, 'PUT');
      setResult({ ok: true, text: `Moved to ${groupCode(subject, group)}. Assign a tutor from the new table.` });
    } catch (failure) {
      setResult({ ok: false, text: messageOf(failure) });
    }
    setBusy(false);
    onChange();
  }

  return (
    <section className="stack">
      <div className="two">
        {(['math', 'english'] as const).map((subject) => {
          const now = groups[subject];
          const other = groups[subject === 'math' ? 'english' : 'math'];
          const fits = ALL.filter((n) => other === null || cohortOf(n) === cohortOf(other));
          return (
            <label key={subject}>
              {SUBJECTS[subject]} group
              <select value={now ?? ''} disabled={busy} onChange={(e) => void move(subject, Number(e.target.value))}>
                {now === null && <option value="">Not set</option>}
                {fits.map((n) => {
                  const size = tutee.groupSizes![subject][n - 1]!;
                  return (
                    <option key={n} value={n}>
                      {groupCode(subject, n)} ({size} {size === 1 ? 'tutee' : 'tutees'})
                    </option>
                  );
                })}
              </select>
            </label>
          );
        })}
      </div>
      <p role={result?.ok === false ? 'alert' : 'status'} className={result?.ok === false ? 'error' : 'saved'} hidden={!result}>
        {result?.text}
      </p>
      <p className="mute">
        Only groups in the same half of the schedule are listed, so Math and English never clash. A move clears their tutor for
        today's session and later ones, unless the report is in.
      </p>
    </section>
  );
}
