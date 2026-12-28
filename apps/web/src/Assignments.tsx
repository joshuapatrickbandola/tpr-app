import {
  freeTutors,
  groupAt,
  groupOf,
  needsTutor,
  tableOf,
  tutorStatus,
  type Assign,
  type Board,
  type BoardTutee,
  type Subject,
} from '@tpr/shared';
import { useState, useSyncExternalStore } from 'react';
import { connection, messageOf, send } from './api';
import { groupCode, SUBJECTS, TIERS } from './labels';
import { Count, Loading, Screen, Seg } from './Screen';
import { GRADES, gradeNow, useBoard } from './useBoard';

const keyOf = (tuteeId: string, subject: Subject) => `${tuteeId} ${subject}`;
const shortName = (name: string) => {
  const words = name.split(' ');
  return words.length > 1 ? `${words[0]} ${words.at(-1)![0]}.` : name;
};

/** S3 */
export function Assignments({ account, versionId }: { account: string; versionId: number }) {
  const { data, saved, error, retry, reload } = useBoard(account, versionId);
  const offline = useSyncExternalStore(connection.subscribe, connection.isOffline);
  const [grade, setGrade] = useState(gradeNow);
  const [subject, setSubject] = useState<Subject>('math');
  /** The change being saved. It shows until the list that includes it arrives. */
  const [change, setChange] = useState<{ keys: string[]; tutorId: string; savedOver?: Board }>();
  const [problem, setProblem] = useState('');

  if (!data) {
    return (
      <Screen title="Assignments">
        <Loading error={error} onRetry={retry} />
      </Screen>
    );
  }
  const { session } = data;
  if (!session) {
    return (
      <Screen title="Assignments">
        <p>No sessions yet. ERDA adds the first one.</p>
      </Screen>
    );
  }

  const isOnline = !offline && !saved;
  const pending = change && (!change.savedOver || change.savedOver === data) ? change : undefined;
  const byKey = new Map(data.assignments.map((a) => [keyOf(a.tuteeId, a.subject), a]));
  const tutees = data.tutees.filter((t) => t.grade === grade);
  const present = data.tutors.filter((t) => tutorStatus([t], t.id, grade) === 'present');
  const needing = tutees.filter((t) => needsTutor(data, t, byKey.get(keyOf(t.id, subject))));
  const noGroup = tutees.filter((t) => groupOf(t, subject) === null);

  async function assign(rows: BoardTutee[], tutorId: string) {
    const keys = rows.map((t) => keyOf(t.id, subject));
    const body: Assign = {
      sessionId: session!.id,
      tutorId: tutorId || null,
      items: rows.map((t, i) => ({ tuteeId: t.id, subject, was: byKey.get(keys[i]!)?.tutorId ?? null })),
    };
    setProblem('');
    setChange({ keys, tutorId });
    try {
      await send(`/v/${versionId}/assignments`, body, 'PUT');
      setChange({ keys, tutorId, savedOver: data! });
    } catch (failure) {
      setProblem(messageOf(failure));
      setChange(undefined);
    }
    reload();
  }

  function group(table: number, slot: 1 | 2) {
    const number = groupAt(subject, table, slot);
    const rows = tutees.filter((t) => groupOf(t, subject) === number);
    const free = freeTutors(data!, { grade, subject, group: number });
    const open = needing.filter((t) => t.status === 'present' && rows.includes(t));
    const options = free.map((t) => (
      <option key={t.id} value={t.id}>
        {t.name}
      </option>
    ));
    return (
      <div className="slot">
        <h3>
          Slot {slot}, group {groupCode(subject, number)}
        </h3>
        {rows.length === 0 && <p className="mute">No tutees in this group.</p>}
        <ul className="list">
          {rows.map((t) => {
            const key = keyOf(t.id, subject);
            const assignment = byKey.get(key);
            const isSaving = pending?.keys.includes(key) ?? false;
            const value = isSaving ? pending!.tutorId : (assignment?.tutorId ?? '');
            const tier = subject === 'math' ? t.mathTier : t.englishTier;
            const status = assignment && tutorStatus(data!.tutors, assignment.tutorId, grade);
            const needs = needsTutor(data!, t, assignment) && !isSaving;
            const note = assignment?.hasReport
              ? 'Report is in'
              : needs && assignment
                ? `Tutor ${status === 'absent' ? 'is absent' : 'not marked present'}`
                : '';
            const name = `${t.lastName}, ${t.firstName}`;
            return (
              <li key={t.id} className="seat">
                <span className="grow">
                  {name}
                  <span className={tier ? `row-sub tier ${tier}` : 'row-sub'}>{tier ? TIERS[tier] : 'No tier yet'}</span>
                </span>
                <span>
                  {t.status === 'absent' && !assignment?.hasReport ? (
                    <span className="mute">Absent</span>
                  ) : (
                    <select
                      aria-label={`${SUBJECTS[subject]} tutor for ${name}`}
                      className={needs ? 'need' : ''}
                      aria-describedby={note ? `note ${key}`.replaceAll(' ', '-') : undefined}
                      value={value}
                      disabled={!isOnline || pending !== undefined || assignment?.hasReport}
                      onChange={(e) => void assign([t], e.target.value)}
                    >
                      <option value="">No tutor yet</option>
                      {assignment && !free.some((f) => f.id === assignment.tutorId) && (
                        <option value={assignment.tutorId}>
                          {assignment.tutorName}
                        </option>
                      )}
                      {options}
                    </select>
                  )}
                  {note && t.status !== 'absent' && (
                    <span id={`note ${key}`.replaceAll(' ', '-')} className={needs ? 'row-sub error' : 'row-sub'}>
                      {note}
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
        {open.length > 0 && isOnline && (
          <select
            className="fill"
            aria-label={`Fill open rows in ${groupCode(subject, number)}`}
            value=""
            disabled={pending !== undefined}
            onChange={(e) => void assign(open, e.target.value)}
          >
            <option value="">Give the {open.length} open to one tutor</option>
            {options}
          </select>
        )}
      </div>
    );
  }

  return (
    <Screen
      title="Assignments"
      sub={`Session ${session.number}`}
      top={
        <div className="counts">
          <Count n={needing.length} label={`${SUBJECTS[subject]} without a present tutor`} tone="red" />
        </div>
      }
    >
      <Seg label="Grade" options={GRADES} value={grade} onChange={setGrade} />
      <Seg label="Subject" options={[['math', 'Math'], ['english', 'English']]} value={subject} onChange={setSubject} />
      {!isOnline && <p className="mute">Connect to the internet to assign tutors, so two people can't overwrite each other.</p>}
      <p className="mute">
        The lists show only present tutors who are free in that slot. {present.length} {present.length === 1 ? 'tutor is' : 'tutors are'} present.
      </p>
      {problem && (
        <p role="alert" className="error">
          {problem}
        </p>
      )}
      <div className="tables">
        {[1, 2, 3].map((table) => {
          const here = data.assignments.filter((a) => a.grade === grade && a.subject === subject && tableOf(a.group) === table);
          const team = new Map(here.map((a) => [a.tutorId, shortName(a.tutorName)]));
          return (
            <section key={table}>
              <h2 className="group">
                <b>
                  {SUBJECTS[subject]} table {table}
                </b>
                <span>{[...team.values()].sort().join(', ') || 'No tutors yet'}</span>
              </h2>
              {group(table, 1)}
              {group(table, 2)}
            </section>
          );
        })}
      </div>
      {noGroup.length > 0 && (
        <p className="mute">
          {noGroup.length} {noGroup.length === 1 ? 'tutee has' : 'tutees have'} no {SUBJECTS[subject]} group yet, so they aren't listed here.
        </p>
      )}
      <p className="mute">A tutor is locked once their report is in.</p>
    </Screen>
  );
}
