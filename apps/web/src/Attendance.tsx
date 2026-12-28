import { boardSchema, firstGroup, type BoardTutee, type Presence, type Subject } from '@tpr/shared';
import { useEffect, useState } from 'react';
import { boardPath } from './cache';
import { groupCode, SUBJECTS } from './labels';
import { Problems, useOutbox } from './Outbox';
import { Count, Loading, Screen } from './Screen';
import { entryKey, isMark, markKey, submitMarks } from './store';
import { newestOwn, sync, useSync } from './sync';
import { Initials } from './Tutees';
import { TutorMarks, type TutorMark } from './TutorMarks';
import { useLoad } from './useLoad';

const EVERY = 30_000; // others are marking at the same time
const FIRST_GROUPS: { subject: Subject; group: number }[] = [1, 2, 3, 4, 5, 6].map((group) => ({
  subject: group <= 3 ? 'math' : 'english',
  group,
}));
const WORDS = { present: 'Present', absent: 'Absent' };

/** What the screen shows for a tutee, counting taps the server hasn't confirmed. */
interface Mark {
  tutee: BoardTutee;
  status: Presence | null;
  /** What the next tap builds on. */
  version: number;
  waiting: boolean;
}

/** S2 */
export function Attendance({ account, versionId }: { account: string; versionId: number }) {
  const state = useSync();
  const [tick, setTick] = useState(0);
  const [tab, setTab] = useState<'tutees' | 'tutors'>('tutees');
  const [grade, setGrade] = useState<5 | 6>(() => (new Date(Date.now() + 8 * 3_600_000).getUTCHours() < 12 ? 5 : 6)); // Manila time
  const outbox = useOutbox(account).filter(isMark).filter((e) => e.versionId === versionId);
  const { data, error, retry } = useLoad(boardPath(versionId), boardSchema, false, {
    refresh: state.saves + tick,
    offline: { account, versionId },
  });
  useEffect(() => {
    const timer = setInterval(() => document.visibilityState === 'visible' && setTick((n) => n + 1), EVERY);
    return () => clearInterval(timer);
  }, []);

  if (!data) {
    return (
      <Screen title="Attendance">
        <Loading error={error} onRetry={retry} />
      </Screen>
    );
  }
  const { session } = data;
  if (!session) {
    return (
      <Screen title="Attendance">
        <p>No sessions yet. ERDA adds the first one.</p>
      </Screen>
    );
  }

  const pending = new Map(outbox.filter((e) => e.status === 'waiting').map((e) => [entryKey(e), e.mark.status]));
  /** Puts this device's own taps over what the list says. */
  function latest(key: string, status: Presence | null, version: number) {
    const recent = state.marks.get(key); // saved a moment ago, so the list may not have it yet
    const isNewer = recent !== undefined && recent.version > version;
    return {
      isNewer,
      status: pending.get(key) ?? (isNewer ? recent.status : status),
      version: newestOwn(state, key, version),
      waiting: pending.has(key),
    };
  }

  const marks = data.tutees
    .filter((t) => t.grade === grade)
    .map((tutee): Mark => {
      const key = markKey(session.id, tutee.id);
      const { isNewer, ...now } = latest(key, tutee.status, tutee.version);
      return { tutee: isNewer ? { ...tutee, conflict: null } : tutee, ...now };
    });
  const tutors = data.tutors.map((tutor): TutorMark => {
    const mark = tutor.marks.find((m) => m.grade === grade);
    const { isNewer: _, ...now } = latest(markKey(session.id, tutor.id, grade), mark?.status ?? null, mark?.version ?? 0);
    return { id: tutor.id, name: tutor.name, assigned: tutor.assigned.includes(grade), ...now };
  });
  const missing = tutors.filter((t) => t.assigned && t.status !== 'present').length;
  const unmarked = marks.filter((m) => m.status === null);

  function send(items: Parameters<typeof submitMarks>[1]) {
    void submitMarks({ account, versionId }, items).then(
      () => sync.syncNow(account),
      () => window.alert("This device couldn't save that. Free up some storage, then try again."),
    );
  }

  function save(changes: Mark[], status: Presence) {
    const markedAt = new Date().toISOString();
    send(
      changes.map(({ tutee, version }) => ({
        name: `${tutee.lastName}, ${tutee.firstName}`,
        kind: 'attendance',
        mark: { sessionId: session!.id, tuteeId: tutee.id, status, baseVersion: version, markedAt },
      })),
    );
  }

  function saveTutor({ id, name, version }: TutorMark, status: Presence) {
    const mark = { sessionId: session!.id, tutorId: id, grade, status, baseVersion: version, markedAt: new Date().toISOString() };
    send([{ name, kind: 'tutorAttendance', mark }]);
  }

  const groups = FIRST_GROUPS.map((place) => ({
    name: `${SUBJECTS[place.subject]} ${groupCode(place.subject, place.group)}`,
    marks: marks.filter(({ tutee }) => {
      const first = firstGroup(tutee);
      return first?.subject === place.subject && first.group === place.group;
    }),
  }));
  groups.push({ name: 'No Slot 1 group yet', marks: marks.filter(({ tutee }) => firstGroup(tutee) === null) });

  return (
    <Screen
      title="Attendance"
      sub={`Session ${session.number}, works offline`}
      top={
        <div className="counts">
          {tab === 'tutors' ? (
            <Count n={missing} label="assigned, not here" tone="red" />
          ) : (
            <>
              <Count n={marks.filter((m) => m.status === 'absent').length} label="absent" tone="red" />
              <Count n={unmarked.length} label="not marked" tone="yellow" />
            </>
          )}
        </div>
      }
    >
      <div className="seg" role="group" aria-label="Grade">
        {([5, 6] as const).map((g) => (
          <button key={g} type="button" aria-pressed={grade === g} onClick={() => setGrade(g)}>
            Grade {g}, {g === 5 ? 'morning' : 'afternoon'}
          </button>
        ))}
      </div>
      <div className="seg" role="group" aria-label="Who to mark">
        <button type="button" aria-pressed={tab === 'tutees'} onClick={() => setTab('tutees')}>
          Tutees
        </button>
        <button type="button" aria-pressed={tab === 'tutors'} onClick={() => setTab('tutors')}>
          Tutors
        </button>
      </div>
      <Problems entries={outbox} />
      {tab === 'tutors' ? <TutorMarks key={grade} tutors={tutors} onMark={saveTutor} /> : tuteeMarks()}
    </Screen>
  );

  function tuteeMarks() {
    return (
      <>
        <p className="mute">Grouped by where they sit in Slot 1. Marking once covers both slots.</p>
        {unmarked.length > 0 && (
          <button type="button" className="alt" onClick={() => save(unmarked, 'present')}>
            Mark {unmarked.length === marks.length ? `all ${marks.length}` : `the other ${unmarked.length}`} present
          </button>
        )}
        <div className="tables">
          {groups
            .filter((g) => g.marks.length > 0)
            .map((g) => (
              <section key={g.name}>
                <h2 className="group">
                  {g.name}
                  <span>
                    {g.marks.filter((m) => m.status === 'present').length} of {g.marks.length} present
                  </span>
                </h2>
                <ul className="list">
                  {g.marks.map((m) => (
                    <Row key={m.tutee.id} mark={m} onMark={(status) => save([m], status)} />
                  ))}
                </ul>
              </section>
            ))}
        </div>
      </>
    );
  }
}

