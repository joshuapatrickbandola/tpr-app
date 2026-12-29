import { standardPath, tiersFor, type Subject } from '@tpr/shared';
import { volunteerKey, type Plan, type Progress, type Tutee } from './progress.ts';
import type { Check } from './sheets.ts';

export interface Role {
  division: 'ERDA' | 'DEE' | 'DLR' | null;
  staffKind: 'deputy' | 'pool' | null;
}
export interface FinalPlan {
  tutees: Tutee[];
  /** `role` comes from the check sheet. */
  volunteers: { name: string; email: string; role: Role }[];
}

const TUTOR: Role = { division: null, staffKind: null };

function readRole(typed: string): Role | null {
  if (/^tutor$/i.test(typed)) return TUTOR;
  const [, division, kind] = /^(ERDA|DEE|DLR)\s+(deputy|pool)$/i.exec(typed) ?? [];
  return division && kind ? { division: division.toUpperCase() as Role['division'], staffKind: kind.toLowerCase() as Role['staffKind'] } : null;
}

/** Puts the typed corrections into the plan. Every problem is listed at once, by row and without names. */
export function applyCheck(plan: Plan, check: Check): FinalPlan {
  const problems: string[] = [];

  const correct = (tutee: Tutee, subject: Subject): Progress => {
    const p = tutee[subject];
    const { row, tier: typedTier, lesson: typedLesson } = check.tutees[subject].get(tutee.id)!;
    const where = `Row ${row} of ${subject === 'math' ? 'Math' : 'English'}`;
    const tier = typedTier ? tiersFor(subject).find((t) => t === typedTier.toLowerCase()) : p.tier;
    if (!tier) {
      problems.push(typedTier ? `${where}: "Your tier" can be ${tiersFor(subject).join(', ')}.` : `${where} needs a tier in "Your tier".`);
      return p;
    }
    if (typedLesson && !/^[1-6]$/.test(typedLesson)) {
      problems.push(`${where}: "Your lesson" can be 1 to 6.`);
      return p;
    }
    // A plan without a tier has no lesson either. Everyone starts from the Saturdays they attended.
    const attended = Math.min(1 + p.saturdays.filter((s) => s.present && s.answer !== 'no').length, 6);
    const lesson = typedLesson ? Number(typedLesson) : (p.lesson ?? attended);
    return {
      ...p,
      tier,
      lesson,
      module: standardPath(subject, tier, tutee.grade)[lesson - 1]!,
      refresher: p.refresher && lesson > 1 && lesson === attended,
    };
  };
  const tutees = plan.tutees.map((t) => ({ ...t, math: correct(t, 'math'), english: correct(t, 'english') }));

  const seen = new Set<string>();
  const volunteers = plan.volunteers.flatMap(({ name, email, role: listed }) => {
    const typed = check.roles.get(volunteerKey(email, name));
    if (/^leave out$/i.test(typed?.role ?? '')) return [];
    if (seen.has(email)) problems.push('Two volunteers have the same email. Type "Leave out" in "Your role" for one, or fix the email in ERDA_TPR.xlsx and make a new check sheet.');
    seen.add(email);
    if (!typed) {
      problems.push('A volunteer is not in the check sheet. Make a new one.');
      return [];
    }
    const role = readRole(typed.role || listed);
    if (!role) {
      problems.push(
        typed.role
          ? `Row ${typed.row} of Volunteers: "Your role" can be Tutor, Leave out, or a division and then deputy or pool, such as ERDA deputy.`
          : `Row ${typed.row} of Volunteers needs "${listed} deputy" or "${listed} pool" in "Your role".`,
      );
    }
    return [{ name, email, role: role ?? TUTOR }];
  });
  const listed = new Set(plan.volunteers.map((v) => volunteerKey(v.email, v.name)));
  for (const [key, { row }] of check.roles) {
    if (key.trim() && !listed.has(key)) problems.push(`Row ${row} of Volunteers isn't in ERDA_TPR.xlsx.`);
  }
  if (problems.length === 0 && !volunteers.some((v) => v.role.division === 'ERDA' && v.role.staffKind === 'deputy')) {
    problems.push('Give at least one volunteer the role ERDA deputy.');
  }
  if (problems.length > 0) throw new Error(problems.join('\n'));
  return { tutees, volunteers };
}
