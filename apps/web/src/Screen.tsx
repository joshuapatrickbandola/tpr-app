import type { ReactNode } from 'react';
import { Link } from 'react-router';

interface Props {
  title: string;
  sub?: ReactNode;
  /** Goes under the title, inside the header, such as the large counts. */
  top?: ReactNode;
  children: ReactNode;
}

export function Screen({ title, sub, top, children }: Props) {
  return (
    <>
      <header className="bar">
        <div className="bar-row">
          <h1>{title}</h1>
          <Link to="/account" className="small-link">
            Account
          </Link>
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
