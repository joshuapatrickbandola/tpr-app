import { actorFor, can, type Me } from '@tpr/shared';
import { useEffect, useState } from 'react';
import { Navigate, NavLink, Route, Routes, useNavigate, useParams } from 'react-router';
import { Assessments, AssessmentScreen } from './Assessments';
import { Assignments } from './Assignments';
import { Attendance } from './Attendance';
import { preparePeople } from './cache';
import { Comments, MyComments, NewComment } from './Comments';
import { Groups } from './Groups';
import { Modules, ModuleScreen } from './Modules';
import { More } from './More';
import { HeldReports, HeldReportScreen } from './HeldReports';
import { WaitingBar } from './Outbox';
import { CloseVersion } from './CloseVersion';
import { DeleteVersion } from './DeleteVersion';
import { Guide } from './Guide';
import { NewVersion } from './NewVersion';
import { PdfScreen } from './PdfScreen';
import { Reports } from './Reports';
import { ReportScreen } from './ReportScreen';
import { Sessions } from './Sessions';
import { FeedbackScreen, SyllabusModuleScreen, SyllabusScreen } from './Syllabus';
import { FollowUps, Refreshers, Today } from './Today';
import { Tutees } from './Tutees';
import { AddTutee, EditTutee } from './TuteeForms';
import { TuteeReportScreen } from './TuteeReportScreen';
import { TuteeScreen } from './TuteeScreen';
import { VersionPage, Versions } from './Versions';
import { AddVolunteer, Volunteer, Volunteers } from './Volunteers';

const TUTEES = {
  to: 'tutees',
  label: 'Tutees',
  icon: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21c0-4 3-6 7-6s7 2 7 6M17 4a4 4 0 0 1 0 7M19 15c2 1 3 3 3 6',
};
const SPEECH = 'M3 4h18v13H10l-5 4v-4H3z';
const MODULES = { to: 'modules', label: 'Modules', icon: 'M3 5h7l2 2 2-2h7v14h-7l-2 2-2-2H3zM12 7v13' };
const STAFF_TABS = [
  { to: 'attendance', label: 'Attendance', icon: 'M4 12l5 6L20 5' },
  { to: 'assignments', label: 'Assignments', icon: 'M4 7h13l-4-4M20 17H7l4 4' },
  TUTEES,
];
const ERDA_TABS = [
  { to: 'today', label: 'Today', icon: 'M3 11l9-8 9 8v10H3z' },
  { ...STAFF_TABS[0]!, label: 'Attend' },
  { ...STAFF_TABS[1]!, label: 'Assign' },
  { ...TUTEES, label: 'People' },
  { to: 'more', label: 'More', icon: 'M4 6h16M4 12h16M4 18h16' },
];
const TUTOR_TABS = [
  { to: 'reports', label: 'Reports', icon: 'M5 3h12v18H5zM8 8h6M8 12h6M8 16h3' },
  TUTEES,
  MODULES,
  { to: 'comments', label: 'Comments', icon: SPEECH },
];

const DLR_TABS = [MODULES, { to: 'feedback', label: 'Feedback', icon: SPEECH }];

/** The app inside one version. Staff can switch between their division and their own tutoring. */
export function VersionApp({ me }: { me: Me }) {
  const { versionId } = useParams();
  const version = me.versions.find((v) => String(v.id) === versionId);
  if (!version) return <Navigate to="/" replace />;
  return <Inside key={version.id} version={version} account={me.email} />;
}

