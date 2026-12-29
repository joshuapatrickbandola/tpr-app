import { can, canSetRole, contactSchema, memberListSchema, memberProfileSchema, type Actor, type Member, type MemberList, type MemberProfile, type MemberRole } from '@tpr/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { connection, messageOf, send } from './api';
import { membersPath, onlyMembers, recall } from './cache';
import { SUBJECTS } from './labels';
import { Loading, SavedCopy, Screen, Seg } from './Screen';
import { useLoad } from './useLoad';

const ROLES: { key: string; label: string; role: MemberRole }[] = [
  { key: 'tutor', label: 'Tutor', role: { division: null, staffKind: null } },
  ...(['ERDA', 'DEE', 'DLR'] as const).flatMap((division) =>
    (['deputy', 'pool'] as const).map((staffKind) => ({ key: `${division} ${staffKind}`, label: `${division} ${staffKind}`, role: { division, staffKind } })),
  ),
];
const keyOf = (role: MemberRole) => (role.division ? `${role.division} ${role.staffKind}` : 'tutor');
const labelOf = (role: MemberRole) => ROLES.find((r) => r.key === keyOf(role))!.label;
const roleOf = (key: string) => ROLES.find((r) => r.key === key)?.role;

const ASKED = { tutor: 'a tutor', pool: 'a pool', deputy: 'a deputy' };

/** Switches between the two halves of S4. */
export function PeopleTabs({ versionId, value }: { versionId: number; value: 'tutees' | 'volunteers' }) {
  const navigate = useNavigate();
  return (
    <Seg
      label="People"
      options={[['tutees', 'Tutees'], ['volunteers', 'Volunteers']]}
      value={value}
      onChange={(next) => void navigate(`/v/${versionId}/tutees${next === 'tutees' ? '' : '/volunteers'}`)}
    />
  );
}

