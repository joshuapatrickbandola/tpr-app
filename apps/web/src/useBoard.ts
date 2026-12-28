import { boardSchema } from '@tpr/shared';
import { useEffect, useState } from 'react';
import { boardPath } from './cache';
import { useSync } from './sync';
import { useLoad } from './useLoad';

const EVERY = 30_000; // others are changing it at the same time

export const GRADES = [
  [5, 'Grade 5, morning'],
  [6, 'Grade 6, afternoon'],
] as const;

/** The half that is on now, in Manila time. */
export function gradeNow(): 5 | 6 {
  return new Date(Date.now() + 8 * 3_600_000).getUTCHours() < 12 ? 5 : 6;
}

/** Counts up while the screen is open, to load again what other people change. */
export function useTick() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => document.visibilityState === 'visible' && setTick((n) => n + 1), EVERY);
    return () => clearInterval(timer);
  }, []);
  return { tick, reload: () => setTick((n) => n + 1) };
}

/** Attendance and assignments for the current session, kept fresh while on screen. */
export function useBoard(account: string, versionId: number) {
  const { saves } = useSync();
  const { tick, reload } = useTick();
  const board = useLoad(boardPath(versionId), boardSchema, false, { refresh: saves + tick, offline: { account, versionId } });
  return { ...board, reload };
}
