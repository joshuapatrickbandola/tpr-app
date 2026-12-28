import { searchNames, type Presence } from '@tpr/shared';
import { useRef, useState } from 'react';

const SHOWN = 6;

export interface TutorMark {
  id: string;
  name: string;
  /** Has tutees in this half. */
  assigned: boolean;
  status: Presence | null;
  /** What the next tap builds on. */
  version: number;
  waiting: boolean;
}

/** The tutor side of S2, for one half. A search, because there are over 100 names. */
export function TutorMarks({ tutors, onMark }: { tutors: TutorMark[]; onMark: (tutor: TutorMark, status: Presence) => void }) {
  const [text, setText] = useState('');
  const [marked, setMarked] = useState('');
  const box = useRef<HTMLInputElement>(null);
  const found = searchNames(tutors, text);
  const present = tutors.filter((t) => t.status === 'present');
  const missing = tutors.filter((t) => t.assigned && t.status !== 'present');

  function pick(tutor: TutorMark) {
    onMark(tutor, 'present');
    setMarked(tutor.name);
    setText('');
    box.current?.focus({ preventScroll: true }); // ready for the next name
  }

  return (
    <>
      <label>
        Search tutors
        <input
          ref={box}
          type="search"
          autoComplete="off"
          placeholder="Type a name, then tap it"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setMarked('');
          }}
        />
      </label>
      <p role="status" className="saved" hidden={!marked}>
        {marked && `${marked} is present.`}
      </p>
      {text.trim() !== '' && (
        <div>
          {found.length === 0 && <p>No tutor by that name.</p>}
          <ul className="list">
            {found.slice(0, SHOWN).map((t) => (
              <li key={t.id}>
                {t.status === 'present' ? (
                  <div className="report-row">
                    <span className="grow">{t.name}</span>
                    <span className="status ok">Present</span>
                  </div>
                ) : (
                  <button type="button" className="report-row" onClick={() => pick(t)}>
                    <span className="grow">{t.name}</span>
                    <span className="status warn">Mark present</span>
                  </button>
                )}
              </li>
            ))}
          </ul>
          {found.length > SHOWN && <p className="mute">{found.length - SHOWN} more. Keep typing to narrow it down.</p>}
        </div>
      )}
      <div className="tables">
        {missing.length > 0 && (
          <section>
            <h2 className="group">
              Assigned, but not marked present<span>{missing.length}</span>
            </h2>
            <ul className="list">
              {missing.map((t) => (
                <Row key={t.id} tutor={t} note={t.status === 'absent' ? 'Marked absent' : ''} action="Mark present" onTap={() => onMark(t, 'present')} />
              ))}
            </ul>
          </section>
        )}
        <section>
          <h2 className="group">
            Present
            <span>
              {present.length} of {tutors.length} tutors
            </span>
          </h2>
          {present.length === 0 && <p>No one marked yet. Search a name above.</p>}
          <ul className="list">
            {present.map((t) => (
              <Row key={t.id} tutor={t} note="" action="Remove" onTap={() => onMark(t, 'absent')} />
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}

function Row({ tutor, note, action, onTap }: { tutor: TutorMark; note: string; action: string; onTap: () => void }) {
  const sub = tutor.waiting ? 'Waiting to send' : note;
  return (
    <li className="report-row">
      <span className="grow">
        {tutor.name}
        {sub && <span className="row-sub">{sub}</span>}
      </span>
      <div className="marks">
        <button type="button" aria-label={`${action}: ${tutor.name}`} onClick={onTap}>
          {action}
        </button>
      </div>
    </li>
  );
}
