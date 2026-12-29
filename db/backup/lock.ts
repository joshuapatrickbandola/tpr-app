import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

const START = Buffer.from('TPR-BACKUP-2');
const [SALT, IV, TAG] = [16, 12, 16];

// Making a key is slow on purpose, so one is kept for all the files of a backup.
const keys = new Map<string, Buffer>();
function keyFrom(password: string, salt: Buffer): Buffer {
  const id = `${salt.toString('hex')} ${password}`;
  const key = keys.get(id) ?? scryptSync(password, salt, 32, { N: 2 ** 17, r: 8, p: 1, maxmem: 2 ** 28 });
  keys.set(id, key);
  return key;
}
const salt = randomBytes(SALT);

/** The name is locked in too, so a file can't pass for another one. */
const labelOf = (name: string) => Buffer.concat([START, Buffer.from(name)]);

/** Locks one file with the password. */
export function lock(name: string, data: Buffer, password: string): Buffer {
  const iv = randomBytes(IV);
  const cipher = createCipheriv('aes-256-gcm', keyFrom(password, salt), iv);
  cipher.setAAD(labelOf(name));
  const inside = Buffer.concat([cipher.update(data), cipher.final()]);
  return Buffer.concat([START, salt, iv, cipher.getAuthTag(), inside]);
}

export function unlock(name: string, file: Buffer, password: string): Buffer {
  let at = START.length;
  if (!file.subarray(0, at).equals(START)) throw new Error("This isn't a TPR backup file, or it's from an older version of the backup.");
  const take = (size: number) => file.subarray(at, (at += size));
  const [fileSalt, iv, tag] = [take(SALT), take(IV), take(TAG)];
  try {
    const decipher = createDecipheriv('aes-256-gcm', keyFrom(password, fileSalt), iv);
    decipher.setAAD(labelOf(name));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(file.subarray(at)), decipher.final()]);
  } catch {
    throw new Error('The password is wrong, or the file is damaged.');
  }
}
