import { useEffect, useState } from 'react';
import type { ZodType } from 'zod';
import { get, messageOf } from './api';

interface Loaded<T> {
  key: string;
  data?: T;
  error?: string;
}

/**
 * Loads data for a screen, and drops answers that arrive after the person moved on.
 * A change in `refresh` loads it again while the old data stays on screen.
 */
export function useLoad<T>(path: string, schema: ZodType<T>, tutorView: boolean, refresh = 0) {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<Loaded<T>>();
  const key = `${path} ${tutorView} ${attempt}`;

  useEffect(() => {
    let current = true;
    get(path, schema, tutorView).then(
      (data) => current && setLoaded({ key, data }),
      (problem) => current && setLoaded((old) => (old?.key === key && old.data ? old : { key, error: messageOf(problem) })),
    );
    return () => {
      current = false;
    };
  }, [key, path, schema, tutorView, refresh]);

  const now = loaded?.key === key ? loaded : undefined;
  return { data: now?.data, error: now?.error, retry: () => setAttempt((n) => n + 1) };
}
