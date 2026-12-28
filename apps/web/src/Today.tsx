import { overviewSchema, stillToCome, type Overview, type OverviewReport } from '@tpr/shared';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import arrow from './assets/dropdown-arrow.svg';
import { longDate, SUBJECTS } from './labels';
import { Count, Loading, Screen } from './Screen';
import { useSync } from './sync';
import { useTick } from './useBoard';
import { useLoad } from './useLoad';

const FEW = 4;

interface Props {
  account: string;
  versionId: number;
}

/** The session in the address, or the newest one that has started. */
function useOverview({ account, versionId }: Props) {
  const [search] = useSearchParams();
  const asked = search.get('session');
  const query = asked ? `?session=${encodeURIComponent(asked)}` : '';
  const { saves } = useSync();
  const { tick } = useTick();
  const loaded = useLoad(`/v/${versionId}/overview${query}`, overviewSchema, false, {
    refresh: saves + tick,
    offline: { account, versionId },
  });
  return { ...loaded, query };
}

function sessionOf({ sessions, sessionId }: Overview) {
  return sessions.find((s) => s.id === sessionId);
}

/** S1 */
export function Today(props: Props) {
  const { data, error, retry, query } = useOverview(props);
  const [, setSearch] = useSearchParams();
  const [showAll, setShowAll] = useState(false);
  const base = `/v/${props.versionId}`;
  if (!data) {
    return (
      <Screen title="Today">
        <Loading error={error} onRetry={retry} />
      </Screen>
    );
  }
  const session = sessionOf(data);
  if (!session) {
    return (
      <Screen title="Today">
        <p>No sessions yet. Add the first one under More, then Sessions.</p>
      </Screen>
    );
  }

  const { reports, isOver, needTutor, conflicts, assessments, held, requests, comments } = data;
  const isIn = reports.filter((r) => r.isIn).length;
  const left = reports.length - isIn;
  const followUps = reports.filter((r) => r.followUps.length > 0).length;
  const refreshers = reports.filter((r) => r.review).length;
  const needsYou = needTutor + conflicts.length + assessments + held + requests + followUps + comments;
  const tutors = stillToCome(reports);
  const label = (s: typeof session) => `Session ${s.number} - ${longDate(s.heldOn)}`;
  return (
    <Screen
      title="Today"
      sub={
        <span className="session">
          for {label(session)}
          <img src={arrow} alt="" width="7" height="4" />
          <select
            aria-label="Session"
            value={session.id}
            onChange={(e) => setSearch(e.target.value === String(data.sessions[0]!.id) ? {} : { session: e.target.value })}
          >
            {data.sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {label(s)}
              </option>
            ))}
          </select>
        </span>
      }
      top={
        <>
          <div className="counts">
            <Count n={left} label={isOver ? 'reports missing' : 'reports to come'} tone="red" />
            <Count n={needsYou} label={needsYou === 1 ? 'needs you' : 'need you'} tone="yellow" />
          </div>
          <p className="note">
            {isIn} of {reports.length} reports are in.
          </p>
        </>
      }
    >
      <div>
        {([5, 6] as const).flatMap((grade) =>
          (['math', 'english'] as const).map((subject) => (
            <Bar key={`${grade} ${subject}`} label={`Grade ${grade} ${SUBJECTS[subject]}`} reports={reports.filter((r) => r.grade === grade && r.subject === subject)} />
          )),
        )}
      </div>
      <section>
        <h2>Needs you</h2>
        {needsYou === 0 && <p>Nothing needs a decision.</p>}
        <ul className="list">
          {needTutor > 0 && (
            <Row to={`${base}/assignments`} title={`${needTutor} without a present tutor`} about="Assign someone" status="Assign" />
          )}
          {conflicts.map((name, i) => (
            <Row key={i} to={`${base}/attendance`} title={name} about="Marked both present and absent" status="Settle" />
          ))}
          {assessments > 0 && (
            <Row to={`${base}/assessments`} title={`${assessments} ready for a tier assessment`} about="Finished the last lesson in their tier" />
          )}
          {held > 0 && (
            <Row
              to={`${base}/held-reports`}
              title={`${held} held ${held === 1 ? 'report' : 'reports'}`}
              about="Sent after the tutee went to another tutor"
              status="Decide"
            />
          )}
          {requests > 0 && (
            <Row to={`${base}/tutees/volunteers`} title={`${requests} asking to join`} about="They see nothing until you approve them" status="Decide" />
          )}
          {followUps > 0 && <Row to={`${base}/follow-ups${query}`} title={`${followUps} to follow up`} about="Flagged by tutors in their reports" />}
          {comments > 0 && <Row to={`${base}/comments`} title={`${comments} open ${comments === 1 ? 'comment' : 'comments'}`} about="From tutors" />}
        </ul>
      </section>
      {refreshers > 0 && (
        <section>
          <h2>For the next session</h2>
          <ul className="list">
            <Row
              to={`${base}/refreshers${query}`}
              title={`${refreshers} ${refreshers === 1 ? 'needs' : 'need'} a refresher`}
              about="The next session's tutor is reminded"
            />
          </ul>
        </section>
      )}
      <section>
        <h2>{isOver ? 'Missing reports' : 'Reports still to come'}</h2>
        {tutors.length === 0 && <p>{reports.length === 0 ? 'No reports are due.' : 'Every report is in.'}</p>}
        <ul className="list">
          {(showAll ? tutors : tutors.slice(0, FEW)).map((t) => (
            <li key={t.tutorId} className="report-row">
              <span className="grow">
                {t.tutorName}
                <span className="row-sub">{t.reports.map((r) => `${r.firstName}, ${SUBJECTS[r.subject]}`).join('; ')}</span>
              </span>
              <span className={`status ${isOver ? 'bad' : 'warn'}`}>
                {t.reports.length} {isOver ? 'missing' : 'due'}
              </span>
            </li>
          ))}
        </ul>
        {tutors.length > FEW && !showAll && (
          <button type="button" className="alt more" onClick={() => setShowAll(true)}>
            Show all {tutors.length} tutors
          </button>
        )}
      </section>
    </Screen>
  );
}

