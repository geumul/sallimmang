// API tokens. The secret is shown once, to whoever makes it; the file only ever holds its hash.
// A fast hash is enough because the secret is 32 random bytes, not something a person chose.

import { createHash, randomBytes } from 'node:crypto';
import type { Opens, Store, Token, TokenAccess, Writer } from './store.ts';

// `types` has to be said: there's no default to forget.
export function issueToken(
  store: Store,
  options: { name: string; access: TokenAccess; preview?: boolean; types: Opens; by?: Writer },
): { secret: string; token: Token } {
  const secret = `slm_${randomBytes(32).toString('base64url')}`;
  const token = store.createToken({ ...options, hash: hashOf(secret) });
  return { secret, token };
}

export function findToken(store: Store, secret: string): Token | undefined {
  return store.findTokenByHash(hashOf(secret));
}

export function hashOf(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}
