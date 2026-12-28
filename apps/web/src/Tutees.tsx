import { tuteeListSchema } from '@tpr/shared';
import { Link } from 'react-router';
import { SUBJECTS } from './labels';
import { Loading, Screen } from './Screen';
import { useLoad } from './useLoad';

/** T3. Staff outside their tutor view get every tutee their division may see. */
export function Tutees({ versionId, asTutor, tutorView }: { versionId: number; asTutor: boolean; tutorView: boolean }) {
  const { data, error, retry } = useLoad(`/v/${versionId}/tutees`, tuteeListSchema, tutorView);
  const title = asTutor ? 'My tutees' : 'Tutees';
  if (!data) {
    return (
      <Screen title={title}>
        <Loading error={error} onRetry={retry} />
      </Screen>
    );
  }

  const { session, tutees } = data;
  const empty = asTutor ? 'No tutees assigned yet.' : "You can't see any tutees here.";
  return (
    <Screen title={title} sub={asTutor ? session !== null && `Session ${session}` : `${tutees.length} tutees`}>
      {tutees.length === 0 ? (
        <p>{empty}</p>
      ) : (
        <ul className="list">
          {tutees.map((t) => (
            <li key={t.id}>
              <Link to={t.id} className="report-row">
                <Initials tutee={t} />
                <span className="grow">
                  {t.lastName}, {t.firstName}
                  <span className="row-sub">Grade {t.grade}</span>
                </span>
                {asTutor && <span className="subject">{t.subjects.map((s) => SUBJECTS[s]).join(', ')}</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {asTutor && <p className="mute">You see only the tutees and subjects assigned to you this session.</p>}
    </Screen>
  );
}

/** Stands in for the photo, which comes in Phase 6. */
export function Initials({ tutee, big }: { tutee: { firstName: string; lastName: string }; big?: boolean }) {
  return (
    <span className={big ? 'avatar big' : 'avatar'} aria-hidden="true">
      {tutee.firstName[0]}
      {tutee.lastName[0]}
    </span>
  );
}
