import { formatJoinCode, versionListSchema, versionPageSchema } from '@tpr/shared';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { encode } from 'uqr';
import { messageOf, send } from './api';
import { longDate } from './labels';
import { Loading, Screen } from './Screen';
import { useLoad } from './useLoad';

const STATUS = { draft: ['Draft', 'warn'], open: ['Open', 'ok'], closed: ['Closed', ''] } as const;

/** S16 */
export function Versions({ back, canCreate }: { back: string; canCreate: boolean }) {
  const { data, error, retry } = useLoad('/versions', versionListSchema, false);
  return (
    <Screen title="Versions" sub="One for each term" back={back}>
      {canCreate && (
        <Link to="new" className="button">
          Create a version
        </Link>
      )}
      {!data ? (
        <Loading error={error} onRetry={retry} />
      ) : (
        <ul className="list">
          {data.map((v) => (
            <li key={v.id}>
              <Link to={`/v/${v.id}/version`} className="report-row">
                <span className="grow">
                  {v.name}
                  <span className="row-sub">
                    {longDate(v.startsOn)} to {longDate(v.endsOn)}
                  </span>
                </span>
                <span className={`status ${STATUS[v.status][1]}`}>{STATUS[v.status][0]}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <p className="mute">Closed versions stay readable for the ERDA deputy, until one deletes them. Nothing in them can be changed.</p>
    </Screen>
  );
}

/** S18 */
export function VersionPage({
  versionId,
  canManageCode,
  canManage,
  canDelete,
}: {
  versionId: number;
  canManageCode: boolean;
  canManage: boolean;
  canDelete: boolean;
}) {
  const [changes, setChanges] = useState(0);
  const { data, error, retry } = useLoad(`/v/${versionId}/version`, versionPageSchema, false, { refresh: changes });
  const base = `/v/${versionId}`;
  if (!data) {
    return (
      <Screen title="Version" back={`${base}/versions`}>
        <Loading error={error} onRetry={retry} />
      </Screen>
    );
  }
  const { status, requests, modules, deputies, people, tutees, needTiers, needGroups } = data;
  return (
    <Screen title={data.name} sub={`${longDate(data.startsOn)} to ${longDate(data.endsOn)}`} back={`${base}/versions`}>
      {status === 'closed' && (
        <>
          <p>This version is closed and can only be read.</p>
          <Link to={`${base}/tutees`} className="button">
            Look inside
          </Link>
        </>
      )}
      {status === 'draft' && (
        <>
          <p>This version is a draft. Only its ERDA, and the ERDA deputy who made it, can enter.</p>
          <Link to={`${base}/tutees`} className="button">
            Set up people
          </Link>
          {canManage && <Draft base={base} name={data.name} onList={data.onList} />}
        </>
      )}
      {status === 'open' && canManageCode && <JoinCode code={data.code ?? null} path={`${base}/code`} onChange={() => setChanges((n) => n + 1)} />}
      {requests > 0 && status === 'open' && (
        <ul className="list">
          <li>
            <Link to={`${base}/tutees/volunteers`} className="report-row">
              <span className="grow">{requests} asking to join</span>
              <span className="status bad">Decide</span>
            </Link>
          </li>
        </ul>
      )}
      <section>
        <h2>Setup</h2>
        <ul className="list">
          <Check label="Modules" done={modules > 0} about={`${modules} modules`} />
          <Check label="Deputies" done={deputies === 3} about={`${deputies} of 3 divisions have one`} />
          <Check label="Tutors and pools" done={people > 0} about={people === 1 ? '1 person' : `${people} people`} />
          <Check label="Tutees" done={tutees > 0} about={tutees === 1 ? '1 tutee' : `${tutees} tutees`} />
          <Check label="Tiers" done={tutees > 0 && needTiers === 0} about={needTiers > 0 ? `${needTiers} without one in both subjects` : 'Needed before the first session'} />
          <Check label="Groups" done={tutees > 0 && needGroups === 0} about={needGroups > 0 ? `${needGroups} without one in both subjects` : 'Needed before the first session'} />
        </ul>
      </section>
      {status === 'open' && canManage && (
        <Link to={`${base}/version/close`} className="button alt">
          Close this version
        </Link>
      )}
      {status === 'closed' && canDelete && (
        <Link to={`${base}/version/delete`} className="button alt">
          Delete this version
        </Link>
      )}
    </Screen>
  );
}

/** Opening and deleting a draft. Both ask first, and both start the app over because the person's versions change. */
function Draft({ base, name, onList }: { base: string; name: string; onList: boolean }) {
  const [asking, setAsking] = useState<'open' | 'delete'>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  async function go(work: () => Promise<unknown>, next: string) {
    setBusy(true);
    setProblem('');
    try {
      await work();
      window.location.assign(next);
    } catch (failure) {
      setProblem(messageOf(failure));
      setBusy(false);
    }
  }
  const stop = () => {
    setAsking(undefined);
    setProblem('');
  };

  return (
    <section className="stack">
      {asking ? (
        <div className="callout">
          <b>{asking === 'open' ? `Open ${name}?` : `Delete ${name}?`}</b>
          <span>
            {asking === 'delete'
              ? "This can't be undone. The draft's modules, people list, tiers and groups are deleted. Tutees' profiles and other versions stay."
              : `This turns on its code so people can join. It can't go back to a draft.${onList ? '' : " You aren't on its list as ERDA, so you can't enter it once it opens. Its own ERDA takes over and shares the code."}`}
          </span>
          <div className="actions">
            <button
              type="button"
              className="plain"
              disabled={busy}
              onClick={() =>
                void (asking === 'open'
                  ? go(() => send(`${base}/open`, {}, 'POST'), onList ? `${base}/version` : '/')
                  : go(() => send(`${base}/draft`, {}, 'DELETE'), '/'))
              }
            >
              {asking === 'open' ? 'Open it' : 'Delete it'}
            </button>
            <button type="button" className="plain" disabled={busy} onClick={stop}>
              Not now
            </button>
          </div>
        </div>
      ) : (
        <div className="actions">
          <button type="button" className="plain" onClick={() => setAsking('open')}>
            Open to users
          </button>
          <button type="button" className="plain" onClick={() => setAsking('delete')}>
            Delete this draft
          </button>
        </div>
      )}
      <p role="alert" className="error" hidden={!problem}>
        {problem}
      </p>
    </section>
  );
}

function Check({ label, done, about }: { label: string; done: boolean; about: string }) {
  return (
    <li className="report-row">
      <span className="grow">
        {label}
        <span className="row-sub">{done && about.startsWith('Needed') ? 'Every tutee has both' : about}</span>
      </span>
      <span className={`status ${done ? 'ok' : 'warn'}`}>{done ? 'Done' : 'To do'}</span>
    </li>
  );
}

function JoinCode({ code, path, onChange }: { code: string | null; path: string; onChange: () => void }) {
  const [asking, setAsking] = useState<'new' | 'off'>();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string }>();
  const shown = code && formatJoinCode(code);
  const link = `${window.location.origin}/join/${shown}`;

  async function change(method: 'POST' | 'DELETE', text: string) {
    setBusy(true);
    setResult(undefined);
    try {
      await send(path, {}, method);
      setAsking(undefined);
      setResult({ ok: true, text });
      onChange();
    } catch (failure) {
      setResult({ ok: false, text: messageOf(failure) });
    }
    setBusy(false);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setResult({ ok: true, text: 'Link copied.' });
    } catch {
      setResult({ ok: false, text: `Copying is blocked here. The link is ${link}` });
    }
  }

  const note = (
    <p role={result?.ok === false ? 'alert' : 'status'} className={result?.ok === false ? 'error typed' : 'saved'} hidden={!result}>
      {result?.text}
    </p>
  );
  if (!shown) {
    return (
      <section className="stack">
        <p>The code is off, so no one new can join. People who already joined still have access.</p>
        <button type="button" disabled={busy} onClick={() => void change('POST', 'The code is on.')}>
          Turn on with a new code
        </button>
        {note}
      </section>
    );
  }
  return (
    <section className="stack">
      <div className="join-code">
        <Qr text={link} label={`QR code for ${shown}`} />
        <b>{shown}</b>
        <span className="mute">Scan it, or type the code in the app</span>
      </div>
      <button type="button" className="alt" onClick={() => void copy()}>
        Copy the link
      </button>
      {note}
      <p className="mute">
        The code only opens the door to this version. People still sign in, and only those on your list get in. Anyone else needs your
        approval.
      </p>
      {asking ? (
        <div className="callout">
          <b>{asking === 'new' ? 'Replace this code?' : 'Turn this code off?'}</b>
          <span>
            {asking === 'new' ? 'Printed or shared copies of the old code stop working.' : 'No one new can join until you turn it on again with a new code.'} People
            who already joined keep their access.
          </span>
          <div className="actions">
            <button
              type="button"
              className="plain"
              disabled={busy}
              onClick={() => void (asking === 'new' ? change('POST', 'New code ready. The old one no longer works.') : change('DELETE', 'The code is off.'))}
            >
              {asking === 'new' ? 'Replace it' : 'Turn it off'}
            </button>
            <button type="button" className="plain" disabled={busy} onClick={() => setAsking(undefined)}>
              Keep it
            </button>
          </div>
        </div>
      ) : (
        <div className="actions">
          <button type="button" className="plain" onClick={() => setAsking('new')}>
            Get a new code
          </button>
          <button type="button" className="plain" onClick={() => setAsking('off')}>
            Turn the code off
          </button>
        </div>
      )}
    </section>
  );
}

function Qr({ text, label }: { text: string; label: string }) {
  const { data, size } = useMemo(() => encode(text, { ecc: 'M', border: 4 }), [text]); // cameras need the white edge
  const path = data.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : []))).join('');
  return (
    <svg className="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <path d={`M0 0h${size}v${size}h-${size}z`} fill="#ffffff" />
      <path d={path} fill="#000000" />
    </svg>
  );
}
