import {
  tuteePrivateSchema,
  tuteeProfileSchema,
  tuteeSummarySchema,
  type Me,
  type TuteePrivate,
  type TuteeProfile,
  type TuteeSummary,
} from '@tpr/shared';
import { useEffect, useState } from 'react';
import { get, messageOf } from './api';

const listSchema = tuteeSummarySchema.array();

/** A plain page for testing who can see what. The real tutee screens replace it in Phase 2. */
export function AccessCheck({ version, onBack }: { version: Me['versions'][number]; onBack: () => void }) {
  const [tutorView, setTutorView] = useState(false);
  const [tutees, setTutees] = useState<TuteeSummary[]>();
  const [open, setOpen] = useState<TuteeProfile>();
  const [details, setDetails] = useState<TuteePrivate>();
  const [error, setError] = useState('');
  const base = `/v/${version.id}/tutees`;

  useEffect(() => {
    let current = true;
    setTutees(undefined);
    setOpen(undefined);
    setError('');
    get(base, listSchema, tutorView).then(
      (list) => current && setTutees(list),
      (problem) => current && setError(messageOf(problem)),
    );
    return () => {
      current = false;
    };
  }, [base, tutorView]);

  async function show(action: () => Promise<void>) {
    setError('');
    try {
      await action();
    } catch (problem) {
      setError(messageOf(problem));
    }
  }
  const openTutee = (id: string) =>
    show(async () => {
      setDetails(undefined);
      setOpen(await get(`${base}/${id}`, tuteeProfileSchema, tutorView));
    });
  const openDetails = (id: string) =>
    show(async () => setDetails(await get(`${base}/${id}/private`, tuteePrivateSchema, tutorView)));

  const problem = (
    <p role="alert" className="error">
      {error}
    </p>
  );

  if (open) {
    return (
      <main>
        <header>
          <h1>
            {open.lastName}, {open.firstName}
          </h1>
          <p className="sub">
            Grade {open.grade}, age {open.age ?? 'not set'}
          </p>
        </header>
        <ul className="list">
          {open.subjects.map((s) => (
            <li key={s.subject}>
              <span>
                {s.subject === 'math' ? 'Math' : 'English'} group {s.group}
              </span>
              <span className="mute">
                {s.tier}, lesson {s.lesson}: {s.moduleTitle}
                {s.continued ? ', continued' : ''}
              </span>
            </li>
          ))}
          <li>
            <span>Health note</span>
            <span className="mute">{open.healthNote ?? 'None'}</span>
          </li>
          <li>
            <span>Assignments</span>
            <span className="mute">{open.assignmentsAllowed ? 'Allowed' : 'Not allowed'}</span>
          </li>
        </ul>
        {details && (
          <ul className="list">
            {Object.entries(details).map(([label, value]) => (
              <li key={label}>
                <span>{label}</span>
                <span className="mute">{value ?? 'Not set'}</span>
              </li>
            ))}
          </ul>
        )}
        {problem}
        <button type="button" onClick={() => void openDetails(open.id)}>
          Show private details
        </button>
        <button type="button" className="plain" onClick={() => setOpen(undefined)}>
          Back to the list
        </button>
      </main>
    );
  }

  return (
    <main>
      <header>
        <h1>{tutees ? `${tutees.length} tutees` : 'Tutees'}</h1>
        <p className="sub">{version.name}, access test</p>
      </header>
      {version.division && (
        <div className="chips">
          <button type="button" className="chip" aria-pressed={!tutorView} onClick={() => setTutorView(false)}>
            {version.division} view
          </button>
          <button type="button" className="chip" aria-pressed={tutorView} onClick={() => setTutorView(true)}>
            My tutor view
          </button>
        </div>
      )}
      {problem}
      <ul className="list">
        {tutees?.map((t) => (
          <li key={t.id}>
            <button type="button" className="row" onClick={() => void openTutee(t.id)}>
              {t.lastName}, {t.firstName}
              <span className="mute">Grade {t.grade}</span>
            </button>
          </li>
        ))}
      </ul>
      {tutees?.length === 0 && <p>You can't see any tutees here.</p>}
      <button type="button" className="plain" onClick={onBack}>
        Back
      </button>
    </main>
  );
}
