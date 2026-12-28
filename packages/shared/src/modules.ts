import { z } from 'zod';
import { moduleFilesSchema } from './files.ts';

const text = z.string().max(4000);
const answers = { unclear: text, improve: text, worked: text };

/** The three questions in module feedback. At least one needs an answer. */
export type FeedbackAnswers = { [K in keyof typeof answers]: string };

export function hasFeedback({ unclear, improve, worked }: FeedbackAnswers): boolean {
  return [unclear, improve, worked].some((answer) => answer.trim() !== '');
}

/** The modules a tutor teaches this session, and the ones they taught earlier in the round. */
export const myModulesSchema = z.object({
  /** Feedback is given once per round. Null before there is one. */
  roundId: z.number().nullable(),
  modules: z.array(
    z.object({
      id: z.number(),
      subject: z.enum(['math', 'english']),
      number: z.number(),
      title: z.string(),
      objectives: z.array(z.string()),
      /** Their tutees on it this session. Empty for a module from earlier. */
      tutees: z.array(z.string()),
      files: moduleFilesSchema.default([]), // copies saved on phones before this existed don't have it
      feedback: z.object({ ...answers, version: z.number() }).nullable(),
    }),
  ),
});
export type MyModules = z.infer<typeof myModulesSchema>;
export type MyModule = MyModules['modules'][number];

export const saveFeedbackSchema = z
  .object({
    ...answers,
    moduleId: z.number().int().positive(),
    roundId: z.number().int().positive(),
    /** The version these changes started from. 0 for new feedback. */
    baseVersion: z.number().int().min(0),
    /** By the device's own clock. */
    submittedAt: z.iso.datetime(),
  })
  .refine(hasFeedback);
export type SaveFeedback = z.infer<typeof saveFeedbackSchema>;
