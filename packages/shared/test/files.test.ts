import { expect, it } from 'vitest';
import { looksLikePdf } from '../src/index.ts';

it('knows a PDF by its first bytes', () => {
  const bytes = (text: string) => Uint8Array.from(text, (letter) => letter.charCodeAt(0));
  expect(looksLikePdf(bytes('%PDF-1.7\n'))).toBe(true);
  expect(looksLikePdf(bytes('\n\n%PDF-1.4'))).toBe(true); // some programs add a little before it
  expect(looksLikePdf(bytes('<html>'))).toBe(false);
  expect(looksLikePdf(bytes(`${' '.repeat(1024)}%PDF-1.7`))).toBe(false);
  expect(looksLikePdf(bytes(''))).toBe(false);
});
