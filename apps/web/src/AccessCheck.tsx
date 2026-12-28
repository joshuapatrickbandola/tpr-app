import {
  tuteePrivateSchema,
  tuteeProfileSchema,
  tuteeSummarySchema,
  type Me,
  type TuteePrivate,
  type TuteeProfile,
} from '@tpr/shared';
import { useState } from 'react';
import { get, messageOf } from './api';
import { Loading, Screen } from './Screen';
import { useLoad } from './useLoad';

const listSchema = tuteeSummarySchema.array();

/** A plain page for testing who can see what, until the real tutee screens replace it. */
export function AccessCheck({ version, tutorView }: { version: Me['versions'][number]; tutorView: boolean }) {
  const base = `/v/${version.id}/tutees`;
  const { data: tutees, error: listError, retry } = useLoad(base, listSchema, tutorView);
  const [open, setOpen] = useState<TuteeProfile>();
  const [details, setDetails] = useState<TuteePrivate>();
  const [error, setError] = useState('');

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
    const facts: [string, string][] = [
      ...open.subjects.map((s): [string, string] => [
        `${s.subject === 'math' ? 'Math' : 'English'} group ${s.group}`,
        `${s.tier}, lesson ${s.lesson}: ${s.moduleTitle}${s.continued ? ', continued' : ''}`,
      ]),
      ['Health note', open.healthNote ?? 'None'],
      ['Assignments', open.assignmentsAllowed ? 'Allowed' : 'Not allowed'],
      ...Object.entries(details ?? {}).map(([label, value]): [string, string] => [label, value ?? 'Not set']),
    ];
    return (
      <Screen title={`${open.lastName}, ${open.firstName}`} sub={`Grade ${open.grade}, age ${open.age ?? 'not set'}`}>
        <ul className="list">
          {facts.map(([label, value]) => (
            <li key={label} className="row">
              {label}
              <span className="row-sub">{value}</span>
            </li>
          ))}
        </ul>
        {problem}
        <button type="button" className="alt" onClick={() => void openDetails(open.id)}>
          Show private details
        </button>
        <button type="button" className="plain" onClick={() => setOpen(undefined)}>
          Back to the list
        </button>
      </Screen>
    );
  }

  return (
    <Screen title="Tutees" sub={`${version.name}, access test`}>
      {!tutees && <Loading error={listError} onRetry={retry} />}
      {problem}
      {tutees && <p>{tutees.length === 0 ? "You can't see any tutees here." : `${tutees.length} tutees`}</p>}
      <ul className="list">
        {tutees?.map((t) => (
          <li key={t.id}>
            <button type="button" className="row" onClick={() => void openTutee(t.id)}>
              {t.lastName}, {t.firstName}
              <span className="row-sub">Grade {t.grade}</span>
            </button>
          </li>
        ))}
      </ul>
    </Screen>
  );
}
