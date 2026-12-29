import { useState } from 'react';
import { startAs } from './backend';
import { ROLES } from './roles';

/** Stands in for the sign-in screen. */
export function SignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <main>
      <img src="/favicon.png" alt="" className="logo" width="48" height="48" />
      <h1>TPR app demo</h1>
      <p>
        Tutors in a Saturday program report on each child after every session, and three divisions use those reports to plan the next one. Pick
        someone to be. You can switch at any time.
      </p>
      <ul className="list">
        {ROLES.map(({ email, name, about }) => (
          <li key={email}>
            <button
              type="button"
              className="demo-role"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void startAs(email).then(onSignedIn);
              }}
            >
              {name}
              <span className="row-sub">{about}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="mute">
        Everyone here is made up. The demo runs only in this browser: nothing you type is sent anywhere. The real app uses Google sign-in, a
        PIN, and works offline.
      </p>
    </main>
  );
}