function Row({ mark: { tutee, status, waiting }, onMark }: { mark: Mark; onMark: (status: Presence) => void }) {
  const name = `${tutee.lastName}, ${tutee.firstName}`;
  if (tutee.conflict && tutee.status && !waiting) {
    const second = tutee.status === 'present' ? 'absent' : 'present';
    return (
      <li className="report-row disputed">
        <span className="grow">
          {name}
          <span className="row-sub">
            {tutee.conflict.firstBy} marked {WORDS[tutee.status]}. {tutee.conflict.secondBy} marked {WORDS[second]}.
          </span>
        </span>
        <div className="marks">
          <button type="button" aria-label={`${name} was present`} onClick={() => onMark('present')}>
            Was present
          </button>
          <button type="button" aria-label={`${name} was absent`} onClick={() => onMark('absent')}>
            Was absent
          </button>
        </div>
      </li>
    );
  }
  return (
    <li className="report-row">
      <Initials tutee={tutee} />
      <span className="grow">
        {name}
        {waiting ? <span className="row-sub">Waiting to send</span> : !status && <span className="row-sub">Not marked</span>}
      </span>
      <div className="marks">
        {(['present', 'absent'] as const).map((choice) => (
          <button
            key={choice}
            type="button"
            aria-label={`${name} ${choice}`}
            aria-pressed={status === choice}
            onClick={() => status !== choice && onMark(choice)}
          >
            {WORDS[choice]}
          </button>
        ))}
      </div>
    </li>
  );
}
