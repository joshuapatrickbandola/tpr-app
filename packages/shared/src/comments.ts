import { z } from 'zod';

export const COMMENT_ABOUT = ['tutee', 'tutor', 'module', 'session', 'app'] as const;
export type CommentAbout = (typeof COMMENT_ABOUT)[number];

/** What a tutor sends. Its mutation ID becomes the comment's ID. */
export const sendCommentSchema = z
  .object({
    body: z.string().trim().min(1).max(4000),
    /** By the device's own clock. */
    submittedAt: z.iso.datetime(),
  })
  .and(
    z.discriminatedUnion('about', [
      z.object({ about: z.enum(['tutee', 'tutor']), targetId: z.uuid() }),
      z.object({ about: z.enum(['module', 'session']), targetId: z.number().int().positive() }),
      z.object({ about: z.literal('app'), targetId: z.null() }),
    ]),
  );
export type SendComment = z.infer<typeof sendCommentSchema>;

const comment = z.object({
  id: z.string(),
  about: z.enum(COMMENT_ABOUT),
  /** Null when this person can't see who it is about. */
  target: z.string().nullable(),
  body: z.string(),
  sentAt: z.string(),
  resolved: z.boolean(),
});

const choices = <T extends z.ZodType>(id: T) => z.array(z.object({ id, name: z.string() }));

/** A tutor's own comments, and what a new one can be about. */
export const myCommentsSchema = z.object({
  comments: z.array(comment),
  choices: z.object({
    tutee: choices(z.string()),
    tutor: choices(z.string()),
    module: choices(z.number()),
    session: choices(z.number()),
  }),
});
export type MyComments = z.infer<typeof myCommentsSchema>;

/** Everyone's comments, for ERDA. */
export const commentListSchema = z.array(comment.extend({ authorName: z.string() }));
export type CommentList = z.infer<typeof commentListSchema>;

export const resolveCommentSchema = z.object({ resolved: z.boolean() });
