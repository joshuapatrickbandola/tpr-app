import { describe, expect, it } from 'vitest';
import { isReportDue, reportStatus, sessionDeadlines } from '../src/index.ts';

const session = { heldOn: '2027-01-16', ...sessionDeadlines('2027-01-16') };
const manila = (time: string) => new Date(`${time}+08:00`);

describe('reportStatus', () => {
  it.each([
    ['2027-01-16T18:00:00', 'on_time'],
    ['2027-01-16T23:59:59', 'on_time'],
    ['2027-01-17T00:00:00', 'extended'],
    ['2027-01-18T23:59:59', 'extended'],
    ['2027-01-19T00:00:00', 'late'],
  ])('submitted %s in Manila is %s', (time, status) => {
    // Checked much later, so only the time of Submit matters.
    const report = { isDue: true, submittedAt: manila(time) };
    expect(reportStatus(session, report, manila('2027-02-01T00:00:00'))).toBe(status);
  });

  it.each([
    ['2027-01-15T23:59:59', 'upcoming'],
    ['2027-01-16T00:00:00', 'due'],
    ['2027-01-18T23:59:59', 'due'],
    ['2027-01-19T00:00:00', 'missing'],
  ])('not submitted by %s in Manila is %s', (time, status) => {
    expect(reportStatus(session, { isDue: true, submittedAt: null }, manila(time))).toBe(status);
  });

  it('is not due after an absence, but a report that was sent still counts', () => {
    const now = manila('2027-01-20T00:00:00');
    expect(reportStatus(session, { isDue: false, submittedAt: null }, now)).toBe('not_due');
    expect(reportStatus(session, { isDue: false, submittedAt: session.dueAt }, now)).toBe('on_time');
  });
});

describe('isReportDue', () => {
  it('is due unless the tutee or the tutor is marked absent', () => {
    expect(isReportDue('present', 'present')).toBe(true);
    expect(isReportDue(null, null)).toBe(true);
    expect(isReportDue('absent', 'present')).toBe(false);
    expect(isReportDue(null, 'absent')).toBe(false);
  });
});
