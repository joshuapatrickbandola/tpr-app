import { dependsOnGrade, FILE_KINDS, pathOf, saveObjectivesSchema, syllabusSchema, TIERS as TIER_ORDER, tiersFor, type Subject, type Syllabus, type SyllabusModule } from '@tpr/shared';
import { useState, type FormEvent } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router';
import { messageOf, send } from './api';
import { Files } from './Files';
import { lessonName, longDate, SUBJECTS, TIERS } from './labels';
import { Loading, Screen, Seg } from './Screen';
import { useLoad } from './useLoad';

const SUBJECT_TABS = [['math', SUBJECTS.math], ['english', SUBJECTS.english]] as const;
const GRADE_TABS = [[5, 'Grade 5'], [6, 'Grade 6']] as const;

/** `back` is for ERDA, who gets here from More. DLR has a tab. */
interface Props {
  versionId: number;
  back?: string | undefined;
}

const useSyllabus = (versionId: number, refresh = 0) => useLoad(`/v/${versionId}/modules`, syllabusSchema, false, { refresh });

/** The choices stay in the address, so going back from a module keeps them. */
function useFilter() {
  const [search, setSearch] = useSearchParams();
  const subject: Subject = search.get('subject') === 'english' ? 'english' : 'math';
  const tier = tiersFor(subject).find((t) => t === search.get('tier')) ?? null;
  const grade: 5 | 6 = search.get('grade') === '6' ? 6 : 5;
  const set = (changes: Record<string, string>) => setSearch({ ...Object.fromEntries(search), ...changes }, { replace: true });
  return { subject, tier, grade, set };
}

/** S11 */
export function SyllabusScreen({ versionId, back }: Props) {
  const { data, error, retry } = useSyllabus(versionId);
  const { subject, tier, grade, set } = useFilter();
  const { search } = useLocation();
  const backProp = back ? { back } : {};
  if (!data) {
    return (
      <Screen title="Modules" {...backProp}>
        <Loading error={error} onRetry={retry} />
      </Screen>
    );
  }

  const lessons = data.lessons.filter((l) => l.subject === subject);
  const byGrade = dependsOnGrade(lessons);
  const moduleOf = (id: number) => data.modules.find((m) => m.id === id)!;
  const rows = tier
    ? pathOf(lessons, tier, byGrade ? grade : null).map((l) => {
        const module = moduleOf(l.moduleId);
        return { key: l.lesson, module, title: `Lesson ${l.lesson}. ${lessonName({ moduleTitle: module.title, continued: l.continued })}`, tutees: l.tutees };
      })
    : data.modules.filter((m) => m.subject === subject).map((m) => ({ key: m.id, module: m, title: `${m.number}. ${m.title}`, tutees: m.tutees }));
  return (
    <Screen title="Modules" sub="The syllabus" {...backProp}>
      <Seg label="Subject" options={SUBJECT_TABS} value={subject} onChange={(s) => set({ subject: s, tier: '' })} />
      <div className="chips">
        <button type="button" className="chip" aria-pressed={!tier} onClick={() => set({ tier: '' })}>
          Full syllabus
        </button>
        {tiersFor(subject).map((t) => (
          <button key={t} type="button" className="chip" aria-pressed={tier === t} onClick={() => set({ tier: t })}>
            {TIERS[t]}
          </button>
        ))}
      </div>
      {tier && byGrade && <Seg label="Grade" options={GRADE_TABS} value={grade} onChange={(g) => set({ grade: String(g) })} />}
      <p className="mute">{tier ? 'The six lessons this tier takes, in order.' : 'Every module in order, with the tiers that use it.'}</p>
      <ul className="list">
        {rows.map(({ key, module, title, tutees }) => (
          <li key={key}>
            <Link to={String(module.id)} state={{ back: `/v/${versionId}/modules${search}` }} className="report-row">
              <span className="grow">
                {title}
                <span className="row-sub">
                  {count(tutees, 'tutee')} next{module.files.length < FILE_KINDS.length && ', PDFs missing'}
                  {module.feedback.length > 0 && `, ${module.feedback.length} feedback`}
                </span>
              </span>
              {!tier && <Dots data={data} module={module} />}
            </Link>
          </li>
        ))}
      </ul>
      {!tier && (
        <p className="mute">
          {tiersFor(subject)
            .map((t) => `${TIERS[t][0]} ${TIERS[t]}`)
            .join(', ')}
        </p>
      )}
    </Screen>
  );
}

