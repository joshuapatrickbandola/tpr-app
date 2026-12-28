import { describe, expect, it } from 'vitest';
import { isAllowedEmail } from '../src/index';

const DOMAIN = 'student.ateneo.edu';

describe('isAllowedEmail', () => {
  it.each(['sample.one@student.ateneo.edu', 'Sample.One@Student.Ateneo.EDU'])('allows %s', (email) => {
    expect(isAllowedEmail(email, DOMAIN)).toBe(true);
  });

  it.each([
    'sample@gmail.com',
    'sample@ateneo.edu',
    'sample@student.ateneo.edu.ph',
    'sample@student.ateneo.edu.example.com',
    'sample@fakestudent.ateneo.edu',
    'sample@mail.student.ateneo.edu',
    'sample@gmail.com@student.ateneo.edu',
    '@student.ateneo.edu',
    'sam ple@student.ateneo.edu',
    'sample@student.ateneo.edu ',
    '',
  ])('refuses "%s"', (email) => {
    expect(isAllowedEmail(email, DOMAIN)).toBe(false);
  });
});
