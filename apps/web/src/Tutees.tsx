import { tuteeListSchema, type TuteeList } from '@tpr/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { tuteesPath } from './cache';
import { SUBJECTS } from './labels';
import { Avatar } from './Photo';
import { Loading, SavedCopy, Screen } from './Screen';
import { useLoad } from './useLoad';
import { PeopleTabs } from './Volunteers';

interface Props {
  account: string;
  versionId: number;
  asTutor: boolean;
  tutorView: boolean;
  /** Shows the switch to volunteers, for ERDA. */
  withVolunteers: boolean;
}

/** T3, and S4 for staff outside their tutor view, who get every tutee their division may see. */
export function Tutees({ account, versionId, asTutor, tutorView, withVolunteers }: Props) {
  const { data, saved, error, retry } = useLoad(tuteesPath(versionId, tutorView), tuteeListSchema, tutorView, { offline: { account, versionId } });
  const [find, setFind] = useState('');
  const title = asTutor ? 'My tutees' : withVolunteers ? 'People' : 'Tutees';
  const tabs = withVolunteers && <PeopleTabs versionId={versionId} value="tutees" />;
  if (!data) {
    return (
      <Screen title={title}>
        {tabs}
        <Loading error={error} onRetry={retry} />
      </Screen>
    );
  }

  const { session, tutees } = data;
  const rows = (list: TuteeList['tutees']) => (
    <ul className="list">
      {list.map((t) => (
        <li key={t.id}>
          <Link to={`/v/${versionId}/tutees/${t.id}`} className="report-row">
            <Avatar versionId={versionId} tutorView={tutorView} tutee={t} />
            <span className="grow">
              {t.lastName}, {t.firstName}
              <span className="row-sub">Grade {t.grade}</span>
            </span>
            {t.needsSetup && <span className="status warn">Needs a tier or group</span>}
            {asTutor && <span className="subject">{t.subjects.map((s) => SUBJECTS[s]).join(', ')}</span>}
          </Link>
        </li>
      ))}
    </ul>
  );

  if (asTutor) {
    return (
      <Screen title={title} sub={session !== null && `Session ${session}`}>
        {saved && <SavedCopy />}
        {tutees.length === 0 ? <p>No tutees assigned yet.</p> : rows(tutees)}
        <p className="mute">You see only the tutees and subjects assigned to you this session.</p>
      </Screen>
    );
  }

  const typed = find.trim().toLowerCase();
  const found = tutees.filter((t) => `${t.lastName}, ${t.firstName} ${t.lastName}`.toLowerCase().includes(typed));
  return (
    <Screen title={title} sub={`${tutees.length} tutees`}>
      {tabs}
      {saved && <SavedCopy />}
      {withVolunteers && !saved && (
        <Link to="new" className="button">
          Add a tutee
        </Link>
      )}
      {tutees.length > 0 && (
        <label>
          Search by name
          <input type="search" autoComplete="off" value={find} onChange={(e) => setFind(e.target.value)} />
        </label>
      )}
      {found.length === 0 && <p>{tutees.length === 0 ? "You can't see any tutees here." : 'No one by that name.'}</p>}
      {[5, 6]
        .map((grade) => [grade, found.filter((t) => t.grade === grade)] as const)
        .filter(([, list]) => list.length > 0)
        .map(([grade, list]) => (
          <section key={grade}>
            <h2>Grade {grade}</h2>
            {rows(list)}
          </section>
        ))}
    </Screen>
  );
}
