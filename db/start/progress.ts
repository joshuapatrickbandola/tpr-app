import { cohortOf, isAllowedEmail, standardPath, TIERS, type Grade, type Subject, type Tier } from '@tpr/shared';

/** Tells volunteers apart, because two rows can share an email by mistake. */
export const volunteerKey = (email: string, name: string) => `${email} ${name}`.toLowerCase();

/** One row of a tab, by heading. */
export type Row = Record<string, string | number | boolean | Date | null>;
export type Tabs = Record<'Students' | 'Volunteers' | 'Sessions' | 'Reports' | 'Groups' | 'Modules' | 'G5 Roster' | 'G6 Roster', Row[]>;

export type Answer = 'yes' | 'review' | 'no';
export interface Saturday {
  present: boolean;
  /** Null when no report came in. */
  answer: Answer | null;
}
export interface Progress {
  group: number;
  tier: Tier | null;
  tierFrom: 'groupings' | 'reports' | 'group' | 'nowhere';
  saturdays: Saturday[];
  /** 1 to 6, or null without a tier. */
  lesson: number | null;
  /** The module of that lesson, by its number in the syllabus. */
  module: number | null;
  /** The next session starts with a refresher on the lesson before. */
  refresher: boolean;
  /** What a person should look at before this is saved. */
  check: string[];
}
export interface Tutee {
  id: string;
  name: string;
  grade: Grade;
  math: Progress;
  english: Progress;
}
export interface Volunteer {
  name: string;
  email: string;
  role: string;
  check: string[];
}
export interface Plan {
  tutees: Tutee[];
  volunteers: Volunteer[];
  /** What was left out or fixed. Row numbers only, never names, because these are printed. */
  notes: string[];
}

const SUBJECTS: Subject[] = ['math', 'english'];
const ANSWERS: Record<string, Answer> = { yes: 'yes', 'needs review': 'review', no: 'no' };

const text = (value: Row[string] | undefined) => (value == null ? '' : String(value).replace(/\s+/g, ' ').trim());
const list = (value: Row[string] | undefined) => text(value).split(/[^\w]+/).filter(Boolean);
const dayOf = (value: Row[string] | undefined) => (value instanceof Date ? value.toISOString().slice(0, 10) : text(value).slice(0, 10));
const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / (24 * 60 * 60 * 1000);
const tierOf = (value: Row[string] | undefined) => TIERS.find((tier) => tier === text(value).toLowerCase()) ?? null;

