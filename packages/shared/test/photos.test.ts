import { expect, it } from 'vitest';
import { cleanPhoto } from '../src/index.ts';

const letters = (text: string) => [...text].map((letter) => letter.charCodeAt(0));
const part = (marker: number, body: number[]) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
const size = (w: number, h: number) => part(0xc0, [8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0]);
const START = [0xff, 0xd8];
const END = [0xff, 0xd9];
// FF00 and FFD0 belong to the picture. The table between the scans holds bytes that look like an end.
const PICTURE = [...part(0xda, [1, 1, 0, 0, 63, 0]), 1, 0xff, 0, 2, 0xff, 0xd0, 3, ...part(0xc4, [0xff, 0xd9]), ...part(0xda, [1, 1, 0, 0, 63, 0]), 9];
const clean = (bytes: number[]) => {
  const result = cleanPhoto(Uint8Array.from(bytes));
  return result && [...result];
};

it('keeps the picture and drops location, comments and anything after the end', () => {
  const color = part(0xee, letters('Adobe'));
  const photo = [
    ...START,
    ...part(0xe0, letters('JFIF')),
    ...part(0xe1, letters('Exif GPS 14.6 N')),
    ...part(0xfe, letters('note')),
    ...color,
    0xff, // padding
    ...size(256, 256),
    ...PICTURE,
    ...END,
    ...letters('hidden'),
  ];
  expect(clean(photo)).toEqual([...START, ...color, ...size(256, 256), ...PICTURE, ...END]);
});

it('refuses other files, other sizes and photos that are cut off', () => {
  expect(clean(letters('<svg>'))).toBeNull();
  expect(clean([])).toBeNull();
  expect(clean([...START, ...size(4000, 3000), ...PICTURE, ...END])).toBeNull();
  expect(clean([...START, ...size(256, 257), ...PICTURE, ...END])).toBeNull();
  expect(clean([...START, ...PICTURE, ...END])).toBeNull();
  expect(clean([...START, ...size(256, 256), ...END])).toBeNull();
  const whole = [...START, ...size(256, 256), ...PICTURE, ...END];
  expect(clean(whole)).toEqual(whole);
  for (let n = 0; n < whole.length; n++) expect(clean(whole.slice(0, n))).toBeNull();
});
