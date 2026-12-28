import { Link } from 'react-router';
import { Screen } from './Screen';

const ROWS = [
  { to: 'sessions', label: 'Sessions', about: 'Create and review Saturdays' },
  { to: 'assessments', label: 'Tier assessments', about: 'Tutees who finished all six lessons' },
  { to: 'groups', label: 'Groups', about: 'Separate Math and English groups' },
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
