import { describe, expect, it } from 'vitest';
import type { QueryExecutor } from '../src/db/client';
import { createApp } from '../src/index';
import { signJwt } from '../src/modules/identity/jwt';

const JWT_SECRET = 'test-secret-for-admin-console-at-least-32-chars';

function createFakeAdminDb(): QueryExecutor {
  const rules = [
    {
      id: 'rule-led-9405',
      hs_prefix: '9405',
      rule_type: 'SPECIALIZED_INSPECTION',
      authority: 'Bộ KH&CN',
      legal_basis: 'QCVN 19:2019/BKHCN',
      title_vi: 'Kiểm tra chất lượng đèn LED',
      severity: 'BLOCKER',
      active: true,
    },
  ];

  return {
    async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
      if (sql.includes('COUNT(*)::int AS c FROM identity.tenants')) return [{ c: 2 }] as T[];
      if (sql.includes('COUNT(*)::int AS c FROM identity.users')) return [{ c: 3 }] as T[];
      if (sql.includes('COUNT(*)::int AS c FROM identity.clients')) return [{ c: 4 }] as T[];
      if (sql.includes('GROUP BY status')) {
        return [
          { status: 'READY_FOR_REVIEW', c: 2 },
          { status: 'EXPORTED', c: 1 },
        ] as T[];
      }
      if (sql.includes('COUNT(*)::int AS c FROM shipments.shipments')) return [{ c: 3 }] as T[];
      if (sql.includes('COUNT(*)::int AS c FROM shipments.line_items')) return [{ c: 18 }] as T[];
      if (sql.includes('COUNT(*)::int AS c FROM shipments.warnings')) return [{ c: 7 }] as T[];
      if (sql.includes('COUNT(*)::int AS c FROM tenant_memory.entries')) return [{ c: 5 }] as T[];
      if (sql.includes('COUNT(*)::int AS c FROM shared.tariff_items')) return [{ c: 5 }] as T[];
      if (sql.includes('COUNT(*)::int AS c FROM shared.compliance_rules')) return [{ c: 1 }] as T[];
      if (sql.includes('FROM identity.tenants t')) {
        return [
          {
            id: 't1',
            name: 'Đại lý Test',
            tax_code: '0101234567',
            created_at: '2026-12-30T00:00:00Z',
            user_count: 1,
            client_count: 2,
            shipment_count: 3,
          },
        ] as T[];
      }
      if (sql.includes('FROM shipments.shipments s')) {
        return [
          {
            id: 's1',
            reference_no: 'REF-001',
            direction: 'IMPORT',
            regime_code: 'A11',
            status: 'READY_FOR_REVIEW',
            currency: 'USD',
            created_at: '2026-12-30T00:00:00Z',
            tenant_name: 'Đại lý Test',
            client_name: 'Công ty ABC',
            line_count: 8,
            warning_count: 3,
          },
        ] as T[];
      }
      if (sql.includes('SELECT id, hs_prefix')) {
        return rules as unknown as T[];
      }
      if (sql.includes('UPDATE shared.compliance_rules')) {
        const active = Boolean(params[0]);
        const id = String(params[1]);
        const rule = rules.find((r) => r.id === id);
        if (!rule) return [];
        rule.active = active;
        return [{ id: rule.id, active: rule.active }] as T[];
      }
      return [];
    },
  };
}

describe('Super Admin Console (/api/admin/*)', () => {
  it('blocks non-super-admin users with 403 and exposes isSuperAdmin=false on /me', async () => {
    const app = createApp({
      db: createFakeAdminDb(),
      jwtSecret: JWT_SECRET,
      superAdminEmails: 'boss@portklar.dev',
    });
    const token = await signJwt(
      { tenantId: 't1', userId: 'u1', email: 'regular@agency.vn', role: 'Admin' },
      JWT_SECRET,
    );

    const me = await app.request('/api/admin/me', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({ isSuperAdmin: false, email: 'regular@agency.vn' });

    const overview = await app.request('/api/admin/overview', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(overview.status).toBe(403);

    const bypassAttempt = await app.request('/api/admin/rules/me', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: false }),
    });
    expect(bypassAttempt.status).toBe(403);
  });

  it('allows super admin to inspect overview, tenants, shipments, rules, and toggle rules', async () => {
    const app = createApp({
      db: createFakeAdminDb(),
      jwtSecret: JWT_SECRET,
      superAdminEmails: 'boss@portklar.dev',
    });
    const token = await signJwt(
      { tenantId: 't1', userId: 'u1', email: 'boss@portklar.dev', role: 'Admin' },
      JWT_SECRET,
    );
    const headers = { Authorization: `Bearer ${token}` };

    const me = await app.request('/api/admin/me', { headers });
    expect(await me.json()).toEqual({ isSuperAdmin: true, email: 'boss@portklar.dev' });

    const overview = (await (await app.request('/api/admin/overview', { headers })).json()) as {
      tenants: number;
      shipments: number;
    };
    expect(overview.tenants).toBe(2);
    expect(overview.shipments).toBe(3);

    const tenants = (await (await app.request('/api/admin/tenants', { headers })).json()) as {
      tenants: Array<{ name: string }>;
    };
    expect(tenants.tenants[0].name).toBe('Đại lý Test');

    const shipments = (await (await app.request('/api/admin/shipments', { headers })).json()) as {
      shipments: Array<{ referenceNo: string }>;
    };
    expect(shipments.shipments[0].referenceNo).toBe('REF-001');

    const toggled = await app.request('/api/admin/rules/rule-led-9405', {
      method: 'PATCH',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: false }),
    });
    expect(toggled.status).toBe(200);
    expect(await toggled.json()).toEqual({ rule: { id: 'rule-led-9405', active: false } });
  });
});
