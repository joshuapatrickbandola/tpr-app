import {
  copyPreviewSchema,
  createdVersionSchema,
  createVersionSchema,
  readPeople,
  readTutees,
  type CopyPreview,
  type CreateVersion,
} from '@tpr/shared';
import { useState, type FormEvent } from 'react';
import { messageOf, post } from './api';
import { PickOne } from './Choices';
import { longDate, SUBJECTS } from './labels';
import { Loading, Screen } from './Screen';
import { useLoad } from './useLoad';

const STEPS = ['Details', 'Modules', 'Tutors and staff', 'Tutees', 'Review'];

interface Typed {
  name: string;
  startsOn: string;
  endsOn: string;
  ERDA: string;
  DEE: string;
  DLR: string;
  /** New titles, by the ID of the module they replace */
  newTitles: Record<number, string>;
  people: string;
  tutees: string;
  /** IDs of returning tutors and tutees */
  leaveOut: string[];
  newSchoolYear: boolean | null;
  keepTiers: boolean | null;
}
const EMPTY: Typed = { name: '', startsOn: '', endsOn: '', ERDA: '', DEE: '', DLR: '', newTitles: {}, people: '', tutees: '', leaveOut: [], newSchoolYear: null, keepTiers: null };

/** S17. For now it copies the version it was opened from. */
export function NewVersion({ versionId }: { versionId: number }) {
  const { data, error, retry } = useLoad(`/v/${versionId}/copy-preview`, copyPreviewSchema, false, { keepFirst: true });
  const [step, setStep] = useState(0);
  return (
    <Screen title="New version" sub={`Step ${step + 1} of ${STEPS.length}: ${STEPS[step]}`} back={`/v/${versionId}/versions`}>
      <div className="steps" aria-hidden="true" style={{ gridTemplateColumns: `repeat(${STEPS.length}, 1fr)` }}>
        {STEPS.map((name, i) => (
          <i key={name} className={i <= step ? 'on' : ''} />
        ))}
      </div>
      {data ? <Wizard versionId={versionId} from={data} step={step} onStep={setStep} /> : <Loading error={error} onRetry={retry} />}
    </Screen>
  );
}

