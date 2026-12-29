import { STAFF, TUTORS } from '../../../db/seed/people.ts';

const deputy = (division: string) => STAFF.find((s) => s.division === division && s.staff_kind === 'deputy')!;

/** The sample people a visitor can be. */
export const ROLES = [
  { email: TUTORS[1]!.email, name: 'Tutor', about: 'Reports on two tutees after each session' },
  { email: deputy('DEE').email, name: 'DEE deputy', about: 'Takes attendance and fills in for absent tutors' },
  { email: deputy('DLR').email, name: 'DLR deputy', about: 'Writes the modules and sees how they went' },
  { email: deputy('ERDA').email, name: 'ERDA deputy', about: 'Runs the term: people, tiers, sessions and reports' },
];
