import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router';
import { SUBJECTS } from './labels';
import { store, type OutboxEntry } from './store';
import { sync, useSync } from './sync';

/** Everything this account submitted that isn't saved on the server. Empty while it loads. */
export function useOutbox(account: string): OutboxEntry[] {
  return useLiveQuery(() => store.outbox.where('account').equals(account).sortBy('seq'), [account]) ?? [];
}

/** Always visible while work is waiting. */
export function WaitingBar({ account }: { account: string }) {
  const count = useOutbox(account).filter((e) => e.status === 'waiting').length;
  const { stuck } = useSync();
  if (count === 0) return null;
  return (
    <div className="waiting" role="status">
      <span>
        {count} {count === 1 ? 'report' : 'reports'} waiting to send.
        {stuck && ` Saved on this device. Don't clear your browser data before ${count === 1 ? 'it sends' : 'they send'}.`}
      </span>
      {stuck && (
        <button type="button" className="plain" onClick={() => void sync.syncNow(account)}>
          Try now
        </button>
      )}
    </div>
  );
}

const HELD = 'Given to another tutor before your report arrived. ERDA has your report and will decide what to do with it.';

/** Reports the server didn't save, with the reason. */
export function Problems({ entries }: { entries: OutboxEntry[] }) {
  const problems = entries.filter((e) => e.status !== 'waiting');
  if (problems.length === 0) return null;

  function remove(entry: OutboxEntry) {
    if (entry.status === 'held' || window.confirm(`Delete your unsent report for ${entry.tuteeName}? This can't be undone.`)) {
      void store.outbox.delete(entry.seq);
    }
  }
  return (
    <section>
      <h2>Not saved yet</h2>
      <ul className="problems">
        {problems.map((e) => (
          <li key={e.seq} className="callout">
            <b>
              {e.tuteeName}, {SUBJECTS[e.subject]}
            </b>
            <span>{e.status === 'held' ? HELD : e.error}</span>
            <div className="actions">
              {e.status !== 'held' && (
                <Link to={`../reports/${e.sessionId}/${e.tuteeId}/${e.subject}`} className="plain">
                  Open it
                </Link>
              )}
              <button type="button" className="plain" onClick={() => remove(e)}>
                {e.status === 'held' ? 'Got it' : 'Delete'}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
