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

/** A large number under the title. */
export function Count({ n, label, tone }: { n: number; label: string; tone: 'red' | 'yellow' }) {
  return (
    <p className={`count ${n > 0 ? tone : 'zero'}`}>
      <b>{n}</b> {label}
    </p>
  );
}
