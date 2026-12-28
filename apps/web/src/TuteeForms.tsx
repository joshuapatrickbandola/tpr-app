import {
  addedTuteeSchema,
  addTuteeSchema,
  privateDetailsSchema,
  tiersFor,
  tuteeDetailsSchema,
  tuteeProfileSchema,
  type Subject,
  type Tier,
  type TuteePrivate,
  type TuteeProfile,
} from '@tpr/shared';
import { useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router';
import { messageOf, post, send } from './api';
import { SUBJECTS, TIERS } from './labels';
import { Loading, Screen } from './Screen';
import { useLoad } from './useLoad';

interface Typed {
  firstName: string;
  lastName: string;
  grade: number | null;
  birthDate: string;
  assignmentsAllowed: boolean;
  healthNote: string;
}
interface TypedPrivate {
  parentName: string;
  parentContact: string;
  address: string;
  preferredHospital: string;
}
const EMPTY: Typed = { firstName: '', lastName: '', grade: null, birthDate: '', assignmentsAllowed: true, healthNote: '' };
const EMPTY_PRIVATE: TypedPrivate = { parentName: '', parentContact: '', address: '', preferredHospital: '' };

/** An empty date box gives '', which isn't a date. */
const detailsOf = (typed: Typed) => ({ ...typed, birthDate: typed.birthDate || null });

function DetailFields({ typed, onChange }: { typed: Typed; onChange: (typed: Typed) => void }) {
  return (
    <>
      <label>
        First name
        <input value={typed.firstName} onChange={(e) => onChange({ ...typed, firstName: e.target.value })} autoComplete="off" maxLength={60} required />
      </label>
      <label>
        Last name
        <input value={typed.lastName} onChange={(e) => onChange({ ...typed, lastName: e.target.value })} autoComplete="off" maxLength={60} required />
      </label>
      <fieldset>
        <legend>Grade</legend>
        <div className="two">
          {[5, 6].map((grade) => (
            <button key={grade} type="button" className="chip square" aria-pressed={typed.grade === grade} onClick={() => onChange({ ...typed, grade })}>
              Grade {grade}
            </button>
          ))}
        </div>
      </fieldset>
      <label>
        <span>
          Birthday <small>Optional. The app shows only their age.</small>
        </span>
        <input type="date" value={typed.birthDate} onChange={(e) => onChange({ ...typed, birthDate: e.target.value })} />
      </label>
      <label>
        <span>
          Health note <small>Optional. Their tutors can read this.</small>
        </span>
        <textarea value={typed.healthNote} onChange={(e) => onChange({ ...typed, healthNote: e.target.value })} maxLength={1000} />
      </label>
      <label className="tick">
        <input type="checkbox" checked={typed.assignmentsAllowed} onChange={(e) => onChange({ ...typed, assignmentsAllowed: e.target.checked })} />
        <span>Their family allows take-home assignments.</span>
      </label>
    </>
  );
}

const PRIVATE = [
  ['parentName', 'Parent name', 100],
  ['parentContact', 'Parent contact', 100],
  ['address', 'Home address', 300],
  ['preferredHospital', 'Preferred hospital', 200],
] as const;

function PrivateFields({ typed, onChange }: { typed: TypedPrivate; onChange: (typed: TypedPrivate) => void }) {
  return PRIVATE.map(([field, label, max]) => (
    <label key={field}>
      {label}
      <input value={typed[field]} onChange={(e) => onChange({ ...typed, [field]: e.target.value })} autoComplete="off" maxLength={max} />
    </label>
  ));
}

function Problem({ text }: { text: string }) {
  return (
    <p role="alert" className="error" hidden={!text}>
      {text}
    </p>
  );
}

export function AddTutee({ versionId }: { versionId: number }) {
  const navigate = useNavigate();
  const [typed, setTyped] = useState(EMPTY);
  const [secret, setSecret] = useState(EMPTY_PRIVATE);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const list = `/v/${versionId}/tutees`;

  async function add(event: FormEvent) {
    event.preventDefault();
    if (typed.grade === null) return setProblem('Choose their grade.');
    const checked = addTuteeSchema.safeParse({ ...detailsOf(typed), private: secret });
    if (!checked.success) return setProblem(checked.error.issues[0]!.message);
    setBusy(true);
    setProblem('');
    try {
      const { id, returning } = await post(list, checked.data, addedTuteeSchema);
      void navigate(`${list}/${id}`, { replace: true, state: { back: list, added: returning ? 'returning' : 'new' } });
    } catch (failure) {
      setProblem(messageOf(failure));
      setBusy(false);
    }
  }

  return (
    <Screen title="Add a tutee" back={list}>
      <form onSubmit={(e) => void add(e)}>
        <DetailFields typed={typed} onChange={setTyped} />
        <h2 className="part">Private details</h2>
        <p className="mute">Optional. ERDA and DEE can open these, and each opening is recorded. DEE never sees the address.</p>
        <PrivateFields typed={secret} onChange={setSecret} />
        <Problem text={problem} />
        <button type="submit" disabled={busy}>
          Add tutee
        </button>
      </form>
    </Screen>
  );
}

export function EditTutee({ versionId }: { versionId: number }) {
  const { tuteeId } = useParams();
  const path = `/v/${versionId}/tutees/${tuteeId}`;
  const { data, error, retry } = useLoad(path, tuteeProfileSchema, false, { keepFirst: true });
  return (
    <Screen title="Edit details" back={path} sub={data && `${data.lastName}, ${data.firstName}`}>
      {data ? <EditForm key={data.id} tutee={data} versionId={versionId} path={path} /> : <Loading error={error} onRetry={retry} />}
    </Screen>
  );
}

function EditForm({ tutee, versionId, path }: { tutee: TuteeProfile; versionId: number; path: string }) {
  const navigate = useNavigate();
  const { firstName, lastName, grade, assignmentsAllowed } = tutee;
  const [typed, setTyped] = useState<Typed>({ firstName, lastName, grade, assignmentsAllowed, birthDate: tutee.birthDate ?? '', healthNote: tutee.healthNote ?? '' });
  const [leaving, setLeaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  async function run(change: () => Promise<void>, next: string) {
    setBusy(true);
    setProblem('');
    try {
      await change();
      void navigate(next, { replace: true });
    } catch (failure) {
      setProblem(messageOf(failure));
      setBusy(false);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    const checked = tuteeDetailsSchema.safeParse(detailsOf(typed));
    if (!checked.success) return setProblem(checked.error.issues[0]!.message);
    void run(() => send(path, checked.data, 'PATCH'), path);
  }

  return (
    <>
      <form onSubmit={save}>
        <DetailFields typed={typed} onChange={setTyped} />
        <Problem text={problem} />
        <button type="submit" disabled={busy}>
          Save
        </button>
      </form>
      {leaving ? (
        <div className="callout">
          <b>Did {firstName} leave the program?</b>
          <span>
            Their page closes and their photo is deleted. Their tutors are cleared from today on. Reports already sent stay in the
            records. If they come back, add them again with the same name and birthday.
          </span>
          <div className="actions">
            <button type="button" className="plain" disabled={busy} onClick={() => void run(() => send(path, {}, 'DELETE'), `/v/${versionId}/tutees`)}>
              Yes, they left
            </button>
            <button type="button" className="plain" disabled={busy} onClick={() => setLeaving(false)}>
              No, keep them
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="plain" onClick={() => setLeaving(true)}>
          {firstName} left the program
        </button>
      )}
    </>
  );
}

interface EditPrivateProps {
  details: TuteePrivate;
  /** The address of the private details. */
  path: string;
  onSaved: (details: TuteePrivate) => void;
  onCancel: () => void;
}

export function EditPrivate({ details, path, onSaved, onCancel }: EditPrivateProps) {
  const [typed, setTyped] = useState<TypedPrivate>({
    parentName: details.parentName ?? '',
    parentContact: details.parentContact ?? '',
    address: details.address ?? '',
    preferredHospital: details.preferredHospital ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  async function save(event: FormEvent) {
    event.preventDefault();
    const next = privateDetailsSchema.parse(typed);
    setBusy(true);
    setProblem('');
    try {
      await send(path, next, 'PUT');
      onSaved(next);
    } catch (failure) {
      setProblem(messageOf(failure));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void save(e)}>
      <PrivateFields typed={typed} onChange={setTyped} />
      <Problem text={problem} />
      <div className="two">
        <button type="submit" disabled={busy}>
          Save
        </button>
        <button type="button" className="alt" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** For a subject with no tier yet. `path` is the tutee's address. */
export function StartingTierForm({ subject, path, onChange }: { subject: Subject; path: string; onChange: () => void }) {
  const [tier, setTier] = useState<Tier>();
  const [lesson, setLesson] = useState(1);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  async function save() {
    if (!tier) return setProblem('Choose a tier first.');
    setBusy(true);
    setProblem('');
    try {
      await send(`${path}/tier`, { subject, tier, lesson }, 'PUT');
      onChange();
    } catch (failure) {
      setProblem(messageOf(failure));
      setBusy(false);
    }
  }

  return (
    <div className="callout">
      <b>{SUBJECTS[subject]} needs a starting tier</b>
      <fieldset>
        <div className="chips">
          {tiersFor(subject).map((t) => (
            <button key={t} type="button" className="chip" aria-pressed={tier === t} onClick={() => setTier(t)}>
              {TIERS[t]}
            </button>
          ))}
        </div>
      </fieldset>
      <label className="field">
        Starting lesson
        <select value={lesson} onChange={(e) => setLesson(Number(e.target.value))}>
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <option key={n} value={n}>
              Lesson {n} of 6
            </option>
          ))}
        </select>
      </label>
      <Problem text={problem} />
      <button type="button" disabled={busy} onClick={() => void save()}>
        Save {SUBJECTS[subject]} tier
      </button>
    </div>
  );
}