function count(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function tiersUsing({ lessons }: Syllabus, module: SyllabusModule) {
  return TIER_ORDER.filter((t) => lessons.some((l) => l.moduleId === module.id && l.tier === t));
}

function Dots({ data, module }: { data: Syllabus; module: SyllabusModule }) {
  return (
    <span className="dots">
      {tiersUsing(data, module).map((t) => (
        <span key={t} className={`tier ${t}`} title={TIERS[t]}>
          <span aria-hidden="true">{TIERS[t][0]}</span>
          <span className="hidden">{TIERS[t]}</span>
        </span>
      ))}
    </span>
  );
}

/** S12 */
export function SyllabusModuleScreen({ versionId, canUpload, canWrite }: { versionId: number; canUpload: boolean; canWrite: boolean }) {
  const { moduleId } = useParams();
  const [changes, setChanges] = useState(0);
  const reload = () => setChanges((n) => n + 1);
  const { data, error, retry } = useSyllabus(versionId, changes);
  const back = (useLocation().state as { back?: string } | null)?.back ?? `/v/${versionId}/modules`;
  const module = data?.modules.find((m) => String(m.id) === moduleId);
  if (!data || !module) {
    return (
      <Screen title="Module" back={back}>
        {data ? <p>This module isn't in this version.</p> : <Loading error={error} onRetry={retry} />}
      </Screen>
    );
  }
  const { next } = data;
  return (
    <Screen title={module.title} sub={`${SUBJECTS[module.subject]} module ${module.number}`} back={back}>
      <div className="dots">
        {tiersUsing(data, module).map((t) => (
          <span key={t} className={`tier ${t}`}>
            {TIERS[t]}
          </span>
        ))}
      </div>
      <div className="fact">
        <b>{next ? `Print for Session ${next.number}, ${longDate(next.heldOn, false)}` : 'Print for the next session'}</b>
        <span>
          {module.tutees === 1 ? '1 student copy' : `${module.tutees} student copies`} and{' '}
          {module.tutors === 1 ? '1 tutor copy' : `${module.tutors} tutor copies`}
        </span>
        <span className="mute">Based on who is on this module now. It changes as reports and assignments come in.</span>
      </div>
      <Results data={data} module={module} />
      <section>
        <h2>Files</h2>
        <Files versionId={versionId} module={module} {...(canUpload && { onChange: reload })} />
      </section>
      <section>
        <h2>What tutees learn</h2>
        <Objectives versionId={versionId} module={module} canWrite={canWrite} onSaved={reload} />
      </section>
      <section>
        <h2>Tutor feedback</h2>
        {module.feedback.length === 0 && <p className="mute">No feedback yet.</p>}
        <FeedbackCards module={module} />
      </section>
    </Screen>
  );
}

function Objectives({ versionId, module, canWrite, onSaved }: { versionId: number; module: SyllabusModule; canWrite: boolean; onSaved: () => void }) {
  const { objectives } = module;
  /** What they are typing, and what was saved when they started. Null when not editing. */
  const [draft, setDraft] = useState<{ text: string; was: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    const checked = saveObjectivesSchema.safeParse({ objectives: draft.text.split('\n'), was: draft.was });
    if (!checked.success) return setProblem(checked.error.issues[0]!.message);
    setBusy(true);
    setProblem('');
    try {
      await send(`/v/${versionId}/modules/${module.id}/objectives`, checked.data, 'PUT');
      setDraft(null);
      onSaved();
    } catch (failure) {
      setProblem(messageOf(failure));
    }
    setBusy(false);
  }

  if (draft) {
    return (
      <form onSubmit={(e) => void save(e)}>
        <label>
          <span>
            Objectives <small>One per line</small>
          </span>
          <textarea rows={6} value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} autoFocus />
        </label>
        <p role="alert" className="error" hidden={!problem}>
          {problem}
        </p>
        <div className="two">
          <button type="submit" disabled={busy}>
            {busy ? 'Saving' : 'Save'}
          </button>
          <button
            type="button"
            className="alt"
            disabled={busy}
            onClick={() => {
              setDraft(null);
              setProblem('');
            }}
          >
            Cancel
          </button>
        </div>
      </form>
    );
  }
  return (
    <div className="stack">
      {objectives.length === 0 ? (
        <p className="mute">Not written yet.</p>
      ) : (
        <ul className="goals">
          {objectives.map((goal) => (
            <li key={goal}>{goal}</li>
          ))}
        </ul>
      )}
      {canWrite && (
        <button type="button" className="alt" onClick={() => setDraft({ text: objectives.join('\n'), was: objectives })}>
          {objectives.length === 0 ? 'Write objectives' : 'Edit objectives'}
        </button>
      )}
    </div>
  );
}

function Results({ data, module: { results } }: { data: Syllabus; module: SyllabusModule }) {
  if (results === 'none') return null;
  const title = <h2>How it went in Session {data.resultsFrom}</h2>;
  if (results === 'few') {
    return (
      <section>
        {title}
        <p className="mute">Results show once there are at least 3 reports, so nobody can tell who they are about.</p>
      </section>
    );
  }
  const { reports, finished, canDo, difficult } = results;
  const bars = [
    { label: 'Finished it', reports: finished },
    { label: 'Can do it', reports: canDo },
    ...difficult,
  ];
  return (
    <section>
      {title}
      {bars.map((bar, i) => (
        <div key={i} className="progress">
          <span>{bar.label}</span>
          <div aria-hidden="true">
            <i style={{ width: `${(bar.reports / reports) * 100}%` }} />
          </div>
          <b>
            {bar.reports}/{reports}
          </b>
        </div>
      ))}
      <p className="mute">
        From {reports} reports, without names.{difficult.length > 0 && ' The other rows are what tutees found difficult.'}
      </p>
    </section>
  );
}

function FeedbackCards({ module }: { module: SyllabusModule }) {
  return module.feedback.map((f, i) => (
    <div key={i} className="fact">
      <b>{f.tutorName}</b>
      <dl>
        {([['Unclear', f.unclear], ['Improve', f.improve], ['Worked well', f.worked]] as const).map(([label, answer]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{answer || 'No answer'}</dd>
          </div>
        ))}
      </dl>
    </div>
  ));
}

/** S13 */
export function FeedbackScreen({ versionId, back }: Props) {
  const { data, error, retry } = useSyllabus(versionId);
  const { subject, set } = useFilter();
  const modules = data?.modules.filter((m) => m.subject === subject && m.feedback.length > 0) ?? [];
  return (
    <Screen title="Module feedback" sub="From tutors" {...(back ? { back } : {})}>
      <Seg label="Subject" options={SUBJECT_TABS} value={subject} onChange={(s) => set({ subject: s })} />
      {!data ? (
        <Loading error={error} onRetry={retry} />
      ) : (
        <>
          {modules.length === 0 && <p>No feedback yet.</p>}
          {modules.map((m) => (
            <section key={m.id}>
              <h2>
                {m.number}. {m.title}
              </h2>
              <FeedbackCards module={m} />
            </section>
          ))}
        </>
      )}
    </Screen>
  );
}
