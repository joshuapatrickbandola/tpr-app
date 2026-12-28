import { isAllowedEmail } from '@tpr/shared';
import { errors, jwtVerify, type JWTVerifyGetKey } from 'jose';

export interface GoogleIdentity {
  sub: string;
  email: string;
  name: string;
}

export type SignInResult =
  | { ok: true; identity: GoogleIdentity }
  | { ok: false; reason: 'bad_token' | 'wrong_account' };

interface Expected {
  clientId: string;
  nonce: string;
  allowedDomain: string;
}

/** Checks a Google ID token, then the account rules in handoff section 3. */
export async function verifyGoogleSignIn(
  token: string,
  keys: JWTVerifyGetKey,
  expected: Expected,
): Promise<SignInResult> {
  let claims;
  try {
    // Checks the signature, issuer, audience and expiry.
    ({ payload: claims } = await jwtVerify(token, keys, {
      algorithms: ['RS256'],
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      audience: expected.clientId,
      requiredClaims: ['exp', 'sub', 'nonce'],
    }));
  } catch (error) {
    // Failing to download Google's keys is an outage, not a bad token.
    if (!(error instanceof errors.JOSEError) || error instanceof errors.JWKSTimeout) throw error;
    return { ok: false, reason: 'bad_token' };
  }
  if (claims.nonce !== expected.nonce || !claims.sub) return { ok: false, reason: 'bad_token' };

  const { email, name } = claims;
  if (
    claims.email_verified !== true ||
    claims.hd !== expected.allowedDomain ||
    typeof email !== 'string' ||
    !isAllowedEmail(email, expected.allowedDomain)
  ) {
    return { ok: false, reason: 'wrong_account' };
  }

  return {
    ok: true,
    identity: {
      sub: claims.sub,
      email: email.toLowerCase(),
      name: typeof name === 'string' ? name : '',
    },
  };
}
