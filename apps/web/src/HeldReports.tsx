import { heldReportsSchema } from '@tpr/shared';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { messageOf, send } from './api';
import { lessonName, SUBJECTS, TIERS } from './labels';
import { ReportDetail } from './ReportDetail';
import { Loading, Screen } from './Screen';
import { useLoad } from './useLoad';

/** Reports sent after the tutee went to another tutor */
export function HeldReports({ versionId }: { versionId: number }) {
  const { data, error, retry } = useLoad(`/v/${versionId}/held-reports`, heldReportsSchema, false);
  return (
    <Screen title="Held reports" sub="Sent after the tutee went to another tutor" back={`/v/${versionId}/today`}>
      {!data ? (
        <Loading error={error} onRetry={retry} />
      ) : data.length === 0 ? (
        <p>No reports are held.</p>
      ) : (
        <ul className="list">
          {data.map((h) => (
            <li key={h.id}>
              <Link to={h.id} className="report-row">
                <span className="grow">
                  {h.tutee.lastName}, {h.tutee.firstName}
                  <span className="row-sub">
                    Session {h.session}, from {h.tutorName}
                  </span>
                </span>
                <span className="subject">{SUBJECTS[h.subject]}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Screen>
  );
}

export function HeldReportScreen({ versionId }: { versionId: number }) {
  const { heldId } = useParams();
  const back = `/v/${versionId}/held-reports`;
  const { data, error, retry } = useLoad(back, heldReportsSchema, false);
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const held = data?.find((h) => h.id === heldId);
  if (!held) {
    return (
      <Screen title="Held report" back={back}>
        {data ? <p>This report has already been decided.</p> : <Loading error={error} onRetry={retry} />}
      </Screen>
    );
  }

  async function decide(accept: boolean) {
    if (!accept && !window.confirm(`Dismiss this report from ${held!.tutorName}? This can't be undone.`)) return;
    setBusy(true);
    setProblem('');
    try {
      await send(`${back}/${held!.id}`, { accept });
      void navigate(back);
    } catch (failure) {
      setProblem(messageOf(failure));
      setBusy(false);
    }
  }

  const { tutee, lesson, tutorName, assignedTo } = held;
  return (
    <Screen title={`${tutee.lastName}, ${tutee.firstName}`} sub={`Session ${held.session}, ${SUBJECTS[held.subject]}, held report`} back={back}>
      <div className="callout">
        <b>{assignedTo && assignedTo !== tutorName ? `${assignedTo} has this tutee now` : 'Decide what to do with this report'}</b>
        <span>
          {held.blocked ??
            `If you accept, this becomes the tutee's report for Session ${held.session}, and ${tutorName} becomes their tutor for that session.`}
        </span>
      </div>
      {lesson && (
        <div className="fact">
          <span className={`tier ${lesson.tier}`}>
            {SUBJECTS[held.subject]}, {TIERS[lesson.tier]}, lesson {lesson.number} of 6
          </span>
          <b>{lessonName(lesson)}</b>
        </div>
      )}
      <ReportDetail report={held.report} picked={held.picked} tutorName={tutorName} />
      <p role="alert" className="error">
        {problem}
      </p>
      {!held.blocked && (
        <button type="button" disabled={busy} onClick={() => void decide(true)}>
          Accept report
        </button>
      )}
      <button type="button" className="alt" disabled={busy} onClick={() => void decide(false)}>
        Dismiss report
      </button>
    </Screen>
  );
}
