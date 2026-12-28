import { bootstrapSchema, hasStarted, type Bootstrap, type ReportStatus } from '@tpr/shared';
import { useSearchParams } from 'react-router';
import arrow from './assets/dropdown-arrow.svg';
import { Loading, Screen } from './Screen';
import { useLoad } from './useLoad';

type Session = Bootstrap['sessions'][number];
type Report = Bootstrap['reports'][number];

const SUBJECTS = { math: 'Math', english: 'English' };
const TIERS = { foundational: 'Foundational', basic: 'Basic', intermediate: 'Intermediate', advanced: 'Advanced' };
const SENT: Partial<Record<ReportStatus, { label: string; tone: string }>> = {
  on_time: { label: 'On time', tone: 'ok' },
  extended: { label: 'Extended', tone: 'warn' },
  late: { label: 'Late', tone: 'bad' },
};

/** "January 16, 2027" from "2027-01-16", whatever the phone's time zone is. */
function longDate(day: string, year = true): string {
  const options: Intl.DateTimeFormatOptions = { month: 'long', day: 'numeric', timeZone: 'UTC' };
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', year ? { ...options, year: 'numeric' } : options);
}

function deadlineNote(session: Session, now: Date): string {
  const times = { heldOn: session.heldOn, dueAt: new Date(session.dueAt), extendedUntil: new Date(session.extendedUntil) };
  if (!hasStarted(times, now)) return `This session is on ${longDate(session.heldOn, false)}. Its reports open that day.`;
  if (now <= times.dueAt) return 'Submit tonight to be on time. The extension ends Monday.';
  if (now <= times.extendedUntil) return 'You are in the extension. It ends Monday at 11:59 PM.';
  return 'The extension ended Monday. Anything you send now is marked Late.';
}

/** T1 */
export function Reports({ versionId, tutorView }: { versionId: number; tutorView: boolean }) {
  const [params, setParams] = useSearchParams();
  const asked = params.get('session');
  const path = `/v/${versionId}/bootstrap${asked ? `?session=${encodeURIComponent(asked)}` : ''}`;
  const { data, error, retry } = useLoad(path, bootstrapSchema, tutorView);

  if (!data) {
    return (
      <Screen title="Reports">
        <Loading error={error} onRetry={retry} />
        {error && asked && (
          <button type="button" className="plain" onClick={() => setParams({})}>
            Go to this session
          </button>
        )}
      </Screen>
    );
  }

  const session = data.sessions.find((s) => s.id === data.sessionId);
  if (!session) {
    return (
      <Screen title="Reports">
        <p>No sessions yet. ERDA adds the first one.</p>
      </Screen>
    );
  }

  const waiting = data.reports.filter((r) => ['due', 'missing', 'upcoming'].includes(r.status));
  const submitted = data.reports.filter((r) => SENT[r.status]);
  const notDue = data.reports.filter((r) => r.status === 'not_due');
  const count = waiting.filter((r) => r.status !== 'upcoming').length;
  const missing = waiting.some((r) => r.status === 'missing');

  return (
    <Screen
      title="Reports"
      sub={
        <span className="session">
          for {sessionName(session)}
          <img src={arrow} alt="" width="7" height="4" />
          <select
            aria-label="Session"
            value={session.id}
            onChange={(event) => setParams({ session: event.target.value })}
          >
            {data.sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {sessionName(s)}
              </option>
            ))}
          </select>
        </span>
      }
      top={
        <>
          <div className="counts">
            <Count n={count} label={`tutee ${plural(count)} ${missing ? 'missing' : 'due'}`} tone="red" />
            <Count n={data.moduleReportsDue} label={`module ${plural(data.moduleReportsDue)} due`} tone="yellow" />
          </div>
          {waiting.length > 0 && <p className="note">{deadlineNote(session, new Date())}</p>}
        </>
      }
    >
      {waiting.length > 0 ? (
        <Rows reports={waiting} />
      ) : (
        <p>{data.reports.length > 0 ? 'Every tutee report is in.' : 'You had no tutees assigned in this session.'}</p>
      )}
      {submitted.length > 0 && (
        <section>
          <h2>Submitted</h2>
          <Rows reports={submitted} />
        </section>
      )}
      {notDue.length > 0 && (
        <section>
          <h2>Not due, someone was absent</h2>
          <Rows reports={notDue} />
        </section>
      )}
    </Screen>
  );
}

function sessionName(session: Session): string {
  return `Session ${session.number} - ${longDate(session.heldOn)}`;
}

function plural(n: number): string {
  return n === 1 ? 'report' : 'reports';
}

function Count({ n, label, tone }: { n: number; label: string; tone: 'red' | 'yellow' }) {
  return (
    <p className={`count ${n > 0 ? tone : 'zero'}`}>
      <b>{n}</b> {label}
    </p>
  );
}

function Rows({ reports }: { reports: Report[] }) {
  return (
    <ul className="list">
      {reports.map((r) => {
        const sent = SENT[r.status];
        return (
          <li key={`${r.tuteeId} ${r.subject}`} className="report-row">
            <span className="grow">
              {r.lastName}, {r.firstName}
              <span className="row-sub">
                Group {r.subject === 'math' ? 'M' : 'E'}
                {r.group}: {r.tier ? TIERS[r.tier] : 'No tier yet'}
              </span>
            </span>
            {sent && <span className={`status ${sent.tone}`}>{sent.label}</span>}
            <span className="subject">{SUBJECTS[r.subject]}</span>
          </li>
        );
      })}
    </ul>
  );
}
