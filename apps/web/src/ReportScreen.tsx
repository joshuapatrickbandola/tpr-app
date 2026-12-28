import {
  FINISHED,
  missingAnswers,
  PARTICIPATION,
  PLAN_HELPED,
  reportAnswersSchema,
  reportEditing,
  reportFormSchema,
  reportStatus,
  toggleOption,
  UNDERSTANDING,
  WORKSHEET,
  type Question,
  type Readiness,
  type ReportAnswers,
  type ReportDraft,
  type ReportForm,
  type SaveReport,
  type Subject,
} from '@tpr/shared';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { timesOf } from './cache';
import { numbered, PickAny, PickOne } from './Choices';
import { groupCode, lessonName, longDate, SUBJECTS, TIERS } from './labels';
import { ReportDetail } from './ReportDetail';
import { Loading, Screen } from './Screen';
import { forget, newDraft, readLocal, submitReport, writeDraft, type OutboxEntry, type Place, type StoredDraft } from './store';
import { sync } from './sync';
import { useLoad } from './useLoad';

interface Props {
  account: string;
  versionId: number;
  tutorView: boolean;
}

/** T2 */
export function ReportScreen({ account, versionId, tutorView }: Props) {
  const { sessionId, tuteeId, subject } = useParams();
  const path = `/v/${versionId}/reports/${sessionId}/${tuteeId}/${subject}`;
  const { data: form, saved, error, retry } = useLoad(path, reportFormSchema, tutorView, {
    offline: { account, versionId },
    keepFirst: true,
  });
  const back = `/v/${versionId}/reports?session=${sessionId}`;

  if (!form) {
    return (
      <Screen title="Report" back={back}>
        <Loading error={error} onRetry={retry} />
      </Screen>
    );
  }

  const { tutee, session } = form;
  // A saved form can be days old, so work out again whether it is open.
  const editing = saved ? reportEditing(timesOf(session), form.report !== null, new Date()) : form.editing;
  const place = { account, versionId, sessionId: session.id, tuteeId: tutee.id, subject: form.subject };
  return (
    <Screen
      title={`${tutee.lastName}, ${tutee.firstName}`}
      sub={`Session ${session.number}, Grade ${tutee.grade}, ${SUBJECTS[form.subject]} group ${groupCode(form.subject, form.group)}, Slot ${form.slot}`}
      back={back}
    >
      {form.lesson ? (
        <div className="fact">
          <span className={`tier ${form.lesson.tier}`}>
            {SUBJECTS[form.subject]}, {TIERS[form.lesson.tier]}, lesson {form.lesson.number} of 6
          </span>
          <b>{lessonName(form.lesson)}</b>
        </div>
      ) : (
        <p>This tutee has no tier in {SUBJECTS[form.subject]} yet. Ask ERDA to set one before you send a report.</p>
      )}
      {tutee.healthNote && (
        <div className="callout">
          <b>Health note</b>
          <span>{tutee.healthNote}</span>
        </div>
      )}
      {editing === 'closed' && form.report && (
        <>
          <ReportDetail report={form.report} picked={form.options.filter((o) => form.report?.optionIds.includes(o.id))} />
          <p className="mute">Editing closed on Monday.</p>
        </>
      )}
      {editing === 'not_yet' && <p>You can send this report from {longDate(session.heldOn)}.</p>}
      {editing === 'open' && form.lesson && (
        <Form form={form} lesson={form.lesson} place={place} back={back} />
      )}
    </Screen>
  );
}

interface Local {
  start: StoredDraft;
  /** A submitted report that isn't saved on the server yet. */
  entry?: OutboxEntry;
  copyFrom: { tuteeId: string; firstName: string; subject: Subject; activityIds: number[] }[];
}

/** Starts from the newest answers: a draft, then the outbox, then the saved report. */
async function loadLocal(form: ReportForm, place: Place): Promise<Local> {
  const { draft, entry } = await readLocal(place);
  const activityIds = form.options.filter((o) => o.question === 'activity').map((o) => o.id);
  const others = await Promise.all(
    form.others.map(async (other) => {
      const local = await readLocal({ ...place, tuteeId: other.tuteeId, subject: other.subject });
      const picked = local.draft?.answers.optionIds ?? local.entry?.report.optionIds ?? other.activityIds;
      return { ...other, activityIds: picked.filter((id) => activityIds.includes(id)) };
    }),
  );
  return {
    start: draft ?? (entry ? draftOf(entry.report) : savedDraft(form)),
    ...(entry && { entry }),
    copyFrom: others.filter((other) => other.activityIds.length > 0).slice(0, 3),
  };
}

