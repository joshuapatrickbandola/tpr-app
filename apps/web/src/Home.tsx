import type { Me } from '@tpr/shared';
import { useState } from 'react';
import { AccessCheck } from './AccessCheck';

type Version = Me['versions'][number];

function roleName({ division, staffKind }: Version): string {
  return division ? `${division} ${staffKind}` : 'Tutor';
}

/** A stand-in until the real screens are built. */
export function Home({ me, onJoin }: { me: Me; onJoin: () => void }) {
  const [version, setVersion] = useState<Version>();
  if (version) return <AccessCheck version={version} onBack={() => setVersion(undefined)} />;

  return (
    <main>
      <header>
        <h1>You're in</h1>
        <p className="sub">{me.name}</p>
      </header>
      <ul className="list">
        {me.versions.map((v) => (
          <li key={v.id}>
            <button type="button" className="row" onClick={() => setVersion(v)}>
              {v.name}
              <span className="mute">
                {roleName(v)}
                {v.readOnly ? ', read only' : ''}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <p className="mute">Open a version to test what your role can see. The app's real screens come next.</p>
      <button type="button" className="plain" onClick={onJoin}>
        Join another version
      </button>
    </main>
  );
}
