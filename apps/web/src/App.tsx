import { meSchema, type Me } from '@tpr/shared';
import { useCallback, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useNavigate } from 'react-router';
import { Account } from './Account';
import { ApiError, get, messageOf, send } from './api';
import { Join } from './Join';
import { SignIn } from './SignIn';
import { sync } from './sync';
import { VersionApp } from './VersionApp';

export function App() {
  const navigate = useNavigate();
  const [me, setMe] = useState<Me | null>(); // undefined while loading, null when signed out
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      setMe(await get('/me', meSchema));
    } catch (problem) {
      if (problem instanceof ApiError && problem.status === 401) setMe(null);
      else setError(messageOf(problem));
    }
  }, []);
  const reload = useCallback(() => void load(), [load]);
  useEffect(reload, [reload]);

  const account = me?.email;
  useEffect(() => {
    if (!account) return undefined;
    void navigator.storage?.persist?.(); // asks the browser not to clear unsent work by itself
    return sync.start(account);
  }, [account]);

  async function signOut() {
    setError('');
    try {
      await send('/auth/logout');
      setMe(null);
      void navigate('/', { replace: true });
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

  if (me.versions.length === 0) {
    return (
      <>
        <Join key={me.waiting.join()} waiting={me.waiting} onChange={reload} />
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

  const home = `/v/${me.versions[0]!.id}`; // open versions come first
  return (
    <Routes>
      <Route path="/v/:versionId/*" element={<VersionApp me={me} />} />
      <Route path="/account" element={<Account me={me} error={error} onSignOut={() => void signOut()} />} />
      <Route
        path="/join"
        element={
          <Join
            waiting={me.waiting}
            onChange={() => void load().then(() => navigate('/account'))}
            onBack={() => void navigate('/account')}
          />
        }
      />
      <Route path="*" element={<Navigate to={home} replace />} />
    </Routes>
  );
}
