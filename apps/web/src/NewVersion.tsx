import { copyPreviewSchema, createdVersionSchema, createVersionSchema, type CopyPreview, type CreateVersion } from '@tpr/shared';
import { useState, type FormEvent } from 'react';
import { messageOf, post } from './api';
import { PickOne } from './Choices';
import { longDate } from './labels';
import { Loading, Screen } from './Screen';
import { useLoad } from './useLoad';

const STEPS = ['Details', 'Deputies', 'Tutees', 'Review'];

interface Typed {
  name: string;
  startsOn: string;
  endsOn: string;
  ERDA: string;
  DEE: string;
  DLR: string;
  newSchoolYear: boolean | null;
  keepTiers: boolean | null;
}
const EMPTY: Typed = { name: '', startsOn: '', endsOn: '', ERDA: '', DEE: '', DLR: '', newSchoolYear: null, keepTiers: null };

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
  const body = {
    copyFrom: versionId,
    name: typed.name,
    startsOn: typed.startsOn,
    endsOn: typed.endsOn,
    deputies: { ERDA: typed.ERDA, DEE: typed.DEE, DLR: typed.DLR },
    newSchoolYear: typed.newSchoolYear,
    keepTiers: typed.keepTiers,
  };
  const checked = createVersionSchema.safeParse(body);

  /** The first problem with this step's answers. Later steps aren't filled in yet. */
  function problemHere(): string | undefined {
    if (checked.success) return undefined;
    const fields = [['name', 'startsOn', 'endsOn'], ['deputies'], ['newSchoolYear', 'keepTiers']][step] ?? [];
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
      {step === 1 && (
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
        </>
      )}
      {step === 2 && (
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
        </>
      )}
      {step === 3 && checked.success && <Review from={from} plan={checked.data} />}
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

function Review({ from, plan }: { from: CopyPreview; plan: CreateVersion }) {
  const { deputies, newSchoolYear, keepTiers } = plan;
  const tutees = newSchoolYear ? `${from.grade5}, all in Grade 6` : `${from.grade5} in Grade 5, ${from.grade6} in Grade 6`;
  const rows = [
    ['Copied from', from.name],
    ['Modules', String(from.modules)],
    ['ERDA deputy', deputies.ERDA],
    ['DEE deputy', deputies.DEE ?? 'Not set yet'],
    ['DLR deputy', deputies.DLR ?? 'Not set yet'],
    ['Tutors', `${from.tutors}, unless one is now a deputy`],
    ['Tutees', tutees],
    ['Tiers', keepTiers ? 'Kept, starting at lesson 1' : 'Set later'],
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
