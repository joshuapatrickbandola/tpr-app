import { z } from 'zod';
import { divisionSchema, staffKindSchema, versionStatusSchema } from './versions.ts';

/** What the browser needs to show Google's button. */
export const signInStartSchema = z.object({
  clientId: z.string().min(1),
  nonce: z.string().min(1),
  allowedDomain: z.string().min(1),
});
export type SignInStart = z.infer<typeof signInStartSchema>;

export const googleSignInSchema = z.object({ credential: z.string().min(1).max(8192) });

/** The signed-in person and the versions they can enter, open ones first. */
export const meSchema = z.object({
  email: z.string(),
  name: z.string(),
  versions: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      status: versionStatusSchema,
      division: divisionSchema.nullable(),
      staffKind: staffKindSchema.nullable(),
      readOnly: z.boolean(),
    }),
  ),
  /** Names of versions they asked to join and are waiting for. */
  waiting: z.array(z.string()),
});
export type Me = z.infer<typeof meSchema>;

export const apiErrorSchema = z.object({ error: z.string() });
