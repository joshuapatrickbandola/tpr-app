import { expect, it } from 'vitest';
import { formatJoinCode, JOIN_LETTERS, normalizeJoinCode } from '../src/index.ts';

it('writes codes the way people type them back', () => {
  expect(formatJoinCode('7K4M92QX')).toBe('7K4M-92QX');
  expect(normalizeJoinCode(formatJoinCode('7K4M92QX').toLowerCase())).toBe('7K4M92QX');
});

it('accepts every letter a code can have, and leaves out lookalikes', () => {
  for (const letter of JOIN_LETTERS) expect(normalizeJoinCode(letter.repeat(8))).toBe(letter.repeat(8));
  expect(JOIN_LETTERS).toHaveLength(31);
  expect(JOIN_LETTERS).not.toMatch(/[01OIL]/);
});
