import { useEffect, useState } from 'react';
import type { ZodType } from 'zod';
import { get, messageOf } from './api';
import { load, type Answer } from './cache';

interface Loaded<T> {
  key: string;
  data?: T;
  /** This is the copy on this device, because the server couldn't be reached. */
  saved?: boolean;
  error?: string;
}

interface Options<T> {
  /** A change loads it again while the old data stays on screen. */
  refresh?: number;
  /** Whose saved copy to use without internet. Leave out for things that need internet. */
  offline?: { account: string; versionId: number };
  /** What of the answer may stay on this device. It must be the same function each time. */
  keep?: ((data: T) => T) | undefined;
  /** Keeps the first answer, so a form never changes while someone fills it in. */
  keepFirst?: boolean;
}

/** Loads data for a screen, and drops answers that arrive after the person moved on. */
export function useLoad<T>(path: string, schema: ZodType<T>, tutorView: boolean, options: Options<T> = {}) {
  const { refresh = 0, offline, keep, keepFirst = false } = options;
  const account = offline?.account;
  const versionId = offline?.versionId ?? 0;
  const [attempt, setAttempt] = useState(0);
  const [returns, setReturns] = useState(0);
  const [loaded, setLoaded] = useState<Loaded<T>>();
  const key = `${path} ${tutorView} ${attempt}`;

  useEffect(() => {
    let current = true;
    const show = (answer: Answer<T>) => {
      if (!current) return;
      setLoaded((old) => {
        const has = old?.key === key && old.data !== undefined;
        if ('data' in answer) return has && keepFirst ? old : { key, ...answer };
        return has ? old : { key, error: messageOf(answer.error) };
      });
    };
    if (account === undefined) {
      get(path, schema, tutorView).then((data) => show({ data, saved: false }), (error: unknown) => show({ error }));
    } else {
      void load({ account, versionId, path }, schema, tutorView, show, undefined, keep);
    }
    return () => {
      current = false;
    };
  }, [key, path, schema, tutorView, refresh, returns, account, versionId, keep, keepFirst]);

  const now = loaded?.key === key ? loaded : undefined;
  const isOld = now?.saved === true && !keepFirst;
  useEffect(() => {
    if (!isOld) return undefined;
    const again = () => document.visibilityState === 'visible' && setReturns((n) => n + 1);
    window.addEventListener('online', again);
    document.addEventListener('visibilitychange', again);
    return () => {
      window.removeEventListener('online', again);
      document.removeEventListener('visibilitychange', again);
    };
  }, [isOld]);

  return { data: now?.data, saved: now?.saved ?? false, error: now?.error, retry: () => setAttempt((n) => n + 1) };
}
