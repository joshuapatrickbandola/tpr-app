import { assessmentListSchema, type AssessmentList, type RecordAssessment, type Tier } from '@tpr/shared';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { messageOf, send } from './api';
import { lessonName, SUBJECTS, TIERS } from './labels';
import { Loading, Screen } from './Screen';
import { useLoad } from './useLoad';

/** S8, the list */
export function Assessments({ versionId }: { versionId: number }) {
  const { data, error, retry } = useLoad(`/v/${versionId}/assessments`, assessmentListSchema, false);
  return (
    <Screen title="Tier assessments" sub="Finished all six lessons" back={`/v/${versionId}/today`}>
      {!data ? (
        <Loading error={error} onRetry={retry} />
      ) : data.length === 0 ? (
        <p>No one is waiting.</p>
      ) : (
        <ul className="list">
          {data.map((w) => (
            <li key={w.placementId}>
              <Link to={`${w.placementId}`} className="report-row">
                <span className="grow">
                  {w.lastName}, {w.firstName}
                  <span className="row-sub">{w.review ? 'Review first, then assess' : 'Ready to assess'}</span>
                </span>
                <span className={`tier ${w.tier}`}>{TIERS[w.tier]}</span>
                <span className="subject">{SUBJECTS[w.subject]}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Screen>
  );
}

/** S8, one tutee */
export function AssessmentScreen({ versionId }: { versionId: number }) {
  const { placementId } = useParams();
  const back = `/v/${versionId}/assessments`;
  const { data, error, retry } = useLoad(back, assessmentListSchema, false);
  const waiting = data?.find((w) => String(w.placementId) === placementId);
  if (!waiting) {
    return (
      <Screen title="Tier assessment" back={back}>
        {data ? <p>This tutee is no longer waiting for an assessment.</p> : <Loading error={error} onRetry={retry} />}
      </Screen>
    );
  }
  return (
    <Screen
      title={`${waiting.lastName}, ${waiting.firstName}`}
      sub={`${SUBJECTS[waiting.subject]} tier assessment, Grade ${waiting.grade}`}
      back={back}
    >
      <div className="fact">
        <span>Finished</span>
        <b>
          <span className={`tier ${waiting.tier}`} aria-hidden="true" />
          {TIERS[waiting.tier]}
        </b>
      </div>
      {waiting.review && (
        <div className="callout">
          <b>Review first</b>
          <span>Their tutor asked for a review of {waiting.review} before the assessment.</span>
        </div>
      )}
      <Choose waiting={waiting} back={back} />
    </Screen>
  );
}

function Choose({ waiting, back }: { waiting: AssessmentList[number]; back: string }) {
  const navigate = useNavigate();
  const [tier, setTier] = useState<Tier>();
  const [lesson, setLesson] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const option = waiting.options.find((o) => o.tier === tier);
  const start = option?.start ?? lesson;

  async function save() {
    const body: RecordAssessment = { placementId: waiting.placementId, tier: tier!, lesson: start };
    setBusy(true);
    setProblem('');
    try {
      await send(back, body);
      void navigate(back);
    } catch (failure) {
      setProblem(messageOf(failure));
      setBusy(false);
    }
  }

  return (
    <>
      <fieldset>
        <legend>Which tier did the assessment show?</legend>
        <div className="chips">
          {waiting.options.map((o) => (
            <button
              key={o.tier}
              type="button"
              className="chip"
              aria-pressed={tier === o.tier}
              onClick={() => {
                setTier(o.tier);
                setLesson(null);
              }}
            >
              {TIERS[o.tier]}
              {o.tier === waiting.tier && ', repeat this tier'}
            </button>
          ))}
        </div>
      </fieldset>
      {waiting.subject === 'math' && <p className="mute">The Math syllabus has no Advanced tier.</p>}
      {option?.start && (
        <p role="status">
          Starts at lesson {option.start} of 6: {lessonName(option.lessons[option.start - 1]!)}
        </p>
      )}
      {option && !option.start && (
        <fieldset>
          <legend>Which lesson should they start at?</legend>
          <p className="mute">They already had every module in this tier, so the app can't choose.</p>
          <div className="stack">
            {option.lessons.map((l, i) => (
              <button key={i} type="button" className="chip square" aria-pressed={lesson === i + 1} onClick={() => setLesson(i + 1)}>
                {i + 1}. {lessonName(l)}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      <p role="alert" className="error">
        {problem}
      </p>
      <button type="button" disabled={busy || start === null || !option} onClick={() => void save()}>
        Save assessment
      </button>
    </>
  );
}
