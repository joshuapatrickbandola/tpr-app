import { actorFor, can, slotOf, tuteePrivateSchema, tuteeProfileSchema, type Me, type TuteePrivate, type TuteeProfile } from '@tpr/shared';
import { Fragment, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { get, messageOf } from './api';
import { tuteesPath, withoutHealthNote } from './cache';
import { groupCode, lessonName, SUBJECTS, TIERS } from './labels';
import { MoveGroups } from './MoveGroups';
import { Avatar, EditPhoto } from './Photo';
import { Loading, SavedCopy, Screen } from './Screen';
import { EditPrivate, StartingTierForm } from './TuteeForms';
import { useLoad } from './useLoad';

const PRESENCE = { present: 'Present', absent: 'Absent' };

/** P1 */
export function TuteeScreen({ account, version, tutorView }: { account: string; version: Me['versions'][number]; tutorView: boolean }) {
  const { tuteeId } = useParams();
  const { back: from, added } = (useLocation().state ?? {}) as { back?: string; added?: 'new' | 'returning' };
  const [changes, setChanges] = useState(0);
  const back = from ?? `/v/${version.id}/tutees`;
  const path = `/v/${version.id}/tutees/${tuteeId}`;
  const asTutor = version.division === null || tutorView;
  const { data: tutee, saved, error, retry } = useLoad(tuteesPath(version.id, tutorView, tuteeId), tuteeProfileSchema, tutorView, {
    refresh: changes,
    offline: { account, versionId: version.id },
    keep: asTutor ? undefined : withoutHealthNote,
  });
  if (!tutee) {
    return (
      <Screen title="Tutee" back={back}>
        <Loading error={error} onRetry={retry} />
      </Screen>
    );
  }

  const actor = actorFor(version, tutorView);
  const { attendance } = tutee;
  const manages = !saved && actor !== null && can(actor, 'managePeople'); // changes need internet
  const reload = () => setChanges((n) => n + 1);
  return (
    <Screen
      title={`${tutee.lastName}, ${tutee.firstName}`}
      sub={`Grade ${tutee.grade}${tutee.age === null ? '' : `, age ${tutee.age}`}`}
      back={back}
    >
      {saved && <SavedCopy />}
      {added && (
        <p role="status" className="saved">
          {added === 'returning' ? 'Welcome back. Their earlier profile was used.' : 'Added.'} Set their tiers and groups next.
        </p>
      )}
      <div className="who">
        <Avatar versionId={version.id} tutorView={tutorView} tutee={tutee} big />
        <div>
          <b>
            {tutee.firstName} {tutee.lastName}
          </b>
          {manages ? (
            <EditPhoto key={tutee.id} path={path} hasPhoto={tutee.hasPhoto} onChange={reload} />
          ) : (
            !tutee.hasPhoto && <p className="mute">No photo yet</p>
          )}
        </div>
      </div>
      {tutee.subjects.map((s) => (
        <Fragment key={s.subject}>
          <Progress progress={s} />
          {s.tier === null && !saved && actor && can(actor, 'recordTiersAndGroups') && <StartingTierForm subject={s.subject} path={path} onChange={reload} />}
        </Fragment>
      ))}
      {tutee.healthNote && (
        <div className="callout">
          <b>Health note</b>
          <span>{tutee.healthNote}</span>
        </div>
      )}
      <dl>
        <div>
          <dt>Assignments</dt>
          <dd>{tutee.assignmentsAllowed ? 'Allowed' : 'Not allowed'}</dd>
        </div>
        {attendance && (
          <div>
            <dt>Session {attendance.session}</dt>
            <dd>{attendance.status ? PRESENCE[attendance.status] : 'Not marked yet'}</dd>
          </div>
        )}
      </dl>
      {manages && (
        <Link to="edit" className="plain small-link">
          Edit details
        </Link>
      )}
      {tutee.groupSizes && !saved && <MoveGroups key={`groups ${tutee.id}`} tutee={tutee} path={path} onChange={reload} />}
      {actor && can(actor, 'seePrivateDetails') &&
        (saved ? (
          <p className="mute">Parent contact and other private details need internet.</p>
        ) : (
          <PrivateDetails key={tutee.id} path={`${path}/private`} withAddress={can(actor, 'seeAddress')} canEdit={manages} />
        ))}
      {tutee.reports && (
        <section>
          <h2>Reports</h2>
          {tutee.reports.length === 0 && <p className="mute">No reports yet.</p>}
          <ul className="list">
            {tutee.reports.map((r) => (
              <li key={`${r.sessionId} ${r.subject}`}>
                <Link to={`reports/${r.sessionId}/${r.subject}`} className="report-row">
                  <span className="grow">
                    Session {r.session}
                    <span className="row-sub">By {r.tutorName}</span>
                  </span>
                  <span className="subject">{SUBJECTS[r.subject]}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Screen>
  );
}

function Progress({ progress }: { progress: TuteeProfile['subjects'][number] }) {
  const { subject, group, tier, lesson, moduleTitle, continued, awaitingAssessment } = progress;
  const facts = [
    SUBJECTS[subject],
    tier ? TIERS[tier] : 'no tier yet',
    group === null ? 'no group yet' : `group ${groupCode(subject, group)}, Slot ${slotOf(subject, group)}`,
  ].join(', ');
  return (
    <div className="fact">
      <span className={tier ? `tier ${tier}` : 'mute'}>{facts}</span>
      {lesson !== null && (
        <>
          <b>
            {awaitingAssessment
              ? 'Tier finished, waiting for assessment'
              : `Lesson ${lesson} of 6${moduleTitle ? `: ${lessonName({ moduleTitle, continued })}` : ''}`}
          </b>
          <div className="steps" aria-hidden="true">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <i key={n} className={n <= lesson ? 'on' : ''} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** Asks the server only when tapped, because every opening is logged. */
function PrivateDetails({ path, withAddress, canEdit }: { path: string; withAddress: boolean; canEdit: boolean }) {
  const [details, setDetails] = useState<TuteePrivate>();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function show() {
    setBusy(true);
    setError('');
    try {
      setDetails(await get(path, tuteePrivateSchema));
    } catch (problem) {
      setError(messageOf(problem));
    }
    setBusy(false);
  }

  if (!details) {
    return (
      <>
        <p role="alert" className="error">
          {error}
        </p>
        <button type="button" className="alt" disabled={busy} onClick={() => void show()}>
          Show {withAddress ? 'parent, address and hospital' : 'parent contact and hospital'}
        </button>
      </>
    );
  }
  if (editing) {
    return (
      <EditPrivate
        details={details}
        path={path}
        onSaved={(saved) => {
          setDetails(saved);
          setEditing(false);
        }}
        onCancel={() => setEditing(false)}
      />
    );
  }
  const rows: [string, string | null][] = [
    ['Parent', details.parentName],
    ['Contact', details.parentContact],
    ...(details.address === undefined ? [] : [['Address', details.address] as [string, string | null]]),
    ['Hospital', details.preferredHospital],
  ];
  return (
    <div className="callout pale" role="status">
      <b>Private details</b>
      <dl>
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value ?? 'Not set'}</dd>
          </div>
        ))}
      </dl>
      <span>The app recorded that you opened this.</span>
      {canEdit && (
        <button type="button" className="plain" onClick={() => setEditing(true)}>
          Edit private details
        </button>
      )}
    </div>
  );
}