function Wizard({ versionId, from, step, onStep }: { versionId: number; from: CopyPreview; step: number; onStep: (step: number) => void }) {
  const [typed, setTyped] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const change = (changes: Partial<Typed>) => {
    setProblem('');
    setTyped({ ...typed, ...changes });
  };
  const toggle = (id: string) =>
    change({ leaveOut: typed.leaveOut.includes(id) ? typed.leaveOut.filter((other) => other !== id) : [...typed.leaveOut, id] });
  const people = readPeople(typed.people);
  const tutees = readTutees(typed.tutees);
  const leftOut = (list: { id: string }[]) => list.map(({ id }) => id).filter((id) => typed.leaveOut.includes(id));
  const body = {
    copyFrom: versionId,
    name: typed.name,
    startsOn: typed.startsOn,
    endsOn: typed.endsOn,
    deputies: { ERDA: typed.ERDA, DEE: typed.DEE, DLR: typed.DLR },
    replaceModules: Object.entries(typed.newTitles).map(([id, title]) => ({ id: Number(id), title })),
    people: people.rows ?? [],
    leaveOutTutors: leftOut(from.tutors),
    tutees: tutees.rows ?? [],
    leaveOutTutees: leftOut(from.tutees),
    newSchoolYear: typed.newSchoolYear,
    keepTiers: typed.keepTiers,
  };
  const checked = createVersionSchema.safeParse(body);

  /** The first problem with this step's answers. Later steps aren't filled in yet. */
  function problemHere(): string | undefined {
    const unread = [null, null, people.problem, tutees.problem][step];
    if (unread) return unread;
    if (checked.success) return undefined;
    const fields = [['name', 'startsOn', 'endsOn'], ['replaceModules'], ['deputies', 'people'], ['newSchoolYear', 'keepTiers', 'tutees']][step] ?? [];
    return checked.error.issues.find((issue) => fields.includes(String(issue.path[0])))?.message;
  }

  async function next(event: FormEvent) {
    event.preventDefault();
    const wrong = problemHere();
    if (wrong) return setProblem(wrong);
    if (step < STEPS.length - 1) {
      window.scrollTo(0, 0);
      return onStep(step + 1);
    }
    setBusy(true);
    setProblem('');
    try {
      const { id } = await post('/versions', checked.data, createdVersionSchema);
      window.location.assign(`/v/${id}/version`); // starts over, so the app knows about the new version
    } catch (failure) {
      setProblem(messageOf(failure));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void next(e)} noValidate>
      {step === 0 && (
        <>
          <label>
            Version name
            <input value={typed.name} onChange={(e) => change({ name: e.target.value })} placeholder="2627 Second Term" autoComplete="off" maxLength={60} />
          </label>
          <div className="two">
            <label>
              Starts
              <input type="date" value={typed.startsOn} onChange={(e) => change({ startsOn: e.target.value })} />
            </label>
            <label>
              Ends
              <input type="date" value={typed.endsOn} onChange={(e) => change({ endsOn: e.target.value })} />
            </label>
          </div>
          <p className="mute">
            This copies {from.name}: its modules, PDFs, tutors and tutees. It never copies reports, attendance, assignments or comments, and
            it doesn't change {from.name}.
          </p>
        </>
      )}
      {step === 1 && <ModulesStep modules={from.modules} newTitles={typed.newTitles} onChange={(newTitles) => change({ newTitles })} />}
      {step === 2 && (
        <>
          {(['ERDA', 'DEE', 'DLR'] as const).map((division) => (
            <label key={division}>
              <span>
                {division} deputy's email <small>{division === 'ERDA' ? 'Required' : 'Optional, can be added later'}</small>
              </span>
              <input
                type="email"
                value={typed[division]}
                onChange={(e) => change({ [division]: e.target.value })}
                placeholder="name@student.ateneo.edu"
                autoComplete="off"
                maxLength={200}
              />
            </label>
          ))}
          <p className="mute">Current deputies and pools don't carry over. If you are staying as ERDA deputy, type your own email.</p>
          <label>
            <span>
              Add new people <small>One per line</small>
            </span>
            <textarea value={typed.people} onChange={(e) => change({ people: e.target.value })} placeholder="Name, email, tutor or DEE pool" autoComplete="off" />
          </label>
          <ReturningTutors tutors={from.tutors} leaveOut={typed.leaveOut} onToggle={toggle} />
        </>
      )}
      {step === 3 && (
        <>
          <PickOne
            question="Is this a new school year?"
            wide
            options={[
              { value: 'no', label: 'No, keep the same grades' },
              { value: 'yes', label: 'Yes, Grade 5 moves to Grade 6 and Grade 6 leaves' },
            ]}
            value={typed.newSchoolYear === null ? null : typed.newSchoolYear ? 'yes' : 'no'}
            onPick={(value) => change({ newSchoolYear: value === 'yes' })}
          />
          <PickOne
            question="Tiers"
            wide
            options={[
              { value: 'later', label: 'Set them after a new DiagFerence' },
              { value: 'keep', label: 'Keep current tiers, starting at lesson 1' },
            ]}
            value={typed.keepTiers === null ? null : typed.keepTiers ? 'keep' : 'later'}
            onPick={(value) => change({ keepTiers: value === 'keep' })}
          />
          <label>
            <span>
              Add new tutees <small>One per line, with their grade in this version</small>
            </span>
            <textarea value={typed.tutees} onChange={(e) => change({ tutees: e.target.value })} placeholder="Last name, First name, Grade" autoComplete="off" />
          </label>
          <section>
            <h2>Returning tutees</h2>
            <ul className="list">
              {from.tutees
                .filter((t) => !(typed.newSchoolYear && t.grade === 6))
                .map((t) => (
                  <Keep
                    key={t.id}
                    name={`${t.lastName}, ${t.firstName}`}
                    about={`Grade ${typed.newSchoolYear ? 6 : t.grade}`}
                    kept={!typed.leaveOut.includes(t.id)}
                    onToggle={() => toggle(t.id)}
                  />
                ))}
            </ul>
          </section>
        </>
      )}
      {step === 4 && checked.success && <Review from={from} plan={checked.data} />}
      <p role="alert" className="error" hidden={!problem}>
        {problem}
      </p>
      <button type="submit" disabled={busy}>
        {step === STEPS.length - 1 ? (busy ? 'Creating' : 'Create draft') : 'Continue'}
      </button>
      {step > 0 && (
        <button
          type="button"
          className="alt"
          disabled={busy}
          onClick={() => {
            setProblem('');
            onStep(step - 1);
          }}
        >
          Previous step
        </button>
      )}
    </form>
  );
}