function Bar({ label, reports }: { label: string; reports: OverviewReport[] }) {
  const isIn = reports.filter((r) => r.isIn).length;
  return (
    <div className="progress">
      <span>{label}</span>
      <div aria-hidden="true">
        <i style={{ width: `${reports.length > 0 ? (isIn / reports.length) * 100 : 0}%` }} />
      </div>
      <b>
        {isIn}/{reports.length}
      </b>
    </div>
  );
}

function Row({ to, title, about, status }: { to: string; title: string; about: string; status?: string }) {
  return (
    <li>
      <Link to={to} className="report-row">
        <span className="grow">
          {title}
          <span className="row-sub">{about}</span>
        </span>
        {status && <span className="status bad">{status}</span>}
      </Link>
    </li>
  );
}

function ReportList(props: Props & { title: string; path: string; empty: string; note: (report: OverviewReport) => string | null }) {
  const { versionId, title, path, empty, note } = props;
  const { data, error, retry, query } = useOverview(props);
  const session = data && sessionOf(data);
  const rows = data?.reports.filter((r) => note(r)) ?? [];
  return (
    <Screen title={title} sub={session && `From Session ${session.number}`} back={`/v/${versionId}/today${query}`}>
      {!data ? (
        <Loading error={error} onRetry={retry} />
      ) : (
        <>
          {rows.length === 0 && <p>{empty}</p>}
          <ul className="list">
            {rows.map((r) => (
              <li key={`${r.tuteeId} ${r.subject}`}>
                <Link
                  to={`/v/${versionId}/tutees/${r.tuteeId}/reports/${data.sessionId}/${r.subject}`}
                  state={{ back: `/v/${versionId}/${path}${query}` }}
                  className="report-row"
                >
                  <span className="grow">
                    {r.lastName}, {r.firstName}
                    <span className="row-sub">{note(r)}</span>
                  </span>
                  <span className="subject">{SUBJECTS[r.subject]}</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </Screen>
  );
}

/** S14 */
export function Refreshers(props: Props) {
  return (
    <ReportList {...props} title="Refreshers" path="refreshers" empty="No one needs a refresher." note={(r) => r.review && `Review ${r.review}`} />
  );
}

/** S15 */
export function FollowUps(props: Props) {
  return (
    <ReportList {...props} title="Follow up" path="follow-ups" empty="Nothing flagged." note={(r) => r.followUps.join(', ') || null} />
  );
}
