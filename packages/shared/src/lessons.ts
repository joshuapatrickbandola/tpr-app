import type { Grade, Subject } from './schedule.ts';

export const TIERS = ['foundational', 'basic', 'intermediate', 'advanced'] as const;
export type Tier = (typeof TIERS)[number];

/** Math has no Advanced tier. */
export function tiersFor(subject: Subject): readonly Tier[] {
  return subject === 'math' ? TIERS.slice(0, 3) : TIERS;
}

const MATH_PATHS: Partial<Record<Tier, number[]>> = {
  foundational: [1, 2, 3, 4, 5, 6],
  basic: [5, 6, 7, 8, 9, 10],
  intermediate: [7, 8, 9, 10, 11, 12],
};
const ENGLISH_PATH_A = [1, 2, 2, 3, 4, 5];
const ENGLISH_PATH_B = [1, 2, 3, 4, 5, 6];

/** The program's standard path: the module numbers of a tier's six lessons, in order. */
export function standardPath(subject: Subject, tier: Tier, grade: Grade): number[] {
  if (subject === 'math') {
    const path = MATH_PATHS[tier];
    if (!path) throw new Error('Math has no Advanced tier');
    return path;
  }
  const usesPathA = tier === 'foundational' || (tier === 'basic' && grade === 5);
  return usesPathA ? ENGLISH_PATH_A : ENGLISH_PATH_B;
}
