import { groupOf, slotOf, type BoardTutee, type Subject } from '@tpr/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { groupCode, SUBJECTS, TIERS } from './labels';
import { Loading, Screen, Seg } from './Screen';
import { GRADES, gradeNow, useBoard } from './useBoard';

/** S10 */
export function Groups({ account, versionId }: { account: string; versionId: number }) {
  const { data, error, retry } = useBoard(account, versionId);
  const [grade, setGrade] = useState(gradeNow);
  const [subject, setSubject] = useState<Subject>('math');
  const path = `/v/${versionId}/groups`;
  if (!data) {
    return (
      <Screen title="Groups" back={`/v/${versionId}/more`}>
        <Loading error={error} onRetry={retry} />
      </Screen>
    );
  }

  const other = subject === 'math' ? 'english' : 'math';
  const tutees = data.tutees.filter((t) => t.grade === grade);
  const noGroup = tutees.filter((t) => groupOf(t, subject) === null);
  const list = (rows: BoardTutee[]) => (
    <ul className="list">
      {rows.map((t) => {
        const tier = subject === 'math' ? t.mathTier : t.englishTier;
        const otherGroup = groupOf(t, other);
        return (
          <li key={t.id}>
            <Link to={`/v/${versionId}/tutees/${t.id}`} state={{ back: path }} className="report-row">
              <span className="grow">
                {t.lastName}, {t.firstName}
                <span className="row-sub">
                  {SUBJECTS[other]} {otherGroup === null ? 'not set' : groupCode(other, otherGroup)}
                </span>
              </span>
              <span className={tier ? `tier ${tier}` : 'mute'}>{tier ? TIERS[tier] : 'No tier yet'}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );

  return (
    <Screen title="Groups" sub="Math and English are grouped separately" back={`/v/${versionId}/more`}>
      <Seg label="Grade" options={GRADES} value={grade} onChange={setGrade} />
      <Seg label="Subject" options={[['math', 'Math'], ['english', 'English']]} value={subject} onChange={setSubject} />
      <p className="mute">Open a tutee to move them to another group.</p>
      <div className="tables">
        {noGroup.length > 0 && (
          <section>
            <h2 className="group">
              No {SUBJECTS[subject]} group yet<span>{noGroup.length}</span>
            </h2>
            {list(noGroup)}
          </section>
        )}
        {[1, 2, 3, 4, 5, 6].map((number) => {
          const rows = tutees.filter((t) => groupOf(t, subject) === number);
          return (
            <section key={number}>
              <h2 className="group">
                {SUBJECTS[subject]} {groupCode(subject, number)}
                <span>
                  Slot {slotOf(subject, number)}, {rows.length} {rows.length === 1 ? 'tutee' : 'tutees'}
                </span>
              </h2>
              {list(rows)}
            </section>
          );
        })}
      </div>
    </Screen>
  );
}
