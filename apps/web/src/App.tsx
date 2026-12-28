import { meSchema, type Me } from '@tpr/shared';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, get, messageOf, send } from './api';
import { Home } from './Home';
import { Join } from './Join';
import { SignIn } from './SignIn';

export function App() {
  const [me, setMe] = useState<Me | null>(); // undefined while loading, null when signed out
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      setMe(await get('/me', meSchema));
      setJoining(false);
    } catch (problem) {
      if (problem instanceof ApiError && problem.status === 401) setMe(null);
      else setError(messageOf(problem));
    }
  }, []);
  const reload = useCallback(() => void load(), [load]);
  useEffect(reload, [reload]);

  async function signOut() {
    setError('');
    try {
      await send('/auth/logout');
      setMe(null);
    } catch (problem) {
      setError(messageOf(problem));
    }
  }

  if (me === null) return <SignIn onSignedIn={reload} />;
  if (!me) {
    return (
      <main>
        <h1>TPR app</h1>
        {error ? (
          <>
            <p role="alert" className="error">
              {error}
            </p>
            <button type="button" onClick={reload}>
              Try again
            </button>
          </>
        ) : (
          <p role="status">Loading.</p>
        )}
      </main>
    );
  }
  return (
    <>
      {joining || me.versions.length === 0 ? (
        <Join
          key={me.waiting.join()}
          waiting={me.waiting}
          onChange={reload}
          onBack={me.versions.length ? () => setJoining(false) : undefined}
        />
      ) : (
        <Home me={me} onJoin={() => setJoining(true)} />
      )}
      <footer>
        <p role="alert" className="error">
          {error}
        </p>
        <span className="mute">{me.email}</span>
        <button type="button" className="plain" onClick={() => void signOut()}>
          Sign out
        </button>
      </footer>
    </>
  );
}