function Inside({ version, account }: { version: Me['versions'][number]; account: string }) {
  const navigate = useNavigate();
  const storageKey = `tpr.tutorView.${version.id}`;
  const canSwitch = version.division !== null && !version.readOnly;
  const [tutorView, setTutorView] = useState(() => canSwitch && localStorage.getItem(storageKey) === 'yes');
  const asTutor = version.division === null || tutorView;
  const actor = actorFor(version, tutorView);
  const runsSession = actor !== null && can(actor, 'takeAttendance');
  const isErda = actor !== null && can(actor, 'createSessions');
  const managesPeople = actor !== null && can(actor, 'approvePeople');
  const seesModules = !asTutor && actor !== null && can(actor, 'seeModuleResults');
  const tabs = asTutor ? TUTOR_TABS : isErda ? ERDA_TABS : runsSession ? STAFF_TABS : version.division === 'DLR' ? DLR_TABS : [];
  const fromMore = isErda ? `/v/${version.id}/more` : undefined;

  // Saves people for opening with no internet. It waits a moment, so the first screen loads first.
  useEffect(() => {
    if (version.readOnly) return undefined;
    const staff = version.division === null ? null : actorFor(version, false);
    const views = [
      ...(staff === null || can(staff, 'takeAttendance') ? [{ tutorView: false, isStaff: staff !== null }] : []),
      ...(staff === null ? [] : [{ tutorView: true, isStaff: false }]),
    ];
    const stop = new AbortController();
    const seesMembers = staff !== null && can(staff, 'approvePeople');
    const timer = setTimeout(() => void preparePeople({ account, versionId: version.id }, { views, seesMembers }, stop.signal), 2000);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [account, version]);

  function switchTo(tutor: boolean) {
    localStorage.setItem(storageKey, tutor ? 'yes' : 'no');
    setTutorView(tutor);
    void navigate(`/v/${version.id}`);
  }

  return (
    <div className="app">
      {canSwitch && (
        <div className="switch">
          <button type="button" aria-pressed={!tutorView} onClick={() => switchTo(false)}>
            {version.division} view
          </button>
          <button type="button" aria-pressed={tutorView} onClick={() => switchTo(true)}>
            My tutor view
          </button>
        </div>
      )}
      <WaitingBar account={account} />
      <Routes>
        {asTutor && <Route path="reports" element={<Reports account={account} versionId={version.id} tutorView={tutorView} />} />}
        {asTutor && (
          <Route
            path="reports/:sessionId/:tuteeId/:subject"
            element={<ReportScreen account={account} versionId={version.id} tutorView={tutorView} />}
          />
        )}
        {asTutor && <Route path="modules" element={<Modules account={account} versionId={version.id} tutorView={tutorView} />} />}
        {asTutor && <Route path="modules/:moduleId" element={<ModuleScreen account={account} versionId={version.id} tutorView={tutorView} />} />}
        {asTutor && <Route path="comments" element={<MyComments account={account} versionId={version.id} tutorView={tutorView} />} />}
        {asTutor && <Route path="comments/new" element={<NewComment account={account} versionId={version.id} tutorView={tutorView} />} />}
        {!asTutor && actor && can(actor, 'readComments') && (
          <Route path="comments" element={<Comments versionId={version.id} canResolve={can(actor, 'resolveComments')} />} />
        )}
        {seesModules && <Route path="modules" element={<SyllabusScreen versionId={version.id} back={fromMore} />} />}
        {seesModules && <Route path="modules/:moduleId" element={<SyllabusModuleScreen versionId={version.id} canUpload={can(actor, 'uploadModuleFiles')} canWrite={can(actor, 'writeObjectives')} />} />}
        {seesModules && <Route path="feedback" element={<FeedbackScreen versionId={version.id} back={fromMore} />} />}
        {(asTutor || seesModules) && (
          <Route path="modules/:moduleId/files/:fileId" element={<PdfScreen account={account} versionId={version.id} />} />
        )}
        {runsSession && <Route path="attendance" element={<Attendance account={account} versionId={version.id} />} />}
        {runsSession && <Route path="assignments" element={<Assignments account={account} versionId={version.id} />} />}
        {isErda && <Route path="today" element={<Today account={account} versionId={version.id} />} />}
        {isErda && <Route path="refreshers" element={<Refreshers account={account} versionId={version.id} />} />}
        {isErda && <Route path="follow-ups" element={<FollowUps account={account} versionId={version.id} />} />}
        {isErda && <Route path="guide" element={<Guide versionId={version.id} />} />}
        {isErda && <Route path="more" element={<More versionId={version.id} />} />}
        {actor && can(actor, 'seeVersionPage') && <Route path="versions" element={<Versions back={fromMore ?? '/account'} canCreate={can(actor, 'manageVersions')} />} />}
        {actor && can(actor, 'manageVersions') && <Route path="versions/new" element={<NewVersion versionId={version.id} />} />}
        {actor && can(actor, 'manageVersions') && version.status === 'open' && (
          <Route path="version/close" element={<CloseVersion versionId={version.id} name={version.name} />} />
        )}
        {actor && can(actor, 'deleteClosedVersion') && version.status === 'closed' && (
          <Route path="version/delete" element={<DeleteVersion versionId={version.id} name={version.name} />} />
        )}
        {actor && can(actor, 'seeVersionPage') && <Route path="version" element={<VersionPage versionId={version.id} canManageCode={managesPeople} canManage={can(actor, 'manageVersions')} canDelete={can(actor, 'deleteClosedVersion')} />} />}
        {isErda && <Route path="sessions" element={<Sessions versionId={version.id} />} />}
        {isErda && <Route path="assessments" element={<Assessments versionId={version.id} />} />}
        {isErda && <Route path="assessments/:placementId" element={<AssessmentScreen versionId={version.id} />} />}
        {isErda && <Route path="held-reports" element={<HeldReports versionId={version.id} />} />}
        {isErda && <Route path="held-reports/:heldId" element={<HeldReportScreen versionId={version.id} />} />}
        {isErda && <Route path="groups" element={<Groups account={account} versionId={version.id} />} />}
        <Route path="tutees" element={<Tutees account={account} versionId={version.id} asTutor={asTutor} tutorView={tutorView} withVolunteers={managesPeople} />} />
        {managesPeople && <Route path="tutees/volunteers" element={<Volunteers account={account} versionId={version.id} actor={actor} />} />}
        {managesPeople && <Route path="tutees/volunteers/new" element={<AddVolunteer versionId={version.id} actor={actor} />} />}
        {managesPeople && <Route path="tutees/volunteers/:memberId" element={<Volunteer versionId={version.id} actor={actor} account={account} />} />}
        {managesPeople && <Route path="tutees/new" element={<AddTutee versionId={version.id} />} />}
        {managesPeople && <Route path="tutees/:tuteeId/edit" element={<EditTutee versionId={version.id} />} />}
        <Route path="tutees/:tuteeId" element={<TuteeScreen account={account} version={version} tutorView={tutorView} />} />
        <Route
          path="tutees/:tuteeId/reports/:sessionId/:subject"
          element={<TuteeReportScreen versionId={version.id} tutorView={tutorView} />}
        />
        <Route path="*" element={<Navigate to={`/v/${version.id}/${tabs[0]?.to ?? 'tutees'}`} replace />} />
      </Routes>
      {tabs.length > 0 && (
        <nav aria-label="App">
          {tabs.map(({ to, label, icon }) => (
            <NavLink key={to} to={`/v/${version.id}/${to}`}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d={icon} />
              </svg>
              {label}
            </NavLink>
          ))}
        </nav>
      )}
    </div>
  );
}
