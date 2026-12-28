import { z } from 'zod';

/** What the browser needs to show Google's button. */
export const signInStartSchema = z.object({
  clientId: z.string().min(1),
  nonce: z.string().min(1),
  allowedDomain: z.string().min(1),
});
export type SignInStart = z.infer<typeof signInStartSchema>;

export const googleSignInSchema = z.object({ credential: z.string().min(1).max(8192) });

export const signedInSchema = z.object({ email: z.string(), name: z.string() });
export type SignedIn = z.infer<typeof signedInSchema>;

export const apiErrorSchema = z.object({ error: z.string() });
