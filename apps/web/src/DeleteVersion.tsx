import { deletedSchema, deletingSchema, type Deleting } from '@tpr/shared';
import { useState } from 'react';
import { messageOf, post } from './api';
import { longDate } from './labels';
import { Loading, Screen } from './Screen';
import { useLoad } from './useLoad';

/** Deletes a closed version for good. Typing its name first makes the wrong one hard to delete. */
export function DeleteVersion({ versionId, name }: { versionId: number; name: string }) {
  const base = `/v/${versionId}`;
  const { data, error, retry } = useLoad(`${base}/deleting`, deletingSchema, false);
  return (
    <Screen title="Delete this version" sub={name} back={`${base}/version`}>
      {data ? <Check base={base} name={name} data={data} /> : <Loading error={error} onRetry={retry} />}
    </Screen>
  );
}

function Check({ base, name, data }: { base: string; name: string; data: Deleting }) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [filesLeft, setFilesLeft] = useState(0);
  const { closedOn, reports, comments, tuteesGone, tuteesStay } = data;

  async function remove() {
    setBusy(true);
    setProblem('');
    try {
      const result = await post(`${base}/delete`, {}, deletedSchema);
      if (result.filesLeft > 0) setFilesLeft(result.filesLeft);
      else window.location.assign('/'); // starts over, because this person's versions change
    } catch (failure) {
      setProblem(messageOf(failure));
      setBusy(false);
    }
  }

  if (filesLeft > 0) {
    return (
      <>
        <p role="status">
          {name} is deleted, but {filesLeft === 1 ? '1 stored photo or PDF' : `${filesLeft} stored photos or PDFs`} couldn't be. No one can open{' '}
          {filesLeft === 1 ? 'it' : 'them'} in the app. Tell the person who looks after the Cloudflare account.
        </p>
        <a href="/" className="button">
          Continue
        </a>
      </>
    );
  }
  return (
    <>
      {closedOn && <p>Closed on {longDate(closedOn)}. Delete it only when Gabay no longer needs its records.</p>}
      <section>
        <h2>What will be deleted</h2>
        <ul className="list">
          <Row label="Reports" about="With their attendance, tiers and groups" count={reports} />
          <Row label="Comments and module feedback" count={comments} />
          <Row label="Tutees" about="They are in no other version. Their profile, health note, private details and photo go too." count={tuteesGone} />
        </ul>
        <p className="mute">Its sessions, modules and PDFs go too, except PDFs that another version uses.</p>
      </section>
      <section>
        <h2>What stays</h2>
        <p>
          {tuteesStay > 0 && `${tuteesStay === 1 ? '1 tutee is' : `${tuteesStay} tutees are`} also in another version, so their profile stays. `}
          Volunteers keep their name and email, so they can join again. If they are in no other version, their contact details are deleted.
        </p>
      </section>
      <div className="callout">
        <b>This can't be undone</b>
        <span>Reports still waiting on someone's phone for this version can't be sent afterwards.</span>
      </div>
      <label>
        Type {name} to confirm
        <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} />
      </label>
      <p role="alert" className="error" hidden={!problem}>
        {problem}
      </p>
      <button type="button" disabled={busy || typed.trim().toLowerCase() !== name.toLowerCase()} onClick={() => void remove()}>
        {busy ? 'Deleting' : 'Delete for good'}
      </button>
    </>
  );
}

function Row({ label, about, count }: { label: string; about?: string; count: number }) {
  return (
    <li className="report-row">
      <span className="grow">
        {label}
        {about && <span className="row-sub">{about}</span>}
      </span>
      <span className="status">{count}</span>
    </li>
  );
}