function ModulesStep({
  modules,
  newTitles,
  onChange,
}: {
  modules: CopyPreview['modules'];
  newTitles: Record<number, string>;
  onChange: (newTitles: Record<number, string>) => void;
}) {
  function keep(id: number) {
    const { [id]: _, ...others } = newTitles;
    onChange(others);
  }
  return (
    <>
      <p className="mute">
        Replace a module to use a new one in its place, in every tier. The new one starts without PDFs or objectives, and DLR can add its
        PDFs later. Older versions keep the modules they used.
      </p>
      {(['math', 'english'] as const).map((subject) => (
        <section key={subject}>
          <h2>{SUBJECTS[subject]}</h2>
          <ul className="list">
            {modules
              .filter((m) => m.subject === subject)
              .map((m) => {
                const title = newTitles[m.id];
                const replaced = title !== undefined;
                return (
                  <li key={m.id} className="replace">
                    <div>
                      <span className="grow">
                        {m.number}. {m.title}
                        <span className="row-sub">{replaced ? 'Replaced in the new version' : m.hasPdfs ? 'PDFs come along' : 'No PDFs yet'}</span>
                      </span>
                      <button
                        type="button"
                        className="chip"
                        aria-label={`${replaced ? 'Keep' : 'Replace'} ${m.title}`}
                        onClick={() => (replaced ? keep(m.id) : onChange({ ...newTitles, [m.id]: '' }))}
                      >
                        {replaced ? 'Keep it' : 'Replace'}
                      </button>
                    </div>
                    {replaced && (
                      <label>
                        New module's title
                        <input value={title} onChange={(e) => onChange({ ...newTitles, [m.id]: e.target.value })} autoComplete="off" maxLength={120} autoFocus />
                      </label>
                    )}
                  </li>
                );
              })}
          </ul>
        </section>
      ))}
    </>
  );
}

function Keep({ name, about, kept, onToggle }: { name: string; about?: string; kept: boolean; onToggle: () => void }) {
  return (
    <li className="report-row">
      <span className="grow">
        {name}
        {about && <span className="row-sub">{about}</span>}
      </span>
      <button type="button" className="chip" aria-pressed={kept} aria-label={`Keep ${name}`} onClick={onToggle}>
        {kept ? 'Keep' : 'Left out'}
      </button>
    </li>
  );
}

/** There are over a hundred, so it lists only the ones searched for, or left out so far. */
function ReturningTutors({ tutors, leaveOut, onToggle }: { tutors: CopyPreview['tutors']; leaveOut: string[]; onToggle: (id: string) => void }) {
  const [find, setFind] = useState('');
  const typed = find.trim().toLowerCase();
  const out = tutors.filter((t) => leaveOut.includes(t.id));
  const found = typed ? tutors.filter((t) => t.name.toLowerCase().includes(typed) || t.email.includes(typed)) : out;
  return (
    <section className="stack">
      <label>
        Returning tutors
        <input
          type="search"
          value={find}
          onChange={(e) => setFind(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
          placeholder="Search to leave someone out"
          autoComplete="off"
        />
      </label>
      <p className="mute" role="status">
        {tutors.length - out.length} of {tutors.length} are coming along.
      </p>
      {typed && found.length === 0 && <p>No tutor by that name.</p>}
      <ul className="list">
        {found.slice(0, typed ? 6 : undefined).map((t) => (
          <Keep key={t.id} name={t.name} about={t.email} kept={!leaveOut.includes(t.id)} onToggle={() => onToggle(t.id)} />
        ))}
      </ul>
      {typed && found.length > 6 && <p className="mute">{found.length - 6} more. Type more of the name.</p>}
    </section>
  );
}

function Review({ from, plan }: { from: CopyPreview; plan: CreateVersion }) {
  const { deputies, people, newSchoolYear, keepTiers } = plan;
  // Someone returning who also has a new role is counted once.
  const given = [...Object.values(deputies), ...people.map((p) => p.email)];
  const returning = from.tutors.filter((t) => !plan.leaveOutTutors.includes(t.id) && !given.includes(t.email)).length;
  const newTutors = people.filter((p) => p.role === 'tutor').length;
  const kept = from.tutees.filter((t) => !plan.leaveOutTutees.includes(t.id) && !(newSchoolYear && t.grade === 6));
  const grades = [...kept.map((t) => (newSchoolYear ? 6 : t.grade)), ...plan.tutees.map((t) => t.grade)];
  const inGrade = (grade: number) => grades.filter((g) => g === grade).length;
  const rows = [
    ['Copied from', from.name],
    ['Modules', `${from.modules.length}, with ${plan.replaceModules.length} replaced`],
    ['ERDA deputy', deputies.ERDA],
    ['DEE deputy', deputies.DEE ?? 'Not set yet'],
    ['DLR deputy', deputies.DLR ?? 'Not set yet'],
    ['Tutors', `${returning + newTutors}, with ${newTutors} on your new list`],
    ['Pools', String(people.length - newTutors)],
    ['Tutees', `${grades.length}, with ${plan.tutees.length} on your new list`],
    ['Grades', `${inGrade(5)} in Grade 5, ${inGrade(6)} in Grade 6`],
    ['Tiers', keepTiers ? 'Kept for returning tutees, starting at lesson 1' : 'Set later'],
    ['Groups', 'Set after the tiers'],
  ];
  return (
    <>
      <div className="fact">
        <b>{plan.name}</b>
        <span>
          {longDate(plan.startsOn)} to {longDate(plan.endsOn)}
        </span>
      </div>
      <dl>
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mute">This saves a draft. Only its ERDA and you can enter until it opens. You can add or remove people in the draft.</p>
    </>
  );
}
