import type { ReactNode } from 'react';
import { Link } from 'react-router';

interface Props {
  title: string;
  /** Where the back arrow goes. Screens with a tab have none. */
  back?: string;
  sub?: ReactNode;
  /** Goes under the title, inside the header, such as the large counts. */
  top?: ReactNode;
  children: ReactNode;
}

export function Screen({ title, back, sub, top, children }: Props) {
  return (
    <>
      <header className="bar">
        <div className="bar-row">
          {back && <Link to={back} className="back" aria-label="Back" />}
          <h1>{title}</h1>
          {!back && (
            <Link to="/account" className="small-link">
              Account
            </Link>
          )}
        </div>
        {sub && <div className="sub">{sub}</div>}
        {top}
      </header>
      <main className="content">{children}</main>
    </>
  );
}

/** Shown while a screen loads, or when it couldn't. */
export function Loading({ error, onRetry }: { error: string | undefined; onRetry: () => void }) {
  if (!error) return <p role="status">Loading.</p>;
  return (
    <>
      <p role="alert" className="error">
        {error}
      </p>
      <button type="button" onClick={onRetry}>
        Try again
      </button>
    </>
  );
}

/** Shown over a copy kept on this device. */
export function SavedCopy() {
  return (
    <p role="status" className="mute">
      This is the copy saved on this device. Connect to the internet to see or make changes.
    </p>
  );
}

/** A large number under the title. */
export function Count({ n, label, tone }: { n: number; label: string; tone: 'red' | 'yellow' }) {
  return (
    <p className={`count ${n > 0 ? tone : 'zero'}`}>
      <b>{n}</b> {label}
    </p>
  );
}

/** A row of choices where one is always on. */
export function Seg<T extends string | number>(props: { label: string; options: readonly (readonly [T, string])[]; value: T; onChange: (value: T) => void }) {
  const { label, options, value, onChange } = props;
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([option, text]) => (
        <button key={option} type="button" aria-pressed={value === option} onClick={() => onChange(option)}>
          {text}
        </button>
      ))}
    </div>
  );
}
