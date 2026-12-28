import { apiErrorSchema } from '@tpr/shared';
import type { ZodType } from 'zod';

const OFFLINE = "Couldn't connect. Check your internet and try again.";

/** Its message is ready to show to the person. */
export class ApiError extends Error {
  readonly status: number | undefined;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

let offline = false;
const listeners = new Set<() => void>();

/** Whether the last request got through. Browsers can't tell for sure, so only a real request decides. */
export const connection = {
  isOffline: () => offline,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
function setOffline(value: boolean) {
  if (offline === value) return;
  offline = value;
  listeners.forEach((listener) => listener());
}

async function request(path: string, body?: unknown, headers: Record<string, string> = {}, method = 'POST', seconds = 30): Promise<Response> {
  let res: Response;
  try {
    // Without a limit, a dying connection could hold up everything waiting to sync.
    const signal = AbortSignal.timeout(seconds * 1000);
    res = await fetch(`/api${path}`, body === undefined ? { headers, signal } : {
      signal,
      method,
      headers: { ...headers, 'Content-Type': body instanceof Blob ? (body.type === 'image/jpeg' ? body.type : 'application/pdf') : 'application/json' },
      body: body instanceof Blob ? body : JSON.stringify(body),
    });
  } catch {
    setOffline(true);
    throw new ApiError(OFFLINE);
  }
  setOffline(false);
  if (res.ok) return res;
  const problem = apiErrorSchema.safeParse(await res.json().catch(() => null));
  throw new ApiError(problem.success ? problem.data.error : OFFLINE, res.status);
}

function viewHeader(tutorView: boolean): Record<string, string> {
  return tutorView ? { 'X-View': 'tutor' } : {};
}

/** `tutorView` asks the server to treat staff as a tutor. */
export async function get<T>(path: string, schema: ZodType<T>, tutorView = false): Promise<T> {
  return schema.parse(await (await request(path, undefined, viewHeader(tutorView))).json());
}

export async function post<T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> {
  return schema.parse(await (await request(path, body)).json());
}

/** For changes that send nothing back. */
export async function send(path: string, body: unknown = {}, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE' = 'POST'): Promise<void> {
  await request(path, body, {}, method);
}

/** Loads a PDF. It gets longer, because the file can be large. */
export async function getFile(path: string): Promise<ArrayBuffer> {
  return (await request(path, undefined, {}, 'GET', 300)).arrayBuffer();
}

/** Sends a PDF. It gets longer, because the file can be large. */
export async function upload(path: string, file: Blob): Promise<void> {
  await request(path, file, {}, 'POST', 300);
}

export function messageOf(error: unknown): string {
  return error instanceof ApiError ? error.message : 'Something went wrong. Please try again.';
}
