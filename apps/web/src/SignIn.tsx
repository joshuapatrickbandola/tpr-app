import { apiErrorSchema, signedInSchema, signInStartSchema, type SignedIn } from '@tpr/shared';
import { useEffect, useRef, useState } from 'react';
import { loadGoogle } from './google';

const OFFLINE = "Couldn't connect. Check your internet and try again.";

async function readError(res: Response): Promise<string> {
  const body = apiErrorSchema.safeParse(await res.json().catch(() => null));
  return body.success ? body.data.error : OFFLINE;
}

export function SignIn() {
  const button = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [domain, setDomain] = useState('');
  const [error, setError] = useState('');
  const [failed, setFailed] = useState(false); // the button could not be shown
  const [person, setPerson] = useState<SignedIn>();

  // Each attempt needs a new nonce, so it asks the server to start again.
  useEffect(() => {
    let current = true;

    async function submit(credential: string) {
      try {
        const res = await fetch('/auth/google', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ credential }),
        });
        if (!current) return;
        if (res.ok) {
          setError('');
          setPerson(signedInSchema.parse(await res.json()));
          return;
        }
        setError(await readError(res));
      } catch {
        setError(OFFLINE);
      }
      setAttempt((n) => n + 1);
    }

    async function showButton() {
      try {
        const res = await fetch('/auth/google/start');
        if (!res.ok) {
          setError(await readError(res));
          setFailed(true);
          return;
        }
        const start = signInStartSchema.parse(await res.json());
        const google = await loadGoogle();
        if (!current || !button.current) return;
        setDomain(start.allowedDomain);
        google.initialize({
          client_id: start.clientId,
          nonce: start.nonce,
          callback: ({ credential }) => void submit(credential),
        });
        button.current.replaceChildren();
        google.renderButton(button.current, { theme: 'outline', size: 'large', text: 'signin_with', width: '300' });
      } catch {
        if (!current) return;
        setError(OFFLINE);
        setFailed(true);
      }
    }

    void showButton();
    return () => {
      current = false;
    };
  }, [attempt]);

  function again() {
    setPerson(undefined);
    setError('');
    setFailed(false);
    setAttempt((n) => n + 1);
  }

  if (person) {
    return (
      <main>
        <h1>Sign-in works</h1>
        <p role="status">
          Google confirmed <b>{person.name || 'this account'}</b>, {person.email}.
        </p>
        <p className="mute">This is only a test. Nothing was saved, and you are not signed in to anything yet.</p>
        <button type="button" onClick={again}>
          Try another account
        </button>
      </main>
    );
  }

  return (
    <main>
      <h1>Sign in</h1>
      <p>{domain ? `Use your @${domain} account.` : 'Loading Google sign-in.'}</p>
      <div ref={button} className="google" hidden={failed} />
      <p role="alert" className="error">
        {error}
      </p>
      {failed && (
        <button type="button" onClick={again}>
          Try again
        </button>
      )}
    </main>
  );
}
