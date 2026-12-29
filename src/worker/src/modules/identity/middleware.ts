import { createMiddleware } from 'hono/factory';
import type { AppVariables, Env } from '../../env';
import { verifyJwt } from './jwt';

export type { TenantContext } from '../../env';

export function authMiddleware(jwtSecretOverride?: string) {
  return createMiddleware<{ Bindings: Env; Variables: AppVariables }>(async (c, next) => {
    const authHeader = c.req.header('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return c.json({ error: 'Unauthorized: missing Bearer token' }, 401);
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      return c.json({ error: 'Unauthorized: empty Bearer token' }, 401);
    }

    const secret = jwtSecretOverride ?? c.env?.JWT_SECRET;
    if (!secret) {
      return c.json({ error: 'Server configuration error: JWT_SECRET not set' }, 500);
    }

    const tenant = await verifyJwt(token, secret);
    if (!tenant) {
      return c.json({ error: 'Unauthorized: invalid or expired token' }, 401);
    }

    c.set('tenant', tenant);
    await next();
  });
}