/** The value that comes up most. The earliest one wins a tie. */
function mostCommon<T>(values: T[]): T | null {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** The Math tier that starts at or before a module. English modules are shared by all tiers, so they don't show one. */
const mathTierOf = (module: number): Tier => (module <= 4 ? 'foundational' : module <= 6 ? 'basic' : 'intermediate');

/** Up one lesson for each Saturday attended, unless that day's report says the tutee isn't ready. */
export function lessonAfter(saturdays: Saturday[]): { lesson: number; refresher: boolean } {
  const moved = saturdays.filter((s) => s.present && s.answer !== 'no');
  const last = saturdays.filter((s) => s.present).at(-1);
  return { lesson: Math.min(1 + moved.length, 6), refresher: last?.answer === 'review' };
}

interface Report {
  tutee: string;
  subject: Subject;
  day: string;
  answer: Answer | null;
  module: number | null;
}

function readReports(tabs: Tabs, saturdays: string[], notes: string[]): Report[] {
  const modules = new Map(tabs.Modules.map((m) => [text(m.module_id), parseInt(text(m.title), 10)]));
  const days = new Map(tabs.Sessions.map((s) => [text(s.session_id), dayOf(s.date)]));
  let shifted = 0;
  let undated = 0;
  let otherDay = 0;
  const reports = [...tabs.Reports]
    .sort((a, b) => Number(a.time_edited) - Number(b.time_edited))
    .flatMap((r): Report[] => {
      // Some older reports have the module one column early, and the answer after it.
      const early = modules.has(text(r.participation));
      if (early) shifted++;
      const module = modules.get(text(early ? r.participation : r.module)) ?? null;
      const answer = ANSWERS[text(early ? r.module : r.next_module).toLowerCase()] ?? null;
      let day = days.get(text(r.session));
      if (day === undefined) {
        // Its session was deleted, so it belongs to the Saturday in the week before it was written.
        undated++;
        const written = dayOf(r.time_edited);
        day = saturdays.find((s) => daysBetween(s, written) >= 0 && daysBetween(s, written) < 7) ?? '';
      }
      if (!saturdays.includes(day)) {
        otherDay++;
        return [];
      }
      return [{ tutee: text(r.student), subject: text(r.subject) === 'Math' ? 'math' : 'english', day, answer, module }];
    });
  if (shifted) notes.push(`${shifted} reports had answers in the wrong columns. They were read from the right ones.`);
  if (undated) notes.push(`${undated} reports had no session. Each was matched to a Saturday by the day it was written.`);
  if (otherDay) notes.push(`${otherDay} reports aren't from one of the ${saturdays.length} Saturdays, so they weren't counted.`);
  const blank = reports.filter((r) => r.answer === null).length;
  if (blank) notes.push(`${blank} reports don't say if the tutee is ready. They count as no report.`);
  return reports;
}

/** Works out where everyone starts. It only reads, and changes nothing. */
export function planStart(tabs: Tabs, saturdays: string[]): Plan {
  const notes: string[] = [];
  const reports = readReports(tabs, saturdays, notes);
  const marked = saturdays.map(
    (day) => new Set(tabs.Sessions.filter((s) => dayOf(s.date) === day).flatMap((s) => list(s.students))),
  );
  marked.forEach((who, i) => {
    if (who.size === 0) throw new Error(`Nobody is marked present on ${saturdays[i]}.`);
  });

  const groups = new Map<string, number>();
  for (const g of tabs.Groups.filter((g) => text(g.type) === 'Students')) {
    const [, letter, number] = /^([ME])([1-6])$/.exec(text(g.name)) ?? [];
    if (!letter) continue;
    for (const id of list(g.students)) {
      const key = `${id} ${letter === 'M' ? 'math' : 'english'}`;
      if (groups.has(key) && groups.get(key) !== Number(number)) throw new Error('A tutee is in two groups for the same subject.');
      groups.set(key, Number(number));
    }
  }

  const rosters = new Map(
    ([5, 6] as const).flatMap((grade) =>
      tabs[`G${grade} Roster`].map((r) => [`${grade} ${text(r.Student).toLowerCase()}`, r] as const),
    ),
  );
  const people = tabs.Students.flatMap((s, i) => {
    const id = text(s.student_id);
    const name = text(s.fullname);
    const grade: Grade = text(s.grade_level) === 'Grade 5' ? 5 : 6;
    const math = groups.get(`${id} math`);
    const english = groups.get(`${id} english`);
    if (!math || !english) {
      notes.push(`Row ${i + 2} of Students has no group, so it was left out.`);
      return [];
    }
    if (cohortOf(math) !== cohortOf(english)) throw new Error(`Row ${i + 2} of Students has groups in different halves of the schedule.`);
    const roster = rosters.get(`${grade} ${name.toLowerCase()}`);
    if (!roster) notes.push(`Row ${i + 2} of Students isn't in the groupings file.`);
    return [{ id, name, grade, group: { math, english }, tier: { math: tierOf(roster?.['Math tier']), english: tierOf(roster?.['English tier']) } }];
  });

  const progressOf = (person: (typeof people)[number], subject: Subject): Progress => {
    const mine = reports.filter((r) => r.tutee === person.id && r.subject === subject);
    const anyReport = reports.filter((r) => r.tutee === person.id);
    const check: string[] = [];

    const taught = mine.flatMap((r) => r.module ?? []);
    const reported = subject === 'math' ? taught.map(mathTierOf) : [];
    const mates = people.filter((p) => p !== person && p.grade === person.grade && p.group[subject] === person.group[subject]);
    let tier = person.tier[subject];
    let tierFrom: Progress['tierFrom'] = 'groupings';
    if (!tier && reported.length > 0) [tier, tierFrom] = [mostCommon(reported), 'reports'];
    if (!tier) {
      [tier, tierFrom] = [mostCommon(mates.flatMap((p) => p.tier[subject] ?? [])), 'group'];
      if (tier) check.push("No tier in the groupings file, and reports don't show one. This is most of the group's tier.");
    }
    if (!tier) {
      tierFrom = 'nowhere';
      check.push('No tier found. Fill it in.');
    }
    if (new Set(reported).size > 1) check.push('Reports show modules from more than one tier.');
    else if (tierFrom === 'groupings' && reported.length > 0 && reported[0] !== tier) {
      check.push(`Tutors taught ${reported[0]} modules, but the groupings file says ${tier}.`);
    }

    const days = saturdays.map((day, i): Saturday => {
      const that = mine.filter((r) => r.day === day && r.answer !== null);
      if (new Set(that.map((r) => r.answer)).size > 1) check.push(`Reports for ${day} disagree. The latest one was used.`);
      // A report without an attendance mark counts as present.
      return { present: marked[i]!.has(person.id) || anyReport.some((r) => r.day === day), answer: that.at(-1)?.answer ?? null };
    });

    const { lesson, refresher } = lessonAfter(days);
    const module = tier ? standardPath(subject, tier, person.grade)[lesson - 1]! : null;
    const latest = mine.filter((r) => r.module !== null).at(-1);
    if (module !== null && latest) {
      const missingAfter = saturdays.some((day, i) => day > latest.day && days[i]!.present);
      const next = latest.module! + (latest.answer === 'no' ? 0 : 1);
      if (module < latest.module!) check.push(`This is behind module ${latest.module}, which a tutor already reported.`);
      else if (module > next && !missingAfter) check.push(`This is ahead of module ${latest.module}, the last one a tutor reported.`);
    }
    return { group: person.group[subject], tier, tierFrom, saturdays: days, lesson: tier && lesson, module, refresher, check };
  };

  const tutees = people
    .map(({ id, name, grade, ...rest }): Tutee => {
      const [math, english] = SUBJECTS.map((subject) => progressOf({ id, name, grade, ...rest }, subject));
      return { id, name, grade, math: math!, english: english! };
    })
    .sort((a, b) => a.grade - b.grade || a.name.localeCompare(b.name));

  const volunteers: Volunteer[] = [];
  const rowOf = new Map<string, number>();
  tabs.Volunteers.forEach((v, i) => {
    const email = text(v.email).toLowerCase();
    if (!isAllowedEmail(email, 'student.ateneo.edu')) {
      notes.push(`Row ${i + 2} of Volunteers has no student.ateneo.edu email, so it was left out.`);
      return;
    }
    const check: string[] = [];
    const first = rowOf.get(email);
    if (first && volunteers.some((other) => other.email === email && other.name.toLowerCase() === text(v.fullname).toLowerCase())) {
      notes.push(`Rows ${first} and ${i + 2} of Volunteers are the same person, so they count once.`);
      return;
    }
    if (first) {
      notes.push(`Rows ${first} and ${i + 2} of Volunteers have the same email.`);
      check.push(`Same email as row ${first} of Volunteers. Fix one of them.`);
    } else rowOf.set(email, i + 2);
    volunteers.push({ name: text(v.fullname), email, role: text(v.role), check });
  });
  return { tutees, volunteers, notes };
}