function draftOf({ id, openedAt, baseVersion, ...rest }: SaveReport): StoredDraft {
  return { id, openedAt: openedAt ?? new Date().toISOString(), baseVersion, answers: reportAnswersSchema.parse(rest) };
}

function savedDraft({ report }: ReportForm): StoredDraft {
  if (!report) return newDraft();
  return {
    id: report.id,
    openedAt: new Date().toISOString(),
    baseVersion: report.version,
    answers: reportAnswersSchema.parse(report),
  };
}

interface FormProps {
  form: ReportForm;
  lesson: NonNullable<ReportForm['lesson']>;
  place: Place;
  back: string;
}

/** Waits for what this device has, so the form never starts from the wrong answers. */
function Form(props: FormProps) {
  const { form, place } = props;
  const [local, setLocal] = useState<Local>();
  useEffect(() => {
    // Storage can be blocked. The form still works then, but can't keep anything.
    void loadLocal(form, place)
      .catch(() => ({ start: savedDraft(form), copyFrom: [] }))
      .then(setLocal);
    // `place` is rebuilt on every render but always means the same report as `form`.
  }, [form]);
  if (!local) return <p role="status">Loading.</p>;

  const times = timesOf(form.session);
  const { entry } = local;
  if (entry?.status === 'waiting' && new Date() > times.extendedUntil) {
    const { report } = entry;
    const status = reportStatus(times, { isDue: true, submittedAt: new Date(report.submittedAt) }, new Date());
    return (
      <>
        <ReportDetail report={{ ...report, status }} picked={form.options.filter((o) => report.optionIds.includes(o.id))} />
        <p className="mute">Editing closed on Monday. This report is waiting to send.</p>
      </>
    );
  }
  return <Answers {...props} local={local} />;
}

