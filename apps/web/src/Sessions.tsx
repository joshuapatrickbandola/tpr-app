import { isSaturday, sessionListSchema, type SessionList } from '@tpr/shared';
import { useState } from 'react';
import { messageOf, send } from './api';
import { longDate } from './labels';
import { Loading, Screen } from './Screen';
import { useLoad } from './useLoad';

const STATES = {
  closed: { label: 'Closed', tone: 'ok' },
  current: { label: 'Current', tone: 'warn' },
  upcoming: { label: 'Upcoming', tone: '' },
};

/** S6 */
export function Sessions({ versionId }: { versionId: number }) {
  const [made, setMade] = useState(0);
  const path = `/v/${versionId}/sessions`;
  const { data, error, retry } = useLoad(path, sessionListSchema, false, { refresh: made });
  return (
    <Screen title="Sessions" sub="Only ERDA can add one" back={`/v/${versionId}/more`}>
      {!data ? (
        <Loading error={error} onRetry={retry} />
      ) : (
        <>
          <Create key={data.next.number} list={data} path={path} onMade={() => setMade((n) => n + 1)} />
          {data.sessions.length === 0 && <p>No sessions yet.</p>}
          <ul className="list">
            {data.sessions.map((s) => (
              <li key={s.id} className="report-row">
                <span className="grow">
                  Session {s.number}
                  <span className="row-sub">{longDate(s.heldOn)}</span>
                </span>
                <span className={`status ${STATES[s.state].tone}`}>{STATES[s.state].label}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Screen>
  );
}

function Create({ list: { next, notReady, tutees, sessions }, path, onMade }: { list: SessionList; path: string; onMade: () => void }) {
  const [day, setDay] = useState(next.heldOn);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  async function create() {
    if (!window.confirm(`Create Session ${next.number} on ${longDate(day)}? A session can't be deleted.`)) return;
    setBusy(true);
    setProblem('');
    try {
      await send(path, { heldOn: day });
    } catch (failure) {
      setProblem(messageOf(failure));
    }
    setBusy(false);
    onMade();
  }

  if (tutees === 0) return <p>Add tutees before the first session.</p>;
  if (notReady > 0) {
    return (
      <p>
        {notReady} {notReady === 1 ? 'tutee needs' : 'tutees need'} both tiers and both groups before you can add a session.
      </p>
    );
  }
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        void create();
      }}
    >
      <label>
        Date of Session {next.number}
        <input type="date" required value={day} onChange={(e) => setDay(e.target.value)} />
      </label>
      {day && !isSaturday(day) && <p className="mute">This isn't a Saturday.</p>}
      <button type="submit" disabled={busy}>
        Create Session {next.number}
      </button>
      <p role="alert" className="error">
        {problem}
      </p>
      {sessions.length > 0 && <p className="mute">Copies the last session's assignments, so DEE only changes what's different.</p>}
    </form>
  );
}
