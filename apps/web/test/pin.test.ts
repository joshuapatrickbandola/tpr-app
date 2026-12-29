import { beforeEach, expect, it } from 'vitest';
import { checkLock, checkPin, forgetPin, hasPin, IDLE_MS, noteUse, PIN_TRIES, pinProblem, setPin, triesLeft, unlock } from '../src/pin';

const ME = 'sample.tutor@student.ateneo.edu';
const NOW = Date.UTC(2027, 0, 9, 1);
const MINUTE = 60_000;
let kept: Map<string, string>;
let phone: Storage;

beforeEach(() => {
  kept = new Map();
  phone = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  } as Storage;
});

it('locks after 5 minutes unused, and using it starts the 5 minutes again', () => {
  unlock(NOW, phone);
  expect(checkLock(NOW + 4 * MINUTE, phone)).toBe(false);
  noteUse(NOW + 4 * MINUTE, phone);
  expect(checkLock(NOW + 8 * MINUTE, phone)).toBe(false);
  expect(checkLock(NOW + 4 * MINUTE + IDLE_MS, phone)).toBe(true);
});

it('stays locked after a restart or a touch, until it is opened', () => {
  unlock(NOW, phone);
  noteUse(NOW + 6 * MINUTE, phone); // the first touch after a long wait
  expect(checkLock(NOW + 6 * MINUTE, phone)).toBe(true);
  noteUse(NOW + 7 * MINUTE, phone);
  expect(checkLock(NOW, phone)).toBe(true);
  unlock(NOW + 8 * MINUTE, phone);
  expect(checkLock(NOW + 8 * MINUTE, phone)).toBe(false);
});

it('locks when it has no record of use, or the clock was moved back', () => {
  expect(checkLock(NOW, phone)).toBe(true);
  unlock(NOW, phone);
  expect(checkLock(NOW - 60 * MINUTE, phone)).toBe(true);
});

it('opens with the right PIN only, and never keeps the PIN itself', async () => {
  expect(hasPin(ME, phone)).toBe(false);
  expect(await checkPin(ME, '2580', phone)).toBe(false);
  await setPin(ME, '2580', phone);
  expect(hasPin(ME, phone)).toBe(true);
  expect(hasPin('sample.other@student.ateneo.edu', phone)).toBe(false);
  expect(await checkPin(ME, '2581', phone)).toBe(false);
  expect(triesLeft(ME, phone)).toBe(PIN_TRIES - 1);
  expect(await checkPin(ME, '2580', phone)).toBe(true);
  expect(triesLeft(ME, phone)).toBe(PIN_TRIES);
  const { salt, hash } = JSON.parse([...kept.values()][0]!) as { salt: string; hash: string };
  expect([salt.length, hash.length]).toEqual([32, 64]);
  await setPin(ME, '2580', phone);
  expect(JSON.parse([...kept.values()][0]!)).not.toMatchObject({ hash }); // a new salt each time
});

it('refuses even the right PIN after 5 wrong ones, until a new one is set', async () => {
  await setPin(ME, '2580', phone);
  for (let i = 0; i < PIN_TRIES; i++) expect(await checkPin(ME, '9999', phone)).toBe(false);
  expect(triesLeft(ME, phone)).toBe(0);
  expect(await checkPin(ME, '2580', phone)).toBe(false);
  forgetPin(ME, phone);
  expect(hasPin(ME, phone)).toBe(false);
  await setPin(ME, '1379', phone);
  expect(await checkPin(ME, '1379', phone)).toBe(true);
});

it('asks for 4 digits that match and are not the easiest guesses', () => {
  expect(pinProblem('258', '258')).toBe('Type 4 digits.');
  expect(pinProblem('25a0', '25a0')).toBe('Type 4 digits.');
  for (const easy of ['0000', '7777', '1234', '4321']) expect(pinProblem(easy, easy)).toMatch(/too easy/);
  expect(pinProblem('2580', '2581')).toBe("The two PINs don't match.");
  expect(pinProblem('2580', '2580')).toBeNull();
});
