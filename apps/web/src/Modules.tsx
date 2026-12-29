import { hasFeedback, myModulesSchema, type FeedbackAnswers, type MyModule } from '@tpr/shared';
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { modulesPath } from './cache';
import { Files } from './Files';
import { SUBJECTS } from './labels';
import { Problems, useOutbox } from './Outbox';
import { savePdfs } from './pdfs';
import { Loading, Screen } from './Screen';
import { feedbackKey, isFeedback, readFeedback, submitFeedback, writeFeedbackDraft, type FeedbackEntry, type FeedbackPlace } from './store';
import { newestOwn, sync, useSync } from './sync';
import { useLoad } from './useLoad';

interface Props {
  account: string;
  versionId: number;
  tutorView: boolean;
}

function useMyModules({ account, versionId, tutorView }: Props) {
  const { saves } = useSync();
  const loaded = useLoad(modulesPath(versionId), myModulesSchema, tutorView, { refresh: saves, offline: { account, versionId } });
  const { data, saved } = loaded;
  useEffect(() => {
    if (data && !saved) void savePdfs({ account, versionId }, data);
  }, [data, saved, account, versionId]);
  return loaded;
}

/** T4 */
export function Modules(props: Props) {
  const { account, versionId } = props;
  const { data, error, retry } = useMyModules(props);
  const { state } = useLocation() as { state: { sent?: { id: number; title: string } } | null };
  const outbox = useOutbox(account).filter(isFeedback).filter((e) => e.versionId === versionId);
  const waiting = new Set(outbox.filter((e) => e.status === 'waiting').map((e) => e.feedback.moduleId));
  const now = data?.modules.filter((m) => m.tutees.length > 0) ?? [];
  const earlier = data?.modules.filter((m) => m.tutees.length === 0) ?? [];
  return (
    <Screen title="Modules" sub="For your tutees this session">
      {state?.sent && !outbox.some((e) => e.status !== 'waiting' && e.feedback.moduleId === state.sent!.id) && (
        <p role="status" className="saved">
          {waiting.has(state.sent.id)
            ? `Feedback on ${state.sent.title} is saved on this device and will send by itself.`
            : `Feedback sent on ${state.sent.title}.`}
        </p>
      )}
      <Problems entries={outbox} />
      {!data ? (
        <Loading error={error} onRetry={retry} />
      ) : (
        <>
          {now.length > 0 ? <Rows modules={now} waiting={waiting} /> : <p>No modules this session.</p>}
          {earlier.length > 0 && (
            <section>
              <h2>Earlier this round</h2>
              <Rows modules={earlier} waiting={waiting} />
            </section>
          )}
        </>
      )}
    </Screen>
  );
}

