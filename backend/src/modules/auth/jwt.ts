import crypto from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { z } from 'zod';

export type JwtTokenType = 'access' | 'org_access';

export interface JwtConfig {
  secret: string;
  issuer: string;
  audience: string;
  accessTtlSeconds: number;
  orgTokenTtlSeconds: number;
}

/** The user and the refresh session (its family ID) that every token is bound to. */
export interface SessionIdentity {
  userId: string;
  sessionId: string;
}

export interface VerifiedTokenPayload extends SessionIdentity {
  tokenType: JwtTokenType;
  tokenId: string;
  organizationId?: string;
  issuedAt: number;
  expiresAt: number;
}

const uuidSchema = z.string().uuid();

function encodeSecret(secret: string): Uint8Array {
  if (!secret || secret.length < 32) {
    throw new Error('JWT_ACCESS_SECRET is not configured or shorter than 32 characters.');
  }

  return new TextEncoder().encode(secret);
}

/**
 * Lazily loads JWT config from validated environment variables so offline tests
 * and CLI scripts without JWT_ACCESS_SECRET are not broken at module import time.
 */
export async function getDefaultJwtConfig(): Promise<JwtConfig> {
  const { env } = await import('../../config/env.js');

  if (!env.JWT_ACCESS_SECRET || env.JWT_ACCESS_SECRET.length < 32) {
    throw new Error('JWT_ACCESS_SECRET must be set to at least 32 characters to use auth tokens.');
  }

  return {
    secret: env.JWT_ACCESS_SECRET,
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
    accessTtlSeconds: env.JWT_ACCESS_TTL_SECONDS,
    orgTokenTtlSeconds: env.JWT_ORG_TOKEN_TTL_SECONDS,
  };
}

/**
 * Signs a short-lived identity-only JWT access token (`typ: 'access'`).
 * The `sid` claim lets every request check that the session has not ended.
 * Deliberately excludes RBAC roles, permissions, and organization IDs.
 */
export async function signAccessToken(
  identity: SessionIdentity,
  config?: JwtConfig,
): Promise<{ token: string; expiresIn: number }> {
  const cfg = config ?? (await getDefaultJwtConfig());
  const parsedUserId = uuidSchema.parse(identity.userId);
  const sid = uuidSchema.parse(identity.sessionId);
  const nowSeconds = Math.floor(Date.now() / 1000);
  const tokenId = crypto.randomUUID();

  const token = await new SignJWT({ typ: 'access', sid })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(parsedUserId)
    .setIssuer(cfg.issuer)
    .setAudience(cfg.audience)
    .setJti(tokenId)
    .setIssuedAt(nowSeconds)
    .setExpirationTime(nowSeconds + cfg.accessTtlSeconds)
    .sign(encodeSecret(cfg.secret));

  return { token, expiresIn: cfg.accessTtlSeconds };
}

/**
 * Signs a short-lived organization-scoped context token (`typ: 'org_access'`).
 * Issued ONLY after verifying active membership in PostgreSQL.
 * Deliberately excludes RBAC roles/permissions so live role changes take effect immediately.
 */
export async function signOrgAccessToken(
  input: SessionIdentity & { organizationId: string },
  config?: JwtConfig,
): Promise<{ token: string; expiresIn: number }> {
  const cfg = config ?? (await getDefaultJwtConfig());
  const parsedUserId = uuidSchema.parse(input.userId);
  const sid = uuidSchema.parse(input.sessionId);
  const parsedOrgId = uuidSchema.parse(input.organizationId);
  const nowSeconds = Math.floor(Date.now() / 1000);
  const tokenId = crypto.randomUUID();

  const token = await new SignJWT({ typ: 'org_access', sid, orgId: parsedOrgId })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(parsedUserId)
    .setIssuer(cfg.issuer)
    .setAudience(cfg.audience)
    .setJti(tokenId)
    .setIssuedAt(nowSeconds)
    .setExpirationTime(nowSeconds + cfg.orgTokenTtlSeconds)
    .sign(encodeSecret(cfg.secret));

  return { token, expiresIn: cfg.orgTokenTtlSeconds };
}

/**
 * Verifies a JWT signature (pinned strictly to HS256), issuer, audience,
 * expiration, and NexaCRM claim shape. Throws on any invalid or expired token.
 */
export async function verifyJwtToken(
  token: string,
  config?: JwtConfig,
): Promise<VerifiedTokenPayload> {
  const cfg = config ?? (await getDefaultJwtConfig());

  const { payload } = await jwtVerify(token, encodeSecret(cfg.secret), {
    algorithms: ['HS256'],
    issuer: cfg.issuer,
    audience: cfg.audience,
  });

  const subCheck = uuidSchema.safeParse(payload.sub);
  const jtiCheck = uuidSchema.safeParse(payload.jti);
  const sidCheck = uuidSchema.safeParse(payload['sid']);
  const typ = payload['typ'];

  if (!subCheck.success || !jtiCheck.success || !sidCheck.success) {
    throw new Error('Invalid token subject, token ID, or session ID.');
  }

  if (typ !== 'access' && typ !== 'org_access') {
    throw new Error('Invalid token type.');
  }

  if (typeof payload.iat !== 'number' || typeof payload.exp !== 'number') {
    throw new Error('Invalid token timestamps.');
  }

  if (typ === 'org_access') {
    const orgIdCheck = uuidSchema.safeParse(payload['orgId']);
    if (!orgIdCheck.success) {
      throw new Error('Organization token is missing a valid orgId.');
    }

    return {
      userId: subCheck.data,
      sessionId: sidCheck.data,
      tokenType: 'org_access',
      tokenId: jtiCheck.data,
      organizationId: orgIdCheck.data,
      issuedAt: payload.iat,
      expiresAt: payload.exp,
    };
  }

  return {
    userId: subCheck.data,
    sessionId: sidCheck.data,
    tokenType: 'access',
    tokenId: jtiCheck.data,
    issuedAt: payload.iat,
    expiresAt: payload.exp,
  };
}