/** `actor` limits the choices to roles they can give. */
function RoleSelect({ label, actor, value, onChange }: { label: string; actor: Actor; value: string; onChange: (key: string) => void }) {
  return (
    <label className="field">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {!value && <option value="">Choose a role</option>}
        {ROLES.filter((r) => canSetRole(actor, null, r.role)).map((r) => (
          <option key={r.key} value={r.key}>
            {r.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** S4, the volunteers half */
export function Volunteers({ account, versionId, actor }: { account: string; versionId: number; actor: Actor }) {
  const [changes, setChanges] = useState(0);
  const [find, setFind] = useState('');
  const [done, setDone] = useState('');
  const { data, saved, error, retry } = useLoad(membersPath(versionId), memberListSchema, false, {
    refresh: changes,
    offline: { account, versionId },
    keep: onlyMembers,
  });
  const typed = find.trim().toLowerCase();
  const found = data?.members.filter((m) => m.name.toLowerCase().includes(typed) || m.email.includes(typed)) ?? [];
  return (
    <Screen title="People" sub={data && `${data.members.length} volunteers`}>
      <PeopleTabs versionId={versionId} value="volunteers" />
      {!data ? (
        <Loading error={error} onRetry={retry} />
      ) : (
        <>
          <p role="status" className="saved" hidden={!done}>
            {done}
          </p>
          {data.requests.length > 0 && (
            <section>
              <h2>Asking to join</h2>
              <ul className="list">
                {data.requests.map((r) => (
                  <Request
                    key={r.id}
                    request={r}
                    path={`/v/${versionId}/requests/${r.id}`}
                    actor={actor}
                    onDone={(text) => {
                      setDone(text);
                      setChanges((n) => n + 1);
                    }}
                  />
                ))}
              </ul>
            </section>
          )}
          {saved ? (
            <SavedCopy />
          ) : (
            <Link to="new" className="button">
              Add someone
            </Link>
          )}
          <label>
            Search by name or email
            <input type="search" autoComplete="off" value={find} onChange={(e) => setFind(e.target.value)} />
          </label>
          {found.length === 0 && <p>No one by that name.</p>}
          <ul className="list">
            {found.map((m) => (
              <li key={m.id}>
                <Link to={m.id} className="report-row">
                  <span className="grow">
                    {m.name}
                    <span className="row-sub">{labelOf(m)}</span>
                  </span>
                  {!m.joined && <span className="status warn">Not joined yet</span>}
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </Screen>
  );
}

interface RequestProps {
  request: MemberList['requests'][number];
  path: string;
  actor: Actor;
  onDone: (text: string) => void;
}

function Request({ request, path, actor, onDone }: RequestProps) {
  // A pool or deputy didn't say which division, so ERDA has to choose.
  const [role, setRole] = useState(request.askedRole === 'tutor' ? 'tutor' : '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  async function decide(given: MemberRole | null) {
    setBusy(true);
    setProblem('');
    try {
      await send(path, { role: given }, 'PATCH');
      onDone(given ? `${request.name} can now enter.` : `${request.name}'s request was declined.`);
    } catch (failure) {
      setProblem(messageOf(failure));
      setBusy(false);
    }
  }

  return (
    <li className="request">
      <span>
        {request.name}
        <span className="row-sub">{request.email}</span>
        <span className="row-sub">Asked to join as {ASKED[request.askedRole]}</span>
      </span>
      <RoleSelect label={`Role for ${request.name}`} actor={actor} value={role} onChange={setRole} />
      <p role="alert" className="error" hidden={!problem}>
        {problem}
      </p>
      <div className="two">
        <button type="button" disabled={busy} onClick={() => (roleOf(role) ? void decide(roleOf(role)!) : setProblem('Choose a role first.'))}>
          Approve
        </button>
        <button type="button" className="alt" disabled={busy} onClick={() => void decide(null)}>
          Decline
        </button>
      </div>
    </li>
  );
}

export function AddVolunteer({ versionId, actor }: { versionId: number; actor: Actor }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('tutor');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string }>();

  async function add(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setResult(undefined);
    try {
      await send(`/v/${versionId}/members`, { name, email, role: roleOf(role) }, 'PUT');
      setResult({ ok: true, text: `${name.trim()} is on the list. They can enter with the version's code.` });
      setName('');
      setEmail('');
    } catch (failure) {
      setResult({ ok: false, text: messageOf(failure) });
    }
    setBusy(false);
  }

  return (
    <Screen title="Add someone" back={`/v/${versionId}/tutees/volunteers`}>
      <form onSubmit={(e) => void add(e)}>
        <label>
          Full name
          <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" maxLength={100} required />
        </label>
        <label>
          Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@student.ateneo.edu" autoComplete="off" maxLength={200} required />
        </label>
        <RoleSelect label="Role" actor={actor} value={role} onChange={setRole} />
        <p role={result?.ok ? 'status' : 'alert'} className={result?.ok ? 'saved' : 'error'} hidden={!result}>
          {result?.text}
        </p>
        <button type="submit" disabled={busy}>
          Add to the list
        </button>
      </form>
    </Screen>
  );
}

/** S7 */
export function Volunteer({ versionId, actor, account }: { versionId: number; actor: Actor; account: string }) {
  const { memberId } = useParams();
  const [changes, setChanges] = useState(0);
  const path = `/v/${versionId}/members/${memberId}`;
  const { data, error, retry } = useLoad(path, memberProfileSchema, false, { refresh: changes });
  const back = `/v/${versionId}/tutees/volunteers`;
  const [known, setKnown] = useState<Member>(); // from the saved list, which has no contact details
  useEffect(() => {
    let current = true;
    setKnown(undefined);
    if (error && connection.isOffline()) {
      void recall({ account, versionId, path: membersPath(versionId) }, memberListSchema).then(
        (list) => current && setKnown(list?.members.find((m) => m.id === memberId)),
      );
    }
    return () => {
      current = false;
    };
  }, [error, account, versionId, memberId]);
  if (!data && known) {
    return (
      <Screen title={known.name} sub={labelOf(known)} back={back}>
        <SavedCopy />
        <Basics member={known} />
        <p className="mute">Contact details and assigned tutees need internet.</p>
        <button type="button" onClick={retry}>
          Try again
        </button>
      </Screen>
    );
  }
  if (!data) {
    return (
      <Screen title="Volunteer" back={back}>
        <Loading error={error} onRetry={retry} />
      </Screen>
    );
  }
  return (
    <Screen title={data.name} sub={labelOf(data)} back={back}>
      <Basics member={data} />
      <ContactDetails key={data.id} contact={data.contact} path={path} canEdit={can(actor, 'editContacts')} onChange={() => setChanges((n) => n + 1)} />
      {data.session !== null && (
        <section>
          <h2>Session {data.session} tutees</h2>
          {data.tutees.length === 0 && <p>None assigned.</p>}
          <ul className="list">
            {data.tutees.map((t) => (
              <li key={`${t.id} ${t.subject}`}>
                <Link to={`/v/${versionId}/tutees/${t.id}`} state={{ back: `${back}/${data.id}` }} className="report-row">
                  <span className="grow">
                    {t.lastName}, {t.firstName}
                    <span className="row-sub">{t.hasReport ? 'Report is in' : 'No report yet'}</span>
                  </span>
                  <span className="subject">{SUBJECTS[t.subject]}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {canSetRole(actor, data, null) ? (
        <EditRole key={`${data.id} ${keyOf(data)}`} member={data} path={path} actor={actor} isMe={data.email === account} onChange={() => setChanges((n) => n + 1)} />
      ) : (
        <p className="mute">Only an ERDA deputy can change or remove an ERDA deputy.</p>
      )}
    </Screen>
  );
}

function Basics({ member }: { member: Member }) {
  return (
    <dl>
      <div>
        <dt>Email</dt>
        <dd>{member.email}</dd>
      </div>
      <div>
        <dt>Joined</dt>
        <dd>{member.joined ? 'Yes' : 'Not yet'}</dd>
      </div>
    </dl>
  );
}

const CONTACT = [
  { field: 'contactNumber', label: 'Contact number', type: 'tel', max: 30 },
  { field: 'facebookUrl', label: 'Facebook link', type: 'text', max: 300 },
  { field: 'emergencyName', label: 'Emergency contact name', type: 'text', max: 100 },
  { field: 'emergencyContact', label: 'Emergency contact number', type: 'tel', max: 30 },
] as const;

interface ContactProps {
  contact: MemberProfile['contact'];
  path: string;
  canEdit: boolean;
  onChange: () => void;
}

function ContactDetails({ contact, path, canEdit, onChange }: ContactProps) {
  const [typed, setTyped] = useState<Record<(typeof CONTACT)[number]['field'], string>>(); // only while editing
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  function edit() {
    const { contactNumber, facebookUrl, emergencyName, emergencyContact } = contact;
    setProblem('');
    setTyped({ contactNumber: contactNumber ?? '', facebookUrl: facebookUrl ?? '', emergencyName: emergencyName ?? '', emergencyContact: emergencyContact ?? '' });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const checked = contactSchema.safeParse(typed);
    if (!checked.success) return setProblem(checked.error.issues[0]!.message);
    setBusy(true);
    setProblem('');
    try {
      await send(`${path}/contact`, typed, 'PUT');
      setTyped(undefined);
      onChange();
    } catch (failure) {
      setProblem(messageOf(failure));
    }
    setBusy(false);
  }

  if (typed) {
    return (
      <form onSubmit={(e) => void save(e)}>
        {CONTACT.map(({ field, label, type, max }) => (
          <label key={field}>
            {label}
            <input type={type} value={typed[field]} maxLength={max} autoComplete="off" onChange={(e) => setTyped({ ...typed, [field]: e.target.value })} />
          </label>
        ))}
        <p role="alert" className="error" hidden={!problem}>
          {problem}
        </p>
        <div className="two">
          <button type="submit" disabled={busy}>
            Save
          </button>
          <button type="button" className="alt" disabled={busy} onClick={() => setTyped(undefined)}>
            Cancel
          </button>
        </div>
      </form>
    );
  }
  const { contactNumber, facebookUrl, emergencyName, emergencyContact } = contact;
  return (
    <section>
      <h2>Contact details</h2>
      <dl>
        <div>
          <dt>Contact</dt>
          <dd>{contactNumber ?? 'Not set'}</dd>
        </div>
        <div>
          <dt>Facebook</dt>
          <dd>
            {facebookUrl ? (
              <a href={facebookUrl} target="_blank" rel="noreferrer">
                Open profile
              </a>
            ) : (
              'Not set'
            )}
          </dd>
        </div>
        <div>
          <dt>Emergency</dt>
          <dd>{[emergencyName, emergencyContact].filter(Boolean).join(', ') || 'Not set'}</dd>
        </div>
      </dl>
      {canEdit && (
        <button type="button" className="plain" onClick={edit}>
          Edit contact details
        </button>
      )}
    </section>
  );
}

interface EditProps {
  member: MemberProfile;
  path: string;
  actor: Actor;
  isMe: boolean;
  onChange: () => void;
}

function EditRole({ member, path, actor, isMe, onChange }: EditProps) {
  const navigate = useNavigate();
  const [role, setRole] = useState(keyOf(member));
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const who = isMe ? 'you' : member.name;
  const open = member.tutees.filter((t) => !t.hasReport).length;

  async function run(change: () => Promise<void>, then: () => void) {
    setBusy(true);
    setProblem('');
    try {
      await change();
      if (isMe) return window.location.assign('/'); // their own access changed, so start over
      then();
    } catch (failure) {
      setProblem(messageOf(failure));
    }
    setBusy(false);
  }

  return (
    <section className="stack">
      <RoleSelect label="Role in this version" actor={actor} value={role} onChange={setRole} />
      {role !== keyOf(member) && (
        <button type="button" disabled={busy} onClick={() => void run(() => send(path, { role: roleOf(role) }, 'PUT'), onChange)}>
          Make {who} {labelOf(roleOf(role)!)}
        </button>
      )}
      <p role="alert" className="error" hidden={!problem}>
        {problem}
      </p>
      {removing ? (
        <div className="callout">
          <b>Remove {who} from this version?</b>
          <span>
            {isMe ? 'You lose' : 'They lose'} access right away. Reports already sent stay.
            {open > 0 && ` ${open} ${open === 1 ? 'tutee' : 'tutees'} in Session ${member.session} may need a new tutor.`}
          </span>
          <div className="actions">
            <button
              type="button"
              className="plain"
              disabled={busy}
              onClick={() => void run(() => send(path, {}, 'DELETE'), () => void navigate('..', { relative: 'path', replace: true }))}
            >
              Remove
            </button>
            <button type="button" className="plain" disabled={busy} onClick={() => setRemoving(false)}>
              Keep
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="plain" onClick={() => setRemoving(true)}>
          Remove from this version
        </button>
      )}
    </section>
  );
}
