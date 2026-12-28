import type { Me } from '@tpr/shared';
import { Link } from 'react-router';
import { WaitingBar } from './Outbox';

function roleName({ division, staffKind, readOnly }: Me['versions'][number]): string {
  return `${division ? `${division} ${staffKind}` : 'Tutor'}${readOnly ? ', read only' : ''}`;
}

export function Account({ me, error, onSignOut }: { me: Me; error: string; onSignOut: () => void }) {
  return (
    <div className="app">
      <WaitingBar account={me.email} />
      <header className="bar">
        <h1>Account</h1>
        <p className="sub">
          {me.name}, {me.email}
        </p>
      </header>
      <main className="content">
        <section>
          <h2>Your versions</h2>
          <ul className="list">
            {me.versions.map((v) => (
              <li key={v.id}>
                <Link to={`/v/${v.id}`} className="row">
                  {v.name}
                  <span className="row-sub">{roleName(v)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
        <Link to="/join" className="plain">
          Join another version
        </Link>
        <p role="alert" className="error">
          {error}
        </p>
        <button type="button" className="alt" onClick={onSignOut}>
          Sign out
        </button>
      </main>
    </div>
  );
}
