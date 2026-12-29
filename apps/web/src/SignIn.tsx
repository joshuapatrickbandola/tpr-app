import { signInStartSchema } from '@tpr/shared';
import { useEffect, useRef, useState } from 'react';
import { ApiError, get, messageOf, send } from './api';
import { loadGoogle } from './google';

interface Props {
  /** For someone who opened a joining link: the version's name, or why the link doesn't work. */
  invitation?: { name?: string; error?: string } | undefined;
  onSignedIn: () => void;
}

export function SignIn({ invitation, onSignedIn }: Props) {
  const button = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [domain, setDomain] = useState('');
  const [error, setError] = useState('');
  const [failed, setFailed] = useState(false); // the button could not be shown

  // Each attempt needs a new nonce, so it asks the server to start again.
  useEffect(() => {
    let current = true;

    async function submit(credential: string) {
      try {
        await send('/auth/google', { credential });
        if (current) onSignedIn();
      } catch (problem) {
        if (!current) return;
        setError(messageOf(problem));
        setAttempt((n) => n + 1);
      }
    }

    async function showButton() {
      try {
        const start = await get('/auth/google/start', signInStartSchema);
        const google = await loadGoogle().catch(() => {
          throw new ApiError("Couldn't load Google sign-in. Check your internet and try again.");
        });
        if (!current || !button.current) return;
        setDomain(start.allowedDomain);
        google.initialize({
          client_id: start.clientId,
          nonce: start.nonce,
          callback: ({ credential }) => void submit(credential),
        });
        button.current.replaceChildren();
        google.renderButton(button.current, { theme: 'outline', size: 'large', text: 'signin_with', width: '300' });
      } catch (problem) {
        if (!current) return;
        setError(messageOf(problem));
        setFailed(true);
      }
    }

    void showButton();
    return () => {
      current = false;
    };
  }, [attempt, onSignedIn]);

  function again() {
    setError('');
    setFailed(false);
    setAttempt((n) => n + 1);
  }

  return (
    <main>
      <img src="/favicon.png" alt="" className="logo" width="48" height="48" />
      <h1>{invitation?.name ? `Join ${invitation.name}` : 'Sign in'}</h1>
      {invitation?.error && (
        <p role="alert" className="error">
          {invitation.error}
        </p>
      )}
      <p>{domain ? `${invitation?.name ? 'Sign in first. ' : ''}Use your @${domain} account.` : failed ? '' : 'Loading Google sign-in.'}</p>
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
