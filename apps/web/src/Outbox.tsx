import { useLiveQuery } from 'dexie-react-hooks';
import { useSyncExternalStore } from 'react';
import { Link } from 'react-router';
import { connection } from './api';
import { SUBJECTS } from './labels';
import { isComment, isFeedback, isMark, isReport, store, type OutboxEntry } from './store';
import { sync, useSync } from './sync';

/** Everything this account submitted that isn't saved on the server. Empty while it loads. */
export function useOutbox(account: string): OutboxEntry[] {
  return useLiveQuery(() => store.outbox.where('account').equals(account).sortBy('seq'), [account]) ?? [];
}

/** Always visible while work is waiting, or without internet. */
export function WaitingBar({ account }: { account: string }) {
  const waiting = useOutbox(account).filter((e) => e.status === 'waiting');
  const count = waiting.length;
  const word = waiting.every(isReport) ? 'report' : 'change';
  const { stuck } = useSync();
  const offline = useSyncExternalStore(connection.subscribe, connection.isOffline);
  if (count === 0) {
    return offline ? (
      <div className="waiting" role="status">
        Offline. Your work saves on this device.
      </div>
    ) : null;
  }
  return (
    <div className="waiting" role="status">
      <span>
        {offline && 'Offline. '}
        {count} {count === 1 ? word : `${word}s`} waiting to send.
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

/** Work the server didn't save, with the reason. */
export function Problems({ entries }: { entries: OutboxEntry[] }) {
  const problems = entries.filter((e) => e.status !== 'waiting');
  if (problems.length === 0) return null;

  function remove(entry: OutboxEntry) {
    if (isMark(entry) || entry.status === 'held' || window.confirm(`Delete your unsent ${isComment(entry) ? 'comment on' : isFeedback(entry) ? 'feedback on' : 'report for'} ${entry.tuteeName}? This can't be undone.`)) {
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
              {e.tuteeName}, {isMark(e) ? 'attendance' : isFeedback(e) ? 'feedback' : isComment(e) ? 'comment' : SUBJECTS[e.subject]}
            </b>
            <span>{e.status === 'held' ? HELD : e.error}</span>
            <div className="actions">
              {!isMark(e) && !isComment(e) && e.status !== 'held' && (
                <Link to={isFeedback(e) ? `../modules/${e.feedback.moduleId}` : `../reports/${e.sessionId}/${e.tuteeId}/${e.subject}`} className="plain">
                  Open it
                </Link>
              )}
              <button type="button" className="plain" onClick={() => remove(e)}>
                {isMark(e) || e.status === 'held' ? 'Got it' : 'Delete'}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
