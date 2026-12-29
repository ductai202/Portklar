import { describe, expect, it } from 'vitest';
import type { QueryExecutor } from '../src/db/client';
import { createApp } from '../src/index';

interface TenantRow {
  id: string;
  name: string;
  tax_code: string | null;
  created_at: string;
}

interface UserRow {
  id: string;
  tenant_id: string;
  email: string;
  password_hash: string;
  full_name: string | null;
  role: 'Admin' | 'Declarant' | 'Reviewer';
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

function createInMemoryIdentityDb(): QueryExecutor {
  const tenants: TenantRow[] = [];
  const users: UserRow[] = [];
  const clients: ClientRow[] = [];

  return {
    async query<T = Record<string, unknown>>(
      sql: string,
      params: unknown[] = [],
    ): Promise<T[]> {
      const normalized = sql.replace(/\s+/g, ' ').trim().toLowerCase();

      if (normalized.startsWith('select id from identity.users where email =')) {
        const email = String(params[0]).toLowerCase();
        const found = users.filter((u) => u.email.toLowerCase() === email);
        return found.map((u) => ({ id: u.id })) as T[];
      }

      if (normalized.startsWith('insert into identity.tenants')) {
        const [id, name, taxCode] = params as [string, string, string | null];
        const row: TenantRow = {
          id,
          name,
          tax_code: taxCode ?? null,
          created_at: new Date().toISOString(),
        };
        tenants.push(row);
        return [row] as T[];
      }

      if (normalized.startsWith('insert into identity.users')) {
        const [id, tenantId, email, passwordHash, fullName, role] = params as [
          string,
          string,
          string,
          string,
          string | null,
          UserRow['role'],
        ];
        const row: UserRow = {
          id,
          tenant_id: tenantId,
          email: email.toLowerCase(),
          password_hash: passwordHash,
          full_name: fullName ?? null,
          role,
          created_at: new Date().toISOString(),
        };
        users.push(row);
        return [row] as T[];
      }

      if (
        normalized.startsWith('select') &&
        normalized.includes('from identity.users') &&
        normalized.includes('where email =')
      ) {
        const email = String(params[0]).toLowerCase();
        return users.filter((u) => u.email.toLowerCase() === email) as T[];
      }

      if (normalized.startsWith('insert into identity.clients')) {
        const [id, tenantId, name, taxCode, address, contactEmail] = params as [
          string,
          string,
          string,
          string,
          string | null,
          string | null,
        ];
        const row: ClientRow = {
          id,
          tenant_id: tenantId,
          name,
          tax_code: taxCode,
          address: address ?? null,
          contact_email: contactEmail ?? null,
          created_at: new Date().toISOString(),
        };
        clients.push(row);
        return [row] as T[];
      }

      if (
        normalized.startsWith('select') &&
        normalized.includes('from identity.clients') &&
        normalized.includes('where tenant_id =')
      ) {
        const tenantId = String(params[0]);
        return clients.filter((c) => c.tenant_id === tenantId) as T[];
      }

      throw new Error(`Unhandled SQL in test double: ${sql}`);
    },
  };
}

const TEST_JWT_SECRET = 'test-secret-key-for-portklar-mvp-32bytes!';

async function registerTenant(
  app: ReturnType<typeof createApp>,
  payload: {
    tenantName: string;
    taxCode?: string;
    email: string;
    password: string;
    fullName?: string;
  },
): Promise<{ token: string; tenantId: string; userId: string }> {
  const res = await app.request('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  expect(res.status).toBe(201);
  return res.json();
}

describe('Identity & Multi-Tenant Auth', () => {
  it('isolates GET /api/clients strictly by authenticated tenantId', async () => {
    const db = createInMemoryIdentityDb();
    const app = createApp({ db, jwtSecret: TEST_JWT_SECRET });

    const tenantA = await registerTenant(app, {
      tenantName: 'Dai ly A Logistics',
      taxCode: '0311111111',
      email: 'admin@tenant-a.vn',
      password: 'PasswordA!123',
      fullName: 'Nguyen Van A',
    });

    const tenantB = await registerTenant(app, {
      tenantName: 'Dai ly B Customs',
      taxCode: '0322222222',
      email: 'admin@tenant-b.vn',
      password: 'PasswordB!123',
      fullName: 'Tran Thi B',
    });

    const createClientA = await app.request('/api/clients', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tenantA.token}`,
      },
      body: JSON.stringify({
        name: 'Cong ty TNHH Khach Hang A',
        taxCode: '0100000001',
        address: 'Quan 1, TP.HCM',
      }),
    });
    expect(createClientA.status).toBe(201);

    const createClientB = await app.request('/api/clients', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tenantB.token}`,
      },
      body: JSON.stringify({
        name: 'Cong ty CP Khach Hang B',
        taxCode: '0100000002',
        address: 'Hai Phong',
      }),
    });
    expect(createClientB.status).toBe(201);

    const listA = await app.request('/api/clients', {
      method: 'GET',
      headers: { Authorization: `Bearer ${tenantA.token}` },
    });
    expect(listA.status).toBe(200);
    const bodyA = (await listA.json()) as { clients: Array<{ name: string; tenantId: string }> };
    expect(bodyA.clients).toHaveLength(1);
    expect(bodyA.clients[0].name).toBe('Cong ty TNHH Khach Hang A');
    expect(bodyA.clients[0].tenantId).toBe(tenantA.tenantId);
  });

  it('returns 401 when Authorization header is missing or invalid', async () => {
    const db = createInMemoryIdentityDb();
    const app = createApp({ db, jwtSecret: TEST_JWT_SECRET });

    const missingRes = await app.request('/api/clients', { method: 'GET' });
    expect(missingRes.status).toBe(401);

    const invalidRes = await app.request('/api/clients', {
      method: 'GET',
      headers: { Authorization: 'Bearer not-a-valid-jwt-token' },
    });
    expect(invalidRes.status).toBe(401);
  });

  it('login returns valid JWT for registered user and rejects wrong password with 401', async () => {
    const db = createInMemoryIdentityDb();
    const app = createApp({ db, jwtSecret: TEST_JWT_SECRET });

    await registerTenant(app, {
      tenantName: 'Portklar Agency',
      email: 'ops@portklar.vn',
      password: 'CorrectHorseBatteryStaple!1',
    });

    const badLogin = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'ops@portklar.vn',
        password: 'WrongPassword!1',
      }),
    });
    expect(badLogin.status).toBe(401);

    const goodLogin = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'ops@portklar.vn',
        password: 'CorrectHorseBatteryStaple!1',
      }),
    });
    expect(goodLogin.status).toBe(200);
    const loginBody = (await goodLogin.json()) as { token: string; user: { email: string } };
    expect(typeof loginBody.token).toBe('string');
    expect(loginBody.token.split('.')).toHaveLength(3);
    expect(loginBody.user.email).toBe('ops@portklar.vn');

    const clientsRes = await app.request('/api/clients', {
      method: 'GET',
      headers: { Authorization: `Bearer ${loginBody.token}` },
    });
    expect(clientsRes.status).toBe(200);
  });
});
