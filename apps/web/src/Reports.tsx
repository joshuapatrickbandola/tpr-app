import { bootstrapSchema, hasStarted, myCommentsSchema, myModulesSchema, reportFormSchema, reportStatus, type Bootstrap } from '@tpr/shared';
import { useEffect } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import { get } from './api';
import arrow from './assets/dropdown-arrow.svg';
import { commentsPath, modulesPath, prepareSession, remember, sessionPath, timesOf } from './cache';
import { groupCode, longDate, SENT, SUBJECTS, TIERS } from './labels';
import { InstallHint } from './install';
import { Problems, useOutbox } from './Outbox';
import { savePdfs } from './pdfs';
import { Count, Loading, Screen } from './Screen';
import { isFeedback, isReport, placeKey } from './store';
import { useSync } from './sync';
import { useLoad } from './useLoad';

type Session = Bootstrap['sessions'][number];
type Report = Bootstrap['reports'][number];
/** Set by the form, for the message after submitting. */
type Sent = { sessionId: number; tuteeId: string; subject: 'math' | 'english'; firstName: string };

function deadlineNote(session: Session, now: Date): string {
  const times = timesOf(session);
  if (!hasStarted(times, now)) return `This session is on ${longDate(session.heldOn, false)}. Its reports open that day.`;
  if (now <= times.dueAt) return 'Submit tonight to be on time. The extension ends Monday.';
  if (now <= times.extendedUntil) return 'You are in the extension. It ends Monday at 11:59 PM.';
  return 'The extension ended Monday. Anything you send now is marked Late.';
}

/** T1 */
export function Reports({ account, versionId, tutorView }: { account: string; versionId: number; tutorView: boolean }) {
  const [params, setParams] = useSearchParams();
  const { state } = useLocation() as { state: { sent?: Sent } | null };
  const { saves, saved } = useSync();
  const unsent = useOutbox(account).filter((e) => e.versionId === versionId);
  const outbox = unsent.filter(isReport);
  const givenFeedback = new Set(unsent.filter(isFeedback).filter((e) => e.status === 'waiting').map((e) => e.feedback.moduleId));
  const local = new Set(outbox.filter((e) => e.status === 'waiting').map(placeKey));
  const asked = params.get('session');
  const { data, saved: isCopy, error, retry } = useLoad(sessionPath(versionId, asked ?? undefined), bootstrapSchema, tutorView, {
    refresh: saves,
    offline: { account, versionId },
  });
  useEffect(() => {
    if (data && !isCopy) {
      void prepareSession({ account, versionId }, data, (path) => get(path, reportFormSchema, tutorView));
      // So the other tabs open with no internet too.
      const place = { account, versionId };
      const comments = commentsPath(versionId);
      get(comments, myCommentsSchema, tutorView).then((list) => remember({ ...place, path: comments }, list), () => undefined);
      const modules = modulesPath(versionId);
      get(modules, myModulesSchema, tutorView).then(async (list) => {
        await remember({ ...place, path: modules }, list);
        await savePdfs(place, list);
      }, () => undefined);
    }
  }, [data, isCopy, account, versionId, tutorView]);

  const sent = state?.sent;
  const isWaiting = sent && local.has(placeKey(sent));
  const isSaved = sent && saved.has(placeKey(sent)) && !outbox.some((e) => placeKey(e) === placeKey(sent));
  const notices = (
    <>
      {sent && (isWaiting || isSaved) && (
        <p role="status" className="saved">
          {isWaiting
            ? `Report for ${sent.firstName}, ${SUBJECTS[sent.subject]}, is saved on this device and will send by itself.`
            : `Report sent for ${sent.firstName}, ${SUBJECTS[sent.subject]}.`}
        </p>
      )}
      <Problems entries={outbox} />
      <InstallHint />
    </>
  );

  if (!data) {
    return (
      <Screen title="Reports">
        {notices}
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

  const keyOf = (r: Report) => placeKey({ ...r, sessionId: session.id });
  const isIn = (r: Report) => SENT[r.status] !== undefined || local.has(keyOf(r)) || saved.has(keyOf(r));
  const now = new Date();
  // A saved list can be days old, and what is due depends on today.
  const reports = !isCopy ? data.reports : data.reports.map((r) =>
    SENT[r.status] ? r : { ...r, status: reportStatus(timesOf(session), { isDue: r.status !== 'not_due', submittedAt: null }, now) },
  );
  const waiting = reports.filter((r) => !isIn(r) && r.status !== 'not_due');
  const submitted = reports.filter(isIn);
  const notDue = reports.filter((r) => !isIn(r) && r.status === 'not_due');
  const count = waiting.filter((r) => r.status !== 'upcoming').length;
  const modulesDue = data.modulesDue.filter((id) => !givenFeedback.has(id)).length;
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
            <Count n={modulesDue} label={`module ${plural(modulesDue)} due`} tone="yellow" />
          </div>
          {waiting.length > 0 && <p className="note">{deadlineNote(session, now)}</p>}
        </>
      }
    >
      {notices}
      {waiting.length > 0 ? (
        <Rows reports={waiting} sessionId={session.id} />
      ) : (
        <p>{data.reports.length > 0 ? 'Every tutee report is in.' : 'You had no tutees assigned in this session.'}</p>
      )}
      {submitted.length > 0 && (
        <section>
          <h2>Submitted</h2>
          <Rows reports={submitted} sessionId={session.id} local={local} />
        </section>
      )}
      {notDue.length > 0 && (
        <section>
          <h2>Not due, someone was absent</h2>
          <Rows reports={notDue} sessionId={session.id} />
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

function Rows({ reports, sessionId, local }: { reports: Report[]; sessionId: number; local?: Set<string> }) {
  return (
    <ul className="list">
      {reports.map((r) => {
        const sent = local?.has(placeKey({ ...r, sessionId })) ? { label: 'Waiting', tone: 'warn' } : SENT[r.status];
        return (
          <li key={`${r.tuteeId} ${r.subject}`}>
            <Link to={`../reports/${sessionId}/${r.tuteeId}/${r.subject}`} className="report-row">
            <span className="grow">
              {r.lastName}, {r.firstName}
              <span className="row-sub">
                Group {groupCode(r.subject, r.group)}: {r.tier ? TIERS[r.tier] : 'No tier yet'}
              </span>
            </span>
            {sent && <span className={`status ${sent.tone}`}>{sent.label}</span>}
            <span className="subject">{SUBJECTS[r.subject]}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
