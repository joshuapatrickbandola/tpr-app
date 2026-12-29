import { describe, expect, it } from 'vitest';
import { readPeople, readTitles, readTutees } from '../src/index.ts';

describe('readPeople', () => {
  it('reads commas, tabs, blank lines and names with commas', () => {
    const text = 'Sample One, One@student.ateneo.edu, tutor\n\nTwo, Sample, two@student.ateneo.edu, dee  Pool\r\nSample Three\tthree@student.ateneo.edu\tERDA pool\nSample Four, four@student.ateneo.edu';
    expect(readPeople(text)).toEqual({
      problem: null,
      rows: [
        { name: 'Sample One', email: 'one@student.ateneo.edu', role: 'tutor' },
        { name: 'Two, Sample', email: 'two@student.ateneo.edu', role: 'DEE pool' },
        { name: 'Sample Three', email: 'three@student.ateneo.edu', role: 'ERDA pool' },
        { name: 'Sample Four', email: 'four@student.ateneo.edu', role: 'tutor' },
      ],
    });
    expect(readPeople(' \n')).toEqual({ rows: [], problem: null });
  });

  it('names the line to fix', () => {
    const good = 'Sample One, one@student.ateneo.edu, tutor\n';
    expect(readPeople(good + 'Sample Two').problem).toBe('Line 2: write it as Name, email, tutor.');
    expect(readPeople('two@student.ateneo.edu, tutor').problem).toBe('Line 1: write it as Name, email, tutor.');
    expect(readPeople('Sample Two, two@student.ateneo.edu, pool').problem).toBe('Line 1: say which pool, such as DEE pool.');
    expect(readPeople('Sample Two, two@student.ateneo.edu, ERDA deputy').problem).toMatch(/^Line 1: end it with tutor/);
  });
});

describe('readTutees', () => {
  it('reads the last name first', () => {
    expect(readTutees('Dela Sample, Ana Marie, 5\nSample\tBen\tGrade 6')).toEqual({
      problem: null,
      rows: [
        { lastName: 'Dela Sample', firstName: 'Ana Marie', grade: 5 },
        { lastName: 'Sample', firstName: 'Ben', grade: 6 },
      ],
    });
  });

  it('names the line to fix', () => {
    expect(readTutees('Sample, Ana').problem).toBe('Line 1: write it as Last name, First name, Grade.');
    expect(readTutees('Sample, Ana, 5, extra').problem).toBe('Line 1: write it as Last name, First name, Grade.');
    expect(readTutees('Sample, Ana, 5\nSample, Ben, 7').problem).toBe('Line 2: the grade must be 5 or 6.');
  });
});

it('reads titles in order, without the numbers in front', () => {
  expect(readTitles('1. Number Sense\n\n 2) Addition \r\n3-digit numbers')).toEqual(['Number Sense', 'Addition', '3-digit numbers']);
});
