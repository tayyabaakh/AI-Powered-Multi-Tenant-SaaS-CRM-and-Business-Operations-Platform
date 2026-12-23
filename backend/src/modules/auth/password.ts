import argon2 from 'argon2';

const ARGON2_OPTIONS: argon2.HashOptions = {
  type: argon2.argon2id,
  // OWASP-aligned baseline parameters (19 MiB memory, 2 iterations, 1 lane).
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
  hashLength: 32,
};

let cachedDummyHash: string | null = null;

/**
 * Hashes a plaintext password using Argon2id with a unique random salt.
 */
export async function hashPassword(plaintext: string): Promise<string> {
  return argon2.hash(plaintext, ARGON2_OPTIONS);
}

/**
 * Verifies a plaintext password against an Argon2id hash.
 * Never throws on malformed hashes; returns `false`.
 */
export async function verifyPassword(hash: string, plaintext: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plaintext);
  } catch {
    return false;
  }
}

/**
 * Runs a dummy Argon2id verification when a login email does not exist so
 * response timing stays comparable to an invalid-password check.
 */
export async function verifyDummyPassword(plaintext: string): Promise<void> {
  if (!cachedDummyHash) {
    cachedDummyHash = await argon2.hash('__nexacrm_dummy_timing_guard__', ARGON2_OPTIONS);
  }

  await verifyPassword(cachedDummyHash, plaintext);
}
