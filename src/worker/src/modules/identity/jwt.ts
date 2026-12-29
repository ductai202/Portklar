import { SignJWT, jwtVerify } from 'jose';
import type { TenantContext, UserRole } from '../../env';

const VALID_ROLES: ReadonlySet<string> = new Set(['Admin', 'Declarant', 'Reviewer']);

function encodeSecret(secret: string): Uint8Array {
  return new TextEncoder().encode(secret);
}

export async function signJwt(
  payload: TenantContext,
  secret: string,
  expiresIn = '24h',
): Promise<string> {
  return new SignJWT({
    tenantId: payload.tenantId,
    email: payload.email,
    role: payload.role,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(payload.userId)
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(encodeSecret(secret));
}

export async function verifyJwt(token: string, secret: string): Promise<TenantContext | null> {
  try {
    const { payload } = await jwtVerify(token, encodeSecret(secret), {
      algorithms: ['HS256'],
    });

    if (
      typeof payload.sub !== 'string' ||
      typeof payload.tenantId !== 'string' ||
      typeof payload.email !== 'string' ||
      typeof payload.role !== 'string' ||
      !VALID_ROLES.has(payload.role)
    ) {
      return null;
    }

    return {
      userId: payload.sub,
      tenantId: payload.tenantId,
      email: payload.email,
      role: payload.role as UserRole,
    };
  } catch {
    return null;
  }
}
