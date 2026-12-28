import { expect, it } from 'vitest';
import { saveFeedbackSchema } from '../src/index.ts';

it('needs at least one answer that is more than spaces', () => {
  const feedback = { moduleId: 1, roundId: 1, baseVersion: 0, submittedAt: '2027-01-16T10:00:00.000Z', unclear: '', improve: ' \n', worked: '' };
  expect(saveFeedbackSchema.safeParse(feedback).success).toBe(false);
  expect(saveFeedbackSchema.safeParse({ ...feedback, worked: 'The pictures.' }).success).toBe(true);
  expect(saveFeedbackSchema.safeParse({ ...feedback, worked: 'x'.repeat(4001) }).success).toBe(false);
});
