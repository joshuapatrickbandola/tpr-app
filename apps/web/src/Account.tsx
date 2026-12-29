import type { Me } from '@tpr/shared';
import { Link } from 'react-router';
import { InstallSection } from './install';
import { ChangePin } from './Lock';
import { WaitingBar } from './Outbox';
import { SignOut } from './SignOut';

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
        <ChangePin account={me.email} />
        <InstallSection />
        <p role="alert" className="error">
          {error}
        </p>
        <SignOut account={me.email} onSignOut={onSignOut} />
      </main>
    </div>
  );
}
