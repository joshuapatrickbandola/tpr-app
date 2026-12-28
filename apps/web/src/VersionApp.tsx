import type { Me } from '@tpr/shared';
import { useState } from 'react';
import { Navigate, NavLink, Route, Routes, useNavigate, useParams } from 'react-router';
import { WaitingBar } from './Outbox';
import { Reports } from './Reports';
import { ReportScreen } from './ReportScreen';
import { Tutees } from './Tutees';
import { TuteeReportScreen } from './TuteeReportScreen';
import { TuteeScreen } from './TuteeScreen';

const TUTOR_TABS = [
  { to: 'reports', label: 'Reports', icon: 'M5 3h12v18H5zM8 8h6M8 12h6M8 16h3' },
  {
    to: 'tutees',
    label: 'Tutees',
    icon: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21c0-4 3-6 7-6s7 2 7 6M17 4a4 4 0 0 1 0 7M19 15c2 1 3 3 3 6',
  },
];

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
        <Route path="tutees" element={<Tutees versionId={version.id} asTutor={asTutor} tutorView={tutorView} />} />
        <Route path="tutees/:tuteeId" element={<TuteeScreen version={version} tutorView={tutorView} />} />
        <Route
          path="tutees/:tuteeId/reports/:sessionId/:subject"
          element={<TuteeReportScreen versionId={version.id} tutorView={tutorView} />}
        />
        <Route path="*" element={<Navigate to={`/v/${version.id}/${asTutor ? 'reports' : 'tutees'}`} replace />} />
      </Routes>
      {asTutor && (
        <nav aria-label="App">
          {TUTOR_TABS.map(({ to, label, icon }) => (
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
