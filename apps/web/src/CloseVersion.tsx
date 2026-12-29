import { closingSchema, type Closing } from '@tpr/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { messageOf, send } from './api';
import { SUBJECTS } from './labels';
import { Loading, Screen } from './Screen';
import { useLoad } from './useLoad';

/** The last part of S18: what to check before closing, then closing. */
export function CloseVersion({ versionId, name }: { versionId: number; name: string }) {
  const base = `/v/${versionId}`;
  const { data, error, retry } = useLoad(`${base}/closing`, closingSchema, false);
  return (
    <Screen title="Close this version" sub={name} back={`${base}/version`}>
      {!data ? <Loading error={error} onRetry={retry} /> : data.hasOther ? <Check base={base} name={name} data={data} /> : <LastOpen base={base} name={name} />}
    </Screen>
  );
}

function LastOpen({ base, name }: { base: string; name: string }) {
  return (
    <>
      <p>
        {name} can't close yet, because no other open version has an ERDA deputy who has joined. If it closed now, no one could read it or
        create the next one.
      </p>
      <p>Open the next version first, then come back here.</p>
      <Link to={`${base}/versions`} className="button">
        Go to Versions
      </Link>
    </>
  );
}

function Check({ base, name, data }: { base: string; name: string; data: Closing }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const { missing, held, upcoming, canRead } = data;
  const sessions = [...new Set(missing.map((m) => m.session))];

  async function close() {
    setBusy(true);
    setProblem('');
    try {
      await send(`${base}/close`, {}, 'POST');
      window.location.assign('/'); // starts over, because this person's versions change
    } catch (failure) {
      setProblem(messageOf(failure));
      setBusy(false);
    }
  }

  return (
    <>
      <section>
        <h2>Check first</h2>
        <ul className="list">
          <Row label="Missing reports" count={missing.length} />
          <Row label="Reports waiting for your decision" count={held} to={`${base}/held-reports`} />
          <Row label="Sessions that haven't happened yet" count={upcoming} />
        </ul>
      </section>
      <p className="mute">
        The app can't see reports still waiting on someone's phone. Ask tutors to open the app with internet before you close. Reports they
        submitted before closing are still accepted later.
      </p>
      {sessions.map((session) => {
        const list = missing.filter((m) => m.session === session);
        return (
          <details key={session}>
            <summary>
              Session {session}: {list.length} missing
            </summary>
            <ul className="list">
              {list.map((m, i) => (
                <li key={i} className="row">
                  {m.tutorName}
                  <span className="row-sub">
                    {m.lastName}, {m.firstName}, {SUBJECTS[m.subject]}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        );
      })}
      <div className="callout">
        <b>Close {name}?</b>
        <span>
          Tutors, DEE, DLR and ERDA pools lose access, and nothing can be edited. ERDA deputies of an open version can still read it. This
          can't be undone.
        </span>
        {!canRead && <span>You aren't the ERDA deputy of another open version, so you lose access too.</span>}
      </div>
      <p role="alert" className="error" hidden={!problem}>
        {problem}
      </p>
      <button type="button" disabled={busy} onClick={() => void close()}>
        {busy ? 'Closing' : missing.length > 0 ? `Close with ${missing.length} missing` : 'Close this version'}
      </button>
    </>
  );
}

function Row({ label, count, to }: { label: string; count: number; to?: string }) {
  const inside = (
    <>
      <span className="grow">{label}</span>
      <span className={`status ${count > 0 ? 'warn' : 'ok'}`}>{count > 0 ? count : 'None'}</span>
    </>
  );
  return (
    <li>
      {to && count > 0 ? (
        <Link to={to} className="report-row">
          {inside}
        </Link>
      ) : (
        <div className="report-row">{inside}</div>
      )}
    </li>
  );
}
