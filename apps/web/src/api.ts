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

async function request(path: string, body?: unknown): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, body === undefined ? {} : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError(OFFLINE);
  }
  if (res.ok) return res;
  const problem = apiErrorSchema.safeParse(await res.json().catch(() => null));
  throw new ApiError(problem.success ? problem.data.error : OFFLINE, res.status);
}

export async function get<T>(path: string, schema: ZodType<T>): Promise<T> {
  return schema.parse(await (await request(path)).json());
}

export async function post<T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> {
  return schema.parse(await (await request(path, body)).json());
}

/** For changes that send nothing back. */
export async function send(path: string, body: unknown = {}): Promise<void> {
  await request(path, body);
}

export function messageOf(error: unknown): string {
  return error instanceof ApiError ? error.message : 'Something went wrong. Please try again.';
}
