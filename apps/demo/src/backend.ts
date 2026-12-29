import { PGlite } from '@electric-sql/pglite';
import Dexie, { type EntityTable } from 'dexie';
import { createApp } from '../../api/src/app';
import type { FileStore } from '../../api/src/files';
import { loadBackup, type Backup } from '../../../db/backup/records.ts';
import { signInAs } from './login';
import { shiftDays } from './shiftDays';

declare const __BUILT__: string;

const MIGRATIONS = import.meta.glob<string>('../../../db/migrations/*.sql', { query: '?raw', import: 'default', eager: true });
const DATABASE = 'tpr-demo';
const MADE = 'tpr.demo.made';
const COOKIE = 'tpr.demo.cookie';

/** Photos and PDFs a visitor adds, kept in this browser. */
const kept = new Dexie('tpr-demo-files') as Dexie & { files: EntityTable<{ key: string; data: ArrayBuffer }, 'key'> };
kept.version(1).stores({ files: 'key' });
const files: FileStore = {
  put: async (key, data) => kept.files.put({ key, data }),
  get: async (key) => {
    const file = await kept.files.get(key);
    return file ? { body: new Blob([file.data]).stream(), size: file.data.byteLength } : null;
  },
  delete: (key) => kept.files.delete(key),
};

const noGoogle = () => Promise.reject(new Error('The demo has no Google sign-in.'));
const env = { FILES: files, GOOGLE_CLIENT_ID: 'demo', DATABASE_URL: 'demo', ALLOWED_EMAIL_DOMAIN: 'student.ateneo.edu' };
let db: PGlite;
let app: ReturnType<typeof createApp>;

/** The sample is for one day, because Session 7 has to be today. */
const today = () => `${new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Manila' })} ${__BUILT__}`;

async function clear(): Promise<void> {
  localStorage.clear();
  const all = (await indexedDB.databases?.()) ?? [];
  await Promise.all(
    [...new Set([...all.flatMap((d) => d.name ?? []), `/pglite/${DATABASE}`, 'tpr', 'tpr-demo-files'])].map(
      (name) =>
        new Promise<void>((resolve) => {
          const request = indexedDB.deleteDatabase(name);
          request.onsuccess = request.onerror = request.onblocked = () => resolve();
        }),
    ),
  );
}

/** Built in memory and stored in one go, because storing it while it is being built can fail. */
async function makeDatabase(): Promise<Blob> {
  const load = async () => {
    const res = await fetch('/sample.json');
    if (!res.ok) throw new Error('The sample could not be loaded.');
    return (await res.json()) as Backup;
  };
  const [memory, sample] = await Promise.all([PGlite.create(), load()]);
  for (const name of Object.keys(MIGRATIONS).sort()) await memory.exec(MIGRATIONS[name]!);
  await loadBackup(memory, sample);
  await shiftDays(memory);
  const made = await memory.dumpDataDir('none');
  await memory.close();
  return made;
}

/** Opens this browser's own database, or makes a new one from the sample. */
export async function startBackend(): Promise<void> {
  if (localStorage.getItem(MADE) === today()) {
    db = await PGlite.create(`idb://${DATABASE}`);
  } else {
    await clear();
    const loadDataDir = await makeDatabase();
    // Every change waits until it is stored, so closing the page right after one can't lose it.
    db = await PGlite.create(`idb://${DATABASE}`, { loadDataDir });
    localStorage.setItem(MADE, today());
  }
  app = createApp(noGoogle, () => db);
  answerInPage();
}

export async function startAs(email: string): Promise<void> {
  localStorage.setItem(COOKIE, await signInAs(db, email));
}

/** Goes back to choosing a role. What was done so far stays. */
export function switchRole(): void {
  localStorage.removeItem(COOKIE);
  window.location.assign('/');
}

/** Forgets everything and makes a new sample. */
export function startOver(): void {
  localStorage.removeItem(MADE);
  window.location.assign('/');
}

const isApi = (address: string) => address.startsWith('/api/');

/** Runs the real API code in the page, in place of a server. */
async function answer(path: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  headers.set('Cookie', localStorage.getItem(COOKIE) ?? '');
  if (init?.body instanceof Blob) headers.set('Content-Length', String(init.body.size));
  const { signal: _, ...rest } = init ?? {};
  const request = new Request(new URL(path, window.location.origin), rest);
  // Browsers drop the Cookie header from a request, so the API is given the full list here.
  Object.defineProperty(request, 'headers', { value: headers });
  return app.fetch(request, env);
}

function answerInPage(): void {
  const real = window.fetch.bind(window);
  window.fetch = (input, init) => (typeof input === 'string' && isApi(input) ? answer(input, init) : real(input, init));

  // Pictures and links ask for their address themselves, so they get a copy made here.
  const blobFor = async (address: string) => {
    const res = await answer(address);
    return res.ok ? URL.createObjectURL(await res.blob()) : null;
  };
  const setAttribute = HTMLImageElement.prototype.setAttribute;
  HTMLImageElement.prototype.setAttribute = function (name: string, value: string) {
    if (name !== 'src' || !isApi(value)) return setAttribute.call(this, name, value);
    void blobFor(value).then((url) => (url ? setAttribute.call(this, 'src', url) : this.dispatchEvent(new Event('error'))));
  };
  // React sets it both ways.
  const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!;
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    ...src,
    set(this: HTMLImageElement, value: string) {
      this.setAttribute('src', value);
    },
  });
  document.addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest('a') : null;
    const address = link?.getAttribute('href') ?? '';
    if (!isApi(address)) return;
    event.preventDefault();
    const page = window.open('', '_blank'); // now, or the browser blocks it
    void blobFor(address).then((url) => (page && url ? (page.location.href = url) : page?.close()));
  });
}