function Answers({ form, lesson, place, back, local }: FormProps & { local: Local }) {
  const navigate = useNavigate();
  const [draft, setDraft] = useState(local.start);
  const [touched, setTouched] = useState(false);
  const [kept, setKept] = useState(true); // the device could store the draft
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const { answers } = draft;
  const { tutee, report } = form;
  const savedVersion = report?.version ?? 0;
  const outdated = draft.baseVersion !== savedVersion;

  useEffect(() => {
    if (touched) writeDraft(place, draft).then(() => setKept(true), () => setKept(false));
  }, [draft, touched]);
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: 'center' });
  }, [error]);

  function change(changes: Partial<ReportDraft>) {
    setTouched(true);
    setError('');
    setDraft((d) => ({ ...d, answers: { ...d.answers, ...changes } }));
  }
  const toggle = (id: number) => change({ optionIds: toggleOption(answers.optionIds, id, form.options) });
  const choices = (question: Question) =>
    form.options
      .filter((o) => o.question === question)
      .map((o) => ({ id: o.id, label: o.label, disabled: o.needsAssignments && !tutee.assignmentsAllowed }));
  const pickAny = (question: Question) => ({ options: choices(question), picked: answers.optionIds, onToggle: toggle });

  function startFromSaved() {
    void forget(place);
    setTouched(false);
    setDraft(savedDraft(form));
  }

  async function submit() {
    const missing = missingAnswers(answers, form.options);
    if (missing.length > 0) {
      setError(`Still needed: ${missing.join(', ')}.`);
      errorRef.current?.scrollIntoView({ block: 'center' });
      return;
    }
    setBusy(true);
    setError('');
    const answered = answers as ReportAnswers; // missingAnswers checked that nothing required is null
    try {
      await submitReport(place, `${tutee.lastName}, ${tutee.firstName}`, {
        ...answered,
        id: draft.id,
        sessionId: form.session.id,
        tuteeId: tutee.id,
        subject: form.subject,
        baseVersion: savedVersion,
        openedAt: draft.openedAt,
        submittedAt: new Date().toISOString(),
      });
    } catch {
      setError("This device couldn't save the report. Free up some storage, then try again.");
      setBusy(false);
      return;
    }
    void sync.syncNow(place.account);
    const sent = { sessionId: form.session.id, tuteeId: tutee.id, subject: form.subject, firstName: tutee.firstName };
    void navigate(back, { state: { sent } });
  }

  const activityIds = choices('activity').map((o) => o.id);
  const hasActivity = answers.optionIds.some((id) => activityIds.includes(id));

  const readyOptions: { value: Readiness; label: string }[] = lesson.next
    ? [
        { value: 'yes', label: `Yes, move to ${lessonName(lesson.next)}` },
        { value: 'review', label: 'Yes, but needs a refresher on this module first' },
        { value: 'no', label: 'No, stay on this module' },
      ]
    : [
        { value: 'yes', label: 'Yes, this was the last lesson in the tier' },
        { value: 'review', label: 'Yes, but review this module before the assessment' },
        { value: 'no', label: 'No, stay on this module' },
      ];

  return (
    <>
      {outdated && (
        <div className="callout">
          <b>This report changed after you started</b>
          <span>Your unsent answers are below. Sending them replaces the saved report.</span>
          <button type="button" className="plain" onClick={startFromSaved}>
            Use the saved report instead
          </button>
        </div>
      )}
      {form.lastPlan.length > 0 && (
        <div className="callout pale">
          <b>Last session's plan</b>
          <span>{form.lastPlan.join(', ')}</span>
          <PickOne
            question="Did it help?"
            options={numbered(PLAN_HELPED)}
            value={answers.lastPlanHelped}
            onPick={(lastPlanHelped) => change({ lastPlanHelped })}
            optional
          />
        </div>
      )}

      <h2 className="part">The lesson</h2>
      <PickAny question="What did you do?" hint="Pick any" {...pickAny('activity')}>
        {!hasActivity && local.copyFrom.length > 0 && (
          <div className="chips copy">
            {local.copyFrom.map((other) => (
              <button
                key={`${other.tuteeId} ${other.subject}`}
                type="button"
                className="chip dashed"
                onClick={() => change({ optionIds: [...answers.optionIds, ...other.activityIds] })}
              >
                Copy from {other.firstName}
              </button>
            ))}
          </div>
        )}
      </PickAny>
      <PickOne
        question="How much of the module did you finish?"
        options={numbered(FINISHED)}
        value={answers.finished}
        onPick={(finished) => change({ finished })}
      />
      <PickOne
        question="How did the worksheet go?"
        options={numbered(WORKSHEET)}
        value={answers.worksheet}
        onPick={(worksheet) => change({ worksheet })}
        optional
      />

      <h2 className="part">The tutee</h2>
      <PickOne
        question="How well can they do this lesson now?"
        options={numbered(UNDERSTANDING)}
        value={answers.understanding}
        onPick={(understanding) => change({ understanding })}
      />
      <PickOne
        question="Participation"
        options={numbered(PARTICIPATION)}
        value={answers.participation}
        onPick={(participation) => change({ participation })}
        wide
      />
      <PickAny question="What was difficult?" hint="Optional, pick any" {...pickAny('difficulty')} />
      <PickAny question="What helped them learn?" hint="Optional, pick any" {...pickAny('helped')} />
      <PickAny question="How did they seem today?" hint="Optional, pick any" {...pickAny('mood')} />

      <h2 className="part">What's next</h2>
      <PickAny question="Suggested interventions" hint="Optional, pick any" {...pickAny('intervention')}>
        {!tutee.assignmentsAllowed && <p className="mute">{tutee.firstName}'s family asked for no assignments.</p>}
      </PickAny>
      <PickOne
        question={lesson.next ? 'Ready for the next module?' : 'Ready for the tier assessment?'}
        options={readyOptions}
        value={answers.ready}
        onPick={(ready) => change({ ready })}
        wide
      />
      {answers.ready === 'yes' && answers.understanding !== null && answers.understanding >= 2 && (
        <p className="callout" role="status">
          You said they still need a lot of help. Would moving up with a refresher fit better?
        </p>
      )}
      <PickAny question="Should a deputy follow up on anything?" hint="Optional, pick any" {...pickAny('follow_up')} />
      <label>
        <span>
          Notes <small>Optional</small>
        </span>
        <textarea value={answers.notes} maxLength={4000} onChange={(event) => change({ notes: event.target.value })} />
      </label>

      <p role="alert" className="error" ref={errorRef}>
        {error}
      </p>
      <button type="button" disabled={busy} onClick={() => void submit()}>
        {report || local.entry ? 'Save changes' : 'Submit report'}
      </button>
      <p className="mute">
        {kept
          ? 'Your answers are kept on this device until you submit them.'
          : "This device couldn't keep a draft. Submit the report before you leave this page."}
      </p>
    </>
  );
}
