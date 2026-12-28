import {
  FINISHED,
  missingAnswers,
  PARTICIPATION,
  PLAN_HELPED,
  reportFormSchema,
  toggleOption,
  UNDERSTANDING,
  WORKSHEET,
  type Question,
  type Readiness,
  type ReportDraft,
  type ReportForm,
  type SaveReport,
} from '@tpr/shared';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { z } from 'zod';
import { messageOf, post } from './api';
import { numbered, PickAny, PickOne } from './Choices';
import { newDraft, readDraft, removeDraft, writeDraft, type DraftPlace, type StoredDraft } from './drafts';
import { groupCode, lessonName, longDate, SUBJECTS, TIERS } from './labels';
import { ReportDetail } from './ReportDetail';
import { Loading, Screen } from './Screen';
import { useLoad } from './useLoad';

const savedSchema = z.object({ version: z.number() });

interface Props {
  account: string;
  versionId: number;
  tutorView: boolean;
}

/** T2 */
export function ReportScreen({ account, versionId, tutorView }: Props) {
  const { sessionId, tuteeId, subject } = useParams();
  const path = `/v/${versionId}/reports/${sessionId}/${tuteeId}/${subject}`;
  const { data: form, error, retry } = useLoad(path, reportFormSchema, tutorView);
  const back = `/v/${versionId}/reports?session=${sessionId}`;

  if (!form) {
    return (
      <Screen title="Report" back={back}>
        <Loading error={error} onRetry={retry} />
      </Screen>
    );
  }

  const { tutee, session } = form;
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
      {form.editing === 'closed' && form.report && (
        <>
          <ReportDetail report={form.report} picked={form.options.filter((o) => form.report?.optionIds.includes(o.id))} />
          <p className="mute">Editing closed on Monday.</p>
        </>
      )}
      {form.editing === 'not_yet' && <p>You can send this report from {longDate(session.heldOn)}.</p>}
      {form.editing === 'open' && form.lesson && (
        <Form form={form} lesson={form.lesson} place={place} tutorView={tutorView} back={back} />
      )}
    </Screen>
  );
}

function startingDraft(form: ReportForm, place: DraftPlace): StoredDraft {
  const stored = readDraft(place);
  if (stored) return stored;
  if (!form.report) return newDraft();
  const { id, version, submittedAt: _submittedAt, status: _status, ...answers } = form.report;
  return { id, openedAt: new Date().toISOString(), baseVersion: version, answers };
}

interface FormProps {
  form: ReportForm;
  lesson: NonNullable<ReportForm['lesson']>;
  place: DraftPlace;
  tutorView: boolean;
  back: string;
}

function Form({ form, lesson, place, tutorView, back }: FormProps) {
  const navigate = useNavigate();
  const [draft, setDraft] = useState(() => startingDraft(form, place));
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
    if (touched) setKept(writeDraft(place, draft));
    // `place` is rebuilt on every render but always means the same report.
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
    removeDraft(place);
    setTouched(false);
    setDraft(startingDraft(form, place));
  }

  async function submit() {
    const missing = missingAnswers(answers, form.options);
    if (missing.length > 0) {
      setError(`Still needed: ${missing.join(', ')}.`);
      errorRef.current?.scrollIntoView({ block: 'center' });
      return;
    }
    const submittedAt = new Date().toISOString();
    const body: SaveReport = {
      ...(answers as SaveReport), // missingAnswers checked that nothing required is null
      id: draft.id,
      sessionId: form.session.id,
      tuteeId: tutee.id,
      subject: form.subject,
      baseVersion: savedVersion,
      openedAt: draft.openedAt,
      submittedAt,
      sentAt: submittedAt,
    };
    setBusy(true);
    setError('');
    try {
      await post(`/v/${place.versionId}/reports`, body, savedSchema, tutorView);
      removeDraft(place);
      const message = `${report ? 'Changes saved' : 'Report sent'} for ${tutee.firstName}, ${SUBJECTS[form.subject]}.`;
      void navigate(back, { state: { message } });
    } catch (problem) {
      setError(messageOf(problem));
      setBusy(false);
    }
  }

  const activityIds = choices('activity').map((o) => o.id);
  const copyFrom = form.others
    .map((other) => ({
      ...other,
      activityIds: (readDraft({ ...place, ...other })?.answers.optionIds ?? other.activityIds).filter((id) => activityIds.includes(id)),
    }))
    .filter((other) => other.activityIds.length > 0)
    .slice(0, 3);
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
        {!hasActivity && copyFrom.length > 0 && (
          <div className="chips copy">
            {copyFrom.map((other) => (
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
        {report ? 'Save changes' : 'Submit report'}
      </button>
      <p className="mute">
        {kept
          ? 'Your answers are kept on this device until you send them.'
          : "This device couldn't keep a draft. Send the report before you leave this page."}
      </p>
    </>
  );
}
