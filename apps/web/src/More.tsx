import { Link } from 'react-router';
import { Screen } from './Screen';

const ROWS = [
  { to: 'versions', label: 'Versions', about: 'Terms, and the code for joining' },
  { to: 'sessions', label: 'Sessions', about: 'Create and review Saturdays' },
  { to: 'groups', label: 'Groups', about: 'Separate Math and English groups' },
  { to: 'modules', label: 'Modules', about: 'Syllabus, print counts and results' },
  { to: 'feedback', label: 'Module feedback', about: 'What tutors said' },
  { to: 'comments', label: 'Comments', about: 'Open and resolved' },
  { to: 'guide', label: 'Handover guide', about: 'How to run the program with this app' },
];

/** S5. The other rows come with their screens in later phases. */
export function More({ versionId }: { versionId: number }) {
  return (
    <Screen title="More">
      <ul className="list">
        {ROWS.map(({ to, label, about }) => (
          <li key={to}>
            <Link to={`/v/${versionId}/${to}`} className="row">
              {label}
              <span className="row-sub">{about}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Screen>
  );
}
