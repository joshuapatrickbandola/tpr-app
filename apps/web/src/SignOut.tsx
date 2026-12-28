import { useState } from 'react';
import { useOutbox } from './Outbox';

/** Asks first when this account has unsent reports on this device. */
export function SignOut({ account, onSignOut }: { account: string; onSignOut: () => void }) {
  const [asking, setAsking] = useState(false);
  const unsent = useOutbox(account).filter((e) => e.status !== 'held').length;
  if (!asking || unsent === 0) {
    return (
      <button type="button" className="alt" onClick={() => (unsent > 0 ? setAsking(true) : onSignOut())}>
        Sign out
      </button>
    );
  }
  const one = unsent === 1;
  return (
    <div className="callout" role="alert">
      <b>
        You have {unsent} unsent {one ? 'report' : 'reports'}
      </b>
      <span>
        If you sign out, {one ? 'it stays' : 'they stay'} on this device but won't send until you sign in here again with this
        account.
      </span>
      <div className="actions">
        <button type="button" className="plain" onClick={() => setAsking(false)}>
          Stay signed in
        </button>
        <button type="button" className="plain" onClick={onSignOut}>
          Sign out anyway
        </button>
      </div>
    </div>
  );
}
