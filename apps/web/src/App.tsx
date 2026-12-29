import { invitationSchema, meSchema, type Me } from '@tpr/shared';
import { useCallback, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router';
import { Account } from './Account';
import { ApiError, connection, messageOf, post, send } from './api';
import { clearCopies, keepOnly, load as loadSaved, ME } from './cache';
import { Join } from './Join';
import { Lock } from './Lock';
import { forgetPin, unlock } from './pin';
import { SignIn } from './SignIn';
import { SignOut } from './SignOut';
import { sync } from './sync';
import { VersionApp } from './VersionApp';

/** What a joining link opens, for `/join/7K4M-92QX`. */
function useInvitation() {
  const linkCode = /^\/join\/([A-Za-z0-9-]{1,40})$/.exec(useLocation().pathname)?.[1];
  const [answer, setAnswer] = useState<{ linkCode: string; name?: string; error?: string }>();
  useEffect(() => {
    if (!linkCode) return undefined;
    let current = true;
    post('/join/invitation', { code: linkCode }, invitationSchema).then(
      ({ versionName }) => current && setAnswer({ linkCode, name: versionName }),
      (problem) => current && setAnswer({ linkCode, error: messageOf(problem) }),
    );
    return () => {
      current = false;
    };
  }, [linkCode]);
  return { linkCode, invitation: linkCode && answer?.linkCode === linkCode ? answer : undefined };
}

export function App() {
  const navigate = useNavigate();
  const { linkCode, invitation } = useInvitation();
  const [me, setMe] = useState<Me | null>(); // undefined while loading, null when signed out
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    await loadSaved(ME, meSchema, false, (answer) => {
      if ('data' in answer) {
        setMe(answer.data);
        if (!answer.saved) void keepOnly(answer.data.email, answer.data.versions.map((v) => v.id));
      } else if (answer.error instanceof ApiError && answer.error.status === 401) {
        void clearCopies();
        setMe(null);
      } else {
        setError(messageOf(answer.error));
      }
    });
  }, []);
  const reload = useCallback(() => void load(), [load]);
  useEffect(reload, [reload]);
  useEffect(() => {
    const again = () => document.visibilityState === 'visible' && connection.isOffline() && reload();
    window.addEventListener('online', again);
    document.addEventListener('visibilitychange', again);
    return () => {
      window.removeEventListener('online', again);
      document.removeEventListener('visibilitychange', again);
    };
  }, [reload]);

  const account = me?.email;
  useEffect(() => {
    if (!account) return undefined;
    void navigator.storage?.persist?.(); // asks the browser not to clear unsent work by itself
    return sync.start(account);
  }, [account]);

  const signedIn = useCallback(() => {
    unlock();
    reload();
  }, [reload]);

  /** `forgot` clears the PIN, but only once they are signed out. Otherwise anyone holding the phone could set a new one. */
  async function signOut(forgot = false) {
    setError('');
    try {
      await send('/auth/logout');
      if (forgot && account) forgetPin(account);
      await clearCopies();
      setMe(null);
      void navigate('/', { replace: true });
    } catch (problem) {
      setError(messageOf(problem));
    }
  }

  if (me === null) return <SignIn invitation={invitation} onSignedIn={signedIn} />;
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
      <Lock key={me.email} account={me.email} onSignOut={(forgot) => void signOut(forgot)} error={error}>
        <Join
          key={me.waiting.join()}
          waiting={me.waiting}
          linkCode={linkCode}
          invitation={invitation}
          onChange={() => void load().then(() => navigate('/', { replace: true }))}
        />
        <footer>
          <p role="alert" className="error">
            {error}
          </p>
          <span className="mute">{me.email}</span>
          <SignOut account={me.email} onSignOut={() => void signOut()} />
        </footer>
      </Lock>
    );
  }

  const home = `/v/${me.versions[0]!.id}`; // open versions come first
  return (
    <Lock key={me.email} account={me.email} onSignOut={(forgot) => void signOut(forgot)} error={error}>
      <Routes>
        <Route path="/v/:versionId/*" element={<VersionApp me={me} />} />
        <Route path="/account" element={<Account me={me} error={error} onSignOut={() => void signOut()} />} />
        <Route
          path="/join/:code?"
          element={
            <Join
              waiting={me.waiting}
              linkCode={linkCode}
              invitation={invitation}
              onChange={() => void load().then(() => navigate('/account'))}
              onBack={() => void navigate('/account')}
            />
          }
        />
        <Route path="*" element={<Navigate to={home} replace />} />
      </Routes>
    </Lock>
  );
}
