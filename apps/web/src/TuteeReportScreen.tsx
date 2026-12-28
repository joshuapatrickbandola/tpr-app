import { tuteeReportSchema } from '@tpr/shared';
import { useParams } from 'react-router';
import { lessonName, SUBJECTS, TIERS } from './labels';
import { ReportDetail } from './ReportDetail';
import { Loading, Screen } from './Screen';
import { useLoad } from './useLoad';

/** P2 */
export function TuteeReportScreen({ versionId, tutorView }: { versionId: number; tutorView: boolean }) {
  const { tuteeId, sessionId, subject } = useParams();
  const back = `/v/${versionId}/tutees/${tuteeId}`;
  const { data, error, retry } = useLoad(`${back}/reports/${sessionId}/${subject}`, tuteeReportSchema, tutorView);
  if (!data) {
    return (
      <Screen title="Report" back={back}>
        <Loading error={error} onRetry={retry} />
      </Screen>
    );
  }
  const { tutee, lesson } = data;
  return (
    <Screen title={`${tutee.lastName}, ${tutee.firstName}`} sub={`Session ${data.session} report`} back={back}>
      <div className="fact">
        <span className={`tier ${lesson.tier}`}>
          {SUBJECTS[data.subject]}, {TIERS[lesson.tier]}, lesson {lesson.number} of 6
        </span>
        <b>{lessonName(lesson)}</b>
      </div>
      <ReportDetail report={data.report} picked={data.picked} tutorName={data.tutorName} />
    </Screen>
  );
}
