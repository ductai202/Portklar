import { Hono } from 'hono';
import { z } from 'zod';
import type { QueryExecutor } from '../../db/client';
import type { AppVariables, Env, UserRole } from '../../env';
import { hashPassword, verifyPassword } from './crypto';
import { signJwt } from './jwt';
import { authMiddleware } from './middleware';

const registerSchema = z.object({
  tenantName: z.string().trim().min(1).max(200),
  taxCode: z.string().trim().max(50).optional(),
  email: z.string().trim().email(),
  password: z.string().min(8).max(200),
  fullName: z.string().trim().max(200).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1).max(200),
});

const createClientSchema = z.object({
  name: z.string().trim().min(1).max(200),
  taxCode: z.string().trim().min(1).max(50),
  address: z.string().trim().max(500).optional(),
  contactEmail: z.string().trim().email().optional(),
});

interface UserRow {
  id: string;
  tenant_id: string;
  email: string;
  password_hash: string;
  full_name: string | null;
  role: UserRole;
  created_at: string;
}

interface ClientRow {
  id: string;
  tenant_id: string;
  name: string;
  tax_code: string;
  address: string | null;
  contact_email: string | null;
  created_at: string;
}

function mapClient(row: ClientRow) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    name: row.name,
    taxCode: row.tax_code,
    address: row.address,
    contactEmail: row.contact_email,
    createdAt: row.created_at,
  };
}

function isUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const e = err as { code?: unknown; cause?: { code?: unknown } };
  return e.code === '23505' || e.cause?.code === '23505';
}

export interface IdentityRoutesDeps {
  db: QueryExecutor;
  jwtSecret?: string;
}

export function createAuthRoutes(deps: IdentityRoutesDeps) {
  const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

  app.post('/register', async (c) => {
    const rawBody = await c.req.json().catch(() => null);
    const parsed = registerSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid registration payload', details: parsed.error.flatten() }, 400);
    }

    const { tenantName, taxCode, password, fullName } = parsed.data;
    const email = parsed.data.email.toLowerCase();

    const secret = deps.jwtSecret ?? c.env?.JWT_SECRET;
    if (!secret) {
      return c.json({ error: 'Server configuration error: JWT_SECRET not set' }, 500);
    }

    const existing = await deps.db.query<{ id: string }>(
      'SELECT id FROM identity.users WHERE email = $1 LIMIT 1',
      [email],
    );
    if (existing.length > 0) {
      return c.json({ error: 'Email already registered' }, 409);
    }

    const tenantId = crypto.randomUUID();
    const userId = crypto.randomUUID();
    const passwordHash = await hashPassword(password);
    const role: UserRole = 'Admin';

    try {
      await deps.db.query(
        `WITH new_tenant AS (
           INSERT INTO identity.tenants (id, name, tax_code)
           VALUES ($1, $2, $3)
           RETURNING id
         )
         INSERT INTO identity.users (id, tenant_id, email, password_hash, full_name, role)
         SELECT $4, id, $5, $6, $7, $8 FROM new_tenant
         RETURNING id, tenant_id, email, full_name, role, created_at`,
        [tenantId, tenantName, taxCode ?? null, userId, email, passwordHash, fullName ?? null, role],
      );
    } catch (err) {
      if (isUniqueViolation(err)) {
        return c.json({ error: 'Email already registered' }, 409);
      }
      throw err;
    }

    const token = await signJwt({ tenantId, userId, email, role }, secret);

    return c.json(
      {
        token,
        tenantId,
        userId,
        user: {
          id: userId,
          tenantId,
          email,
          fullName: fullName ?? null,
          role,
        },
      },
      201,
    );
  });

  app.post('/login', async (c) => {
    const rawBody = await c.req.json().catch(() => null);
    const parsed = loginSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid login payload', details: parsed.error.flatten() }, 400);
    }

    const email = parsed.data.email.toLowerCase();
    const { password } = parsed.data;

    const secret = deps.jwtSecret ?? c.env?.JWT_SECRET;
    if (!secret) {
      return c.json({ error: 'Server configuration error: JWT_SECRET not set' }, 500);
    }

    const users = await deps.db.query<UserRow>(
      'SELECT id, tenant_id, email, password_hash, full_name, role, created_at FROM identity.users WHERE email = $1 LIMIT 1',
      [email],
    );
    if (users.length === 0) {
      return c.json({ error: 'Invalid email or password' }, 401);
    }

    const user = users[0];
    const ok = await verifyPassword(password, user.password_hash);
    if (!ok) {
      return c.json({ error: 'Invalid email or password' }, 401);
    }

    const token = await signJwt(
      {
        tenantId: user.tenant_id,
        userId: user.id,
        email: user.email,
        role: user.role,
      },
      secret,
    );

    return c.json({
      token,
      tenantId: user.tenant_id,
      userId: user.id,
      user: {
        id: user.id,
        tenantId: user.tenant_id,
        email: user.email,
        fullName: user.full_name,
        role: user.role,
      },
    });
  });

  return app;
}

export function createClientRoutes(deps: IdentityRoutesDeps) {
  const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

  app.use('*', authMiddleware(deps.jwtSecret));

  app.post('/', async (c) => {
    const tenant = c.get('tenant');
    const rawBody = await c.req.json().catch(() => null);
    const parsed = createClientSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid client payload', details: parsed.error.flatten() }, 400);
    }

    const id = crypto.randomUUID();
    const { name, taxCode, address, contactEmail } = parsed.data;

    const existingClient = await deps.db.query<{ id: string }>(
      'SELECT id FROM identity.clients WHERE tenant_id = $1 AND tax_code = $2 LIMIT 1',
      [tenant.tenantId, taxCode],
    );
    if (existingClient.length > 0) {
      return c.json({ error: 'Client tax code already exists for this tenant' }, 409);
    }

    let inserted: ClientRow[];
    try {
      inserted = await deps.db.query<ClientRow>(
        'INSERT INTO identity.clients (id, tenant_id, name, tax_code, address, contact_email) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, tenant_id, name, tax_code, address, contact_email, created_at',
        [id, tenant.tenantId, name, taxCode, address ?? null, contactEmail ?? null],
      );
    } catch (err) {
      if (isUniqueViolation(err)) {
        return c.json({ error: 'Client tax code already exists for this tenant' }, 409);
      }
      throw err;
    }

    const row: ClientRow = inserted[0] ?? {
      id,
      tenant_id: tenant.tenantId,
      name,
      tax_code: taxCode,
      address: address ?? null,
      contact_email: contactEmail ?? null,
      created_at: new Date().toISOString(),
    };

    return c.json({ client: mapClient(row) }, 201);
  });

  app.get('/', async (c) => {
    const tenant = c.get('tenant');
    const rows = await deps.db.query<ClientRow>(
      'SELECT id, tenant_id, name, tax_code, address, contact_email, created_at FROM identity.clients WHERE tenant_id = $1 ORDER BY created_at DESC',
      [tenant.tenantId],
    );

    return c.json({ clients: rows.map(mapClient) });
  });

  return app;
}
