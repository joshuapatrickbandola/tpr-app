import { ASKED_ROLES, joinResultSchema, type AskedRole, type JoinResult } from '@tpr/shared';
import { useState, type FormEvent } from 'react';
import { messageOf, post } from './api';

const ROLE_LABELS: Record<AskedRole, string> = { tutor: 'Tutor', pool: 'Pool', deputy: 'Deputy' };

interface Props {
  waiting: string[];
  /** From a scanned link, with what it opens. */
  linkCode?: string | undefined;
  invitation?: { name?: string; error?: string } | undefined;
  /** Called when the person entered a version or sent a request. */
  onChange: () => void;
  onBack?: (() => void) | undefined;
}

export function Join({ waiting, linkCode, invitation, onChange, onBack }: Props) {
  const [code, setCode] = useState(linkCode ?? '');
  const [unlisted, setUnlisted] = useState(''); // the version they aren't on the list for
  const [role, setRole] = useState<AskedRole>('tutor');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run(action: () => Promise<JoinResult>, whenUnlisted: (versionName: string) => void) {
    setBusy(true);
    setError('');
    try {
      const { result, versionName } = await action();
      if (result === 'in') onChange();
      else whenUnlisted(versionName);
    } catch (problem) {
      setError(messageOf(problem));
    } finally {
      setBusy(false);
    }
  }

  function check(event: FormEvent) {
    event.preventDefault();
    void run(() => post('/join', { code }, joinResultSchema), setUnlisted);
  }

  function ask() {
    void run(() => post('/join/requests', { code, role }, joinResultSchema), () => setSent(true));
  }

  if (sent) {
    return (
      <main>
        <Title sub={unlisted}>Request sent</Title>
        <p role="status">ERDA needs to approve you. Until then, you can't see any tutees or reports.</p>
        <button type="button" onClick={onChange}>
          Done
        </button>
      </main>
    );
  }

  if (unlisted) {
    return (
      <main>
        <Title sub="You're not on the list yet">{unlisted}</Title>
        <fieldset>
          <legend>Ask to join as</legend>
          <div className="chips">
            {ASKED_ROLES.map((option) => (
              <button key={option} type="button" className="chip" aria-pressed={role === option} onClick={() => setRole(option)}>
                {ROLE_LABELS[option]}
              </button>
            ))}
          </div>
        </fieldset>
        <Problem text={error} />
        <button type="button" disabled={busy} onClick={ask}>
          Ask to join
        </button>
        <button type="button" className="plain" onClick={() => setUnlisted('')}>
          Use a different code
        </button>
      </main>
    );
  }

  return (
    <main>
      <Title sub={invitation?.name ? 'Tap Continue to enter' : 'Use the code from your ERDA'}>{invitation?.name ? `Join ${invitation.name}` : 'Join a version'}</Title>
      {waiting.length > 0 && <p role="status">Waiting for ERDA to approve you for {waiting.join(', ')}.</p>}
      <form onSubmit={check}>
        <label>
          Version code
          <input
            value={code}
            onChange={(event) => setCode(event.target.value)}
            placeholder="7K4M-92QX"
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            maxLength={40}
            required
          />
        </label>
        <Problem text={error || (invitation?.error ?? '')} />
        <button type="submit" disabled={busy}>
          Continue
        </button>
      </form>
      {onBack && (
        <button type="button" className="plain" onClick={onBack}>
          Back to the app
        </button>
      )}
    </main>
  );
}

function Title({ children, sub }: { children: string; sub: string }) {
  return (
    <header>
      <h1>{children}</h1>
      <p className="sub">{sub}</p>
    </header>
  );
}

function Problem({ text }: { text: string }) {
  return (
    <p role="alert" className="error">
      {text}
    </p>
  );
}
