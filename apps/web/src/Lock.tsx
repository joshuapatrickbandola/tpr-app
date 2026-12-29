import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { checkLock, checkPin, hasPin, noteUse, pinProblem, setPin, triesLeft, unlock } from './pin';

const USES = ['pointerdown', 'keydown', 'wheel', 'scroll'] as const;

interface Props {
  account: string;
  /** Signs out so they can sign in with Google again. `forgot` also clears the PIN. */
  onSignOut: (forgot: boolean) => void;
  error: string;
  children: ReactNode;
}

/**
 * Covers the app when it has been unused for a while. The screen underneath stays as it was, so nothing half-typed is lost,
 * and waiting work keeps sending. When the app starts locked, nothing underneath is loaded until it opens.
 */
export function Lock({ account, onSignOut, error, children }: Props) {
  const [needsPin, setNeedsPin] = useState(() => !hasPin(account));
  const [locked, setLocked] = useState(() => !needsPin && checkLock());
  const [opened, setOpened] = useState(!needsPin && !locked);
  const scroll = useRef(0);

  useEffect(() => {
    if (needsPin) return undefined;
    const look = () => {
      if (!checkLock()) return setLocked(false); // another tab may have opened it
      setLocked((was) => {
        if (!was) scroll.current = window.scrollY;
        return true;
      });
    };
    let last = 0;
    const use = () => {
      if (Date.now() - last < 1000) return;
      last = Date.now();
      noteUse();
      look();
    };
    const timer = setInterval(look, 5000);
    for (const name of USES) window.addEventListener(name, use, { capture: true, passive: true });
    document.addEventListener('visibilitychange', look);
    window.addEventListener('storage', look);
    look();
    return () => {
      clearInterval(timer);
      for (const name of USES) window.removeEventListener(name, use, { capture: true });
      document.removeEventListener('visibilitychange', look);
      window.removeEventListener('storage', look);
    };
  }, [needsPin]);

  useLayoutEffect(() => {
    if (needsPin || locked) return;
    setOpened(true);
    window.scrollTo(0, scroll.current);
  }, [needsPin, locked]);

  function open() {
    unlock();
    setNeedsPin(false);
    setLocked(false);
  }

  const covered = needsPin || locked;
  return (
    <>
      {needsPin && <FirstPin account={account} error={error} onSet={open} onSignOut={() => onSignOut(false)} />}
      {locked && !needsPin && <Locked account={account} error={error} onOpen={open} onForgot={() => onSignOut(true)} />}
      {opened && <div style={{ display: covered ? 'none' : 'contents' }}>{children}</div>}
    </>
  );
}

function PinField({ label, value, onChange, autoFocus }: { label: string; value: string; onChange: (pin: string) => void; autoFocus?: boolean }) {
  return (
    <label>
      {label}
      <input
        type="password"
        inputMode="numeric"
        autoComplete="off"
        className="pin"
        maxLength={4}
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))}
      />
    </label>
  );
}

function Locked({ account, error, onOpen, onForgot }: { account: string; error: string; onOpen: () => void; onForgot: () => void }) {
  const [pin, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const left = triesLeft(account);

  async function check(typed: string) {
    setBusy(true);
    const right = await checkPin(account, typed);
    setBusy(false);
    if (right) return onOpen();
    setTyped('');
    const now = triesLeft(account);
    setProblem(now === 0 ? '' : `Wrong PIN. ${now} ${now === 1 ? 'try' : 'tries'} left.`);
  }

  return (
    <main>
      <img src="/favicon.png" alt="" className="logo" width="48" height="48" />
      <h1>Locked</h1>
      {left === 0 ? (
        <p>Too many wrong PINs. Sign in with Google again to open the app.</p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (pin.length === 4 && !busy) void check(pin);
          }}
        >
          <PinField
            label="Your PIN"
            value={pin}
            autoFocus
            onChange={(typed) => {
              if (busy) return;
              setTyped(typed);
              setProblem('');
              if (typed.length === 4) void check(typed);
            }}
          />
          <p role="alert" className="error" hidden={!problem}>
            {problem}
          </p>
        </form>
      )}
      <p className="mute">
        {left > 0 && 'Forgot your PIN? '}Signing in again needs internet. Anything waiting to send stays on this device.
      </p>
      <button type="button" className="alt" onClick={onForgot}>
        Sign in with Google again
      </button>
      <p role="alert" className="error">
        {error}
      </p>
      <p className="mute">{account}</p>
    </main>
  );
}

function FirstPin({ account, error, onSet, onSignOut }: { account: string; error: string; onSet: () => void; onSignOut: () => void }) {
  return (
    <main>
      <img src="/favicon.png" alt="" className="logo" width="48" height="48" />
      <h1>Set a PIN</h1>
      <p>The app locks after 5 minutes unused. Your PIN opens it again on this device, even without internet.</p>
      <NewPin account={account} onSet={onSet} />
      <p className="mute">{account}</p>
      <button type="button" className="plain" onClick={onSignOut}>
        Sign out
      </button>
      <p role="alert" className="error">
        {error}
      </p>
    </main>
  );
}

function NewPin({ account, onSet, onCancel }: { account: string; onSet: () => void; onCancel?: () => void }) {
  const [pin, setTyped] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  async function save(event: FormEvent) {
    event.preventDefault();
    const wrong = pinProblem(pin, again);
    if (wrong) return setProblem(wrong);
    setBusy(true);
    try {
      await setPin(account, pin);
      onSet();
    } catch {
      setProblem("This device couldn't save the PIN. Free up some storage, then try again.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void save(e)}>
      <PinField label="New 4-digit PIN" value={pin} onChange={setTyped} autoFocus />
      <PinField label="Type it again" value={again} onChange={setAgain} />
      <p role="alert" className="error" hidden={!problem}>
        {problem}
      </p>
      <button type="submit" disabled={busy}>
        Save PIN
      </button>
      {onCancel && (
        <button type="button" className="alt" onClick={onCancel}>
          Cancel
        </button>
      )}
    </form>
  );
}

/** On the Account page. Asks for the old PIN first, in case the phone was left open. */
export function ChangePin({ account }: { account: string }) {
  const [step, setStep] = useState<'closed' | 'old' | 'new' | 'done'>('closed');
  const [old, setOld] = useState('');
  const [problem, setProblem] = useState('');

  async function check(event: FormEvent) {
    event.preventDefault();
    const right = await checkPin(account, old);
    setOld('');
    const left = triesLeft(account);
    setProblem(right ? '' : left > 0 ? `Wrong PIN. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Too many wrong PINs. When the app locks, sign in with Google to set a new one.');
    if (right) setStep('new');
  }

  if (step === 'new') return <NewPin account={account} onSet={() => setStep('done')} onCancel={() => setStep('closed')} />;
  if (step === 'old') {
    return (
      <form onSubmit={(e) => void check(e)}>
        <PinField label="Your current PIN" value={old} onChange={setOld} autoFocus />
        <p role="alert" className="error" hidden={!problem}>
          {problem}
        </p>
        <button type="submit">Continue</button>
        <button type="button" className="alt" onClick={() => setStep('closed')}>
          Cancel
        </button>
      </form>
    );
  }
  return (
    <>
      <p role="status" className="saved" hidden={step !== 'done'}>
        PIN changed.
      </p>
      <button type="button" className="plain" onClick={() => setStep('old')}>
        Change your PIN
      </button>
    </>
  );
}
