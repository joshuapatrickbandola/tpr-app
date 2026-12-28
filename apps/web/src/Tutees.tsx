import { tuteeListSchema } from '@tpr/shared';
import { Link } from 'react-router';
import { SUBJECTS } from './labels';
import { Avatar } from './Photo';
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
                <Avatar versionId={versionId} tutorView={tutorView} tutee={t} />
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
