/** The app locks after this long unused. */
export const IDLE_MS = 5 * 60_000;
/** After this many wrong PINs in a row, only signing in with Google opens the app. */
export const PIN_TRIES = 5;

const ACTIVE = 'tpr.active';
const LOCKED = 'tpr.locked';
const pinKey = (account: string) => `tpr.pin.${account}`;

interface SavedPin {
  salt: string;
  hash: string;
  wrong: number;
}

const toHex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (hex: string) => new Uint8Array((hex.match(/../g) ?? []).map((b) => parseInt(b, 16)));

/** Slow on purpose. Four digits can still be guessed by someone who copies the phone's storage, so this only keeps out people holding the phone. */
async function hashPin(pin: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromHex(salt), iterations: 200_000 }, key, 256);
  return toHex(new Uint8Array(bits));
}

function savedPin(account: string, storage: Storage): SavedPin | null {
  try {
    const saved = JSON.parse(storage.getItem(pinKey(account)) ?? 'null') as Partial<SavedPin> | null;
    return saved && typeof saved.salt === 'string' && typeof saved.hash === 'string' ? { salt: saved.salt, hash: saved.hash, wrong: Number(saved.wrong) || 0 } : null;
  } catch {
    return null;
  }
}

export const hasPin = (account: string, storage = localStorage) => savedPin(account, storage) !== null;
export const triesLeft = (account: string, storage = localStorage) => Math.max(0, PIN_TRIES - (savedPin(account, storage)?.wrong ?? 0));

/** Why a PIN can't be used, or null. */
export function pinProblem(pin: string, again: string): string | null {
  if (!/^\d{4}$/.test(pin)) return 'Type 4 digits.';
  if (/^(\d)\1{3}$/.test(pin) || pin === '1234' || pin === '4321') return 'That PIN is too easy to guess. Choose another.';
  return pin === again ? null : "The two PINs don't match.";
}

export async function setPin(account: string, pin: string, storage = localStorage): Promise<void> {
  const salt = toHex(crypto.getRandomValues(new Uint8Array(16)));
  storage.setItem(pinKey(account), JSON.stringify({ salt, hash: await hashPin(pin, salt), wrong: 0 } satisfies SavedPin));
}

export function forgetPin(account: string, storage = localStorage): void {
  storage.removeItem(pinKey(account));
}

/** Counts the try before checking it, so closing the app halfway doesn't give a free one. */
export async function checkPin(account: string, pin: string, storage = localStorage): Promise<boolean> {
  const saved = savedPin(account, storage);
  if (!saved || saved.wrong >= PIN_TRIES) return false;
  storage.setItem(pinKey(account), JSON.stringify({ ...saved, wrong: saved.wrong + 1 }));
  if ((await hashPin(pin, saved.salt)) !== saved.hash) return false;
  storage.setItem(pinKey(account), JSON.stringify({ ...saved, wrong: 0 }));
  return true;
}

/** Whether the app is locked now. Once it locks, it stays locked until `unlock`, even after a restart. */
export function checkLock(now = Date.now(), storage = localStorage): boolean {
  if (storage.getItem(LOCKED)) return true;
  const active = Number(storage.getItem(ACTIVE));
  // A time in the future means the phone's clock was moved back.
  if (now - active < IDLE_MS && active - now < IDLE_MS) return false;
  storage.setItem(LOCKED, 'yes');
  return true;
}

/** Someone used the app. This never opens a locked one. */
export function noteUse(now = Date.now(), storage = localStorage): void {
  if (!checkLock(now, storage)) storage.setItem(ACTIVE, String(now));
}

/** After the right PIN, or signing in with Google. */
export function unlock(now = Date.now(), storage = localStorage): void {
  storage.setItem(ACTIVE, String(now));
  storage.removeItem(LOCKED);
}