function Rows({ modules, waiting }: { modules: MyModule[]; waiting: Set<number> }) {
  return (
    <ul className="list">
      {modules.map((m) => {
        const status = waiting.has(m.id) ? ['Waiting', 'warn'] : m.feedback ? ['Feedback in', 'ok'] : ['No feedback', ''];
        return (
          <li key={m.id}>
            <Link to={String(m.id)} className="report-row">
              <span className="grow">
                {m.title}
                <span className="row-sub">{m.tutees.length > 0 ? m.tutees.join(', ') : `Module ${m.number}`}</span>
              </span>
              <span className={`status ${status[1]}`}>{status[0]}</span>
              <span className="subject">{SUBJECTS[m.subject]}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** T5 */
export function ModuleScreen(props: Props) {
  const { account, versionId } = props;
  const { moduleId } = useParams();
  const { data, error, retry } = useMyModules(props);
  const back = `/v/${versionId}/modules`;
  const module = data?.modules.find((m) => String(m.id) === moduleId);
  if (!data || !module || data.roundId === null) {
    return (
      <Screen title="Module" back={back}>
        {data ? <p>This module isn't on your list.</p> : <Loading error={error} onRetry={retry} />}
      </Screen>
    );
  }
  return (
    <Screen title={module.title} sub={`${SUBJECTS[module.subject]} module ${module.number}`} back={back}>
      <section>
        <h2>Review the material</h2>
        <Files versionId={versionId} module={module} account={account} />
      </section>
      <section>
        <h2>What tutees learn</h2>
        {module.objectives.length === 0 && <p className="mute">Not written yet.</p>}
        <ul className="goals">
          {module.objectives.map((goal) => (
            <li key={goal}>{goal}</li>
          ))}
        </ul>
      </section>
      <Feedback module={module} place={{ account, versionId, roundId: data.roundId, moduleId: module.id }} back={back} />
    </Screen>
  );
}

const QUESTIONS = [
  ['unclear', 'What was unclear, and why?'],
  ['improve', 'How could the module improve?'],
  ['worked', 'What worked well?'],
] as const;
const EMPTY: FeedbackAnswers = { unclear: '', improve: '', worked: '' };

interface Start {
  answers: FeedbackAnswers;
  baseVersion: number;
  entry?: FeedbackEntry;
}

/** Starts from the newest answers: a draft, then the outbox, then what is saved. */
function Feedback({ module, place, back }: { module: MyModule; place: FeedbackPlace; back: string }) {
  const [start, setStart] = useState<Start>();
  const { feedback } = module;
  useEffect(() => {
    const saved: Start = { answers: feedback ?? EMPTY, baseVersion: feedback?.version ?? 0 };
    // Storage can be blocked. The form still works then, but can't keep anything.
    void readFeedback(place)
      .then(({ draft, entry }) => {
        const mine = draft ?? entry?.feedback;
        setStart({ ...(mine ? pick(mine) : saved), ...(entry && { entry }) });
      })
      .catch(() => setStart(saved));
    // Only once. New data arriving later must not replace what they are typing.
  }, []);
  return start ? <Form module={module} place={place} back={back} start={start} /> : <p role="status">Loading.</p>;
}

function pick({ unclear, improve, worked, baseVersion }: FeedbackAnswers & { baseVersion: number }): Start {
  return { answers: { unclear, improve, worked }, baseVersion };
}

function Form({ module, place, back, start }: { module: MyModule; place: FeedbackPlace; back: string; start: Start }) {
  const navigate = useNavigate();
  const [answers, setAnswers] = useState(start.answers);
  const [touched, setTouched] = useState(false);
  const [kept, setKept] = useState(true); // the device could store the draft
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const own = newestOwn(useSync(), feedbackKey(place), start.baseVersion);
  const { feedback } = module;
  // Something newer was saved on another device. They see it here, so saving can replace it.
  const isOlder = feedback !== null && feedback.version > own;
  const baseVersion = isOlder ? feedback.version : own;

  useEffect(() => {
    if (touched) writeFeedbackDraft(place, { ...answers, baseVersion: own }).then(() => setKept(true), () => setKept(false));
  }, [answers, touched, own]);

  async function save() {
    if (!hasFeedback(answers)) return setError('Answer at least one question.');
    setBusy(true);
    try {
      await submitFeedback(place, module.title, {
        ...answers,
        moduleId: place.moduleId,
        roundId: place.roundId,
        baseVersion,
        submittedAt: new Date().toISOString(),
      });
    } catch {
      setError("This device couldn't save your feedback. Free up some storage, then try again.");
      return setBusy(false);
    }
    void sync.syncNow(place.account);
    void navigate(back, { state: { sent: { id: module.id, title: module.title } } });
  }

  return (
    <section className="answers">
      <h2>Your feedback, once per module</h2>
      {isOlder && (
        <div className="callout">
          <b>You saved newer feedback on another device</b>
          {QUESTIONS.filter(([key]) => feedback[key]).map(([key, question]) => (
            <span key={key}>
              {question} {feedback[key]}
            </span>
          ))}
          <span>Saving here replaces it.</span>
          <button type="button" className="plain" onClick={() => {
            setTouched(true);
            setAnswers({ unclear: feedback.unclear, improve: feedback.improve, worked: feedback.worked });
          }}>
            Use the newer answers
          </button>
        </div>
      )}
      {QUESTIONS.map(([key, question]) => (
        <label key={key}>
          <span>{question}</span>
          <textarea
            value={answers[key]}
            maxLength={4000}
            onChange={(e) => {
              setTouched(true);
              setError('');
              setAnswers({ ...answers, [key]: e.target.value });
            }}
          />
        </label>
      ))}
      <p role="alert" className="error">
        {error}
      </p>
      <button type="button" disabled={busy} onClick={() => void save()}>
        {feedback || start.entry ? 'Save changes' : 'Save feedback'}
      </button>
      <p className="mute">
        {kept
          ? 'DLR and ERDA can read this with your name. Your answers are kept on this device until you save them.'
          : "This device couldn't keep a draft. Save your feedback before you leave this page."}
      </p>
    </section>
  );
}
