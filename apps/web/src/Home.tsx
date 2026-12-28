import type { Me } from '@tpr/shared';

type Version = Me['versions'][number];

function roleName({ division, staffKind }: Version): string {
  return division ? `${division} ${staffKind}` : 'Tutor';
}

/** A stand-in until the real screens are built. */
export function Home({ me, onJoin }: { me: Me; onJoin: () => void }) {
  return (
    <main>
      <header>
        <h1>You're in</h1>
        <p className="sub">{me.name}</p>
      </header>
      <ul className="list">
        {me.versions.map((version) => (
          <li key={version.id}>
            <span>{version.name}</span>
            <span className="mute">
              {roleName(version)}
              {version.readOnly ? ', read only' : ''}
            </span>
          </li>
        ))}
      </ul>
      <p className="mute">The app's screens come next. The app remembers these, so you won't need the code again.</p>
      <button type="button" className="plain" onClick={onJoin}>
        Join another version
      </button>
    </main>
  );
}
