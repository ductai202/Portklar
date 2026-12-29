import { Hono } from 'hono';
import { z } from 'zod';
import type { QueryExecutor } from '../../db/client';
import type { AppVariables, Env } from '../../env';
import { authMiddleware } from '../identity/middleware';

export interface AdminRoutesDeps {
  db: QueryExecutor;
  jwtSecret?: string;
  superAdminEmails?: string;
}

function parseAllowlist(raw?: string): Set<string> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

const toggleRuleSchema = z.object({
  active: z.boolean(),
});

const switchProviderSchema = z.object({
  provider: z.enum(['openai', 'anthropic', 'gemini']),
});

export interface ProviderCheckResult {
  provider: 'openai' | 'anthropic' | 'gemini';
  configured: boolean;
  status: 'ok' | 'limit_reached' | 'error' | 'not_configured';
  httpStatus?: number;
  latencyMs?: number;
  message: string;
}

async function pingProvider(
  provider: 'openai' | 'anthropic' | 'gemini',
  env?: Env,
): Promise<ProviderCheckResult> {
  const start = Date.now();
  try {
    if (provider === 'openai') {
      const key = env?.OPENAI_API_KEY;
      if (!key) {
        return { provider, configured: false, status: 'not_configured', message: 'Chưa cấu hình OPENAI_API_KEY' };
      }
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({
          model: 'gpt-4.1-mini',
          messages: [{ role: 'user', content: 'Respond with JSON: {"ok":true}' }],
          response_format: { type: 'json_object' },
          max_tokens: 10,
        }),
      });
      const latencyMs = Date.now() - start;
      if (res.ok) {
        return { provider, configured: true, status: 'ok', httpStatus: res.status, latencyMs, message: 'Sẵn sàng (OpenAI gpt-4.1-mini)' };
      }
      const body = await res.text();
      const status = res.status === 429 || /limit|quota/i.test(body) ? 'limit_reached' : 'error';
      return {
        provider,
        configured: true,
        status,
        httpStatus: res.status,
        latencyMs,
        message: status === 'limit_reached' ? 'Đã chạm giới hạn / hết quota' : `OpenAI trả HTTP ${res.status}`,
      };
    }

    if (provider === 'anthropic') {
      const key = env?.ANTHROPIC_API_KEY;
      if (!key) {
        return { provider, configured: false, status: 'not_configured', message: 'Chưa cấu hình ANTHROPIC_API_KEY' };
      }
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': key,
          'anthropic-version': '2023-06-01',
        },
        signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({
          model: 'claude-haiku-4-5-20251001',
          max_tokens: 10,
          messages: [{ role: 'user', content: 'ok' }],
        }),
      });
      const latencyMs = Date.now() - start;
      if (res.ok) {
        return { provider, configured: true, status: 'ok', httpStatus: res.status, latencyMs, message: 'Sẵn sàng (Claude Haiku 4.5)' };
      }
      const body = await res.text();
      const status = res.status === 429 || /limit|quota/i.test(body) ? 'limit_reached' : 'error';
      return {
        provider,
        configured: true,
        status,
        httpStatus: res.status,
        latencyMs,
        message: status === 'limit_reached' ? 'Đã chạm giới hạn / hết quota' : `Anthropic trả HTTP ${res.status}`,
      };
    }

    const key = env?.GEMINI_API_KEY;
    if (!key) {
      return { provider, configured: false, status: 'not_configured', message: 'Chưa cấu hình GEMINI_API_KEY' };
    }
    const res = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({
          contents: [{ parts: [{ text: 'ok' }] }],
          generationConfig: { maxOutputTokens: 5 },
        }),
      },
    );
    const latencyMs = Date.now() - start;
    if (res.ok) {
      return { provider, configured: true, status: 'ok', httpStatus: res.status, latencyMs, message: 'Sẵn sàng (Gemini 2.5 Flash)' };
    }
    const body = await res.text();
    const status = res.status === 429 || /limit|quota/i.test(body) ? 'limit_reached' : 'error';
    return {
      provider,
      configured: true,
      status,
      httpStatus: res.status,
      latencyMs,
      message: status === 'limit_reached' ? 'Đã chạm giới hạn / hết quota' : `Gemini trả HTTP ${res.status}`,
    };
  } catch {
    return {
      provider,
      configured: true,
      status: 'error',
      latencyMs: Date.now() - start,
      message: 'Lỗi kết nối hoặc hết thời gian chờ (timeout)',
    };
  }
}

export function createAdminRoutes(deps: AdminRoutesDeps) {
  const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

  app.use('*', authMiddleware(deps.jwtSecret));

  const isSuperAdmin = (email: string, envEmails?: string): boolean => {
    const allow = parseAllowlist(deps.superAdminEmails ?? envEmails);
    return allow.has(email.trim().toLowerCase());
  };

  // Register /me BEFORE the super-admin guard (no endsWith bypass on PATCH /rules/me!)
  app.get('/me', (c) => {
    const tenant = c.get('tenant');
    return c.json({
      isSuperAdmin: isSuperAdmin(tenant.email, c.env?.SUPER_ADMIN_EMAILS),
      email: tenant.email,
    });
  });

  app.use('*', async (c, next) => {
    const tenant = c.get('tenant');
    if (!isSuperAdmin(tenant.email, c.env?.SUPER_ADMIN_EMAILS)) {
      return c.json({ error: 'Forbidden: super admin access required' }, 403);
    }
    await next();
  });

  app.get('/overview', async (c) => {
    try {
      const [
        tenantsRow,
        usersRow,
        clientsRow,
        shipmentsRow,
        statusRows,
        linesRow,
        warningsRow,
        memoryRow,
        tariffsRow,
        rulesRow,
      ] = await Promise.all([
        deps.db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM identity.tenants'),
        deps.db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM identity.users'),
        deps.db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM identity.clients'),
        deps.db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM shipments.shipments'),
        deps.db.query<{ status: string; c: number }>(
          'SELECT status, COUNT(*)::int AS c FROM shipments.shipments GROUP BY status',
        ),
        deps.db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM shipments.line_items'),
        deps.db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM shipments.warnings'),
        deps.db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM tenant_memory.entries'),
        deps.db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM shared.tariff_items'),
        deps.db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM shared.compliance_rules'),
      ]);

      const shipmentsByStatus: Record<string, number> = {};
      for (const r of statusRows) {
        shipmentsByStatus[r.status] = Number(r.c);
      }

      return c.json({
        tenants: Number(tenantsRow[0]?.c ?? 0),
        users: Number(usersRow[0]?.c ?? 0),
        clients: Number(clientsRow[0]?.c ?? 0),
        shipments: Number(shipmentsRow[0]?.c ?? 0),
        shipmentsByStatus,
        lineItems: Number(linesRow[0]?.c ?? 0),
        warnings: Number(warningsRow[0]?.c ?? 0),
        memoryEntries: Number(memoryRow[0]?.c ?? 0),
        tariffs: Number(tariffsRow[0]?.c ?? 0),
        rules: Number(rulesRow[0]?.c ?? 0),
      });
    } catch (err) {
      console.error('Admin overview failed:', err);
      return c.json({ error: 'Internal server error' }, 500);
    }
  });

  app.get('/tenants', async (c) => {
    try {
      const rows = await deps.db.query<{
        id: string;
        name: string;
        tax_code: string | null;
        created_at: string;
        user_count: number;
        client_count: number;
        shipment_count: number;
      }>(
        `SELECT t.id, t.name, t.tax_code, t.created_at,
                (SELECT COUNT(*)::int FROM identity.users u WHERE u.tenant_id = t.id) AS user_count,
                (SELECT COUNT(*)::int FROM identity.clients cl WHERE cl.tenant_id = t.id) AS client_count,
                (SELECT COUNT(*)::int FROM shipments.shipments s WHERE s.tenant_id = t.id) AS shipment_count
         FROM identity.tenants t
         ORDER BY t.created_at DESC
         LIMIT 100`,
      );

      return c.json({
        tenants: rows.map((r) => ({
          id: r.id,
          name: r.name,
          taxCode: r.tax_code,
          createdAt: r.created_at,
          userCount: Number(r.user_count ?? 0),
          clientCount: Number(r.client_count ?? 0),
          shipmentCount: Number(r.shipment_count ?? 0),
        })),
      });
    } catch (err) {
      console.error('Admin tenants failed:', err);
      return c.json({ error: 'Internal server error' }, 500);
    }
  });

  app.get('/shipments', async (c) => {
    try {
      const rows = await deps.db.query<{
        id: string;
        reference_no: string;
        direction: string;
        regime_code: string | null;
        status: string;
        currency: string;
        created_at: string;
        tenant_name: string;
        client_name: string;
        line_count: number;
        warning_count: number;
      }>(
        `SELECT s.id, s.reference_no, s.direction, s.regime_code, s.status, s.currency, s.created_at,
                t.name AS tenant_name,
                cl.name AS client_name,
                (SELECT COUNT(*)::int FROM shipments.line_items li WHERE li.shipment_id = s.id) AS line_count,
                (SELECT COUNT(*)::int FROM shipments.warnings w WHERE w.shipment_id = s.id) AS warning_count
         FROM shipments.shipments s
         JOIN identity.tenants t ON t.id = s.tenant_id
         JOIN identity.clients cl ON cl.id = s.client_id
         ORDER BY s.created_at DESC
         LIMIT 100`,
      );

      return c.json({
        shipments: rows.map((r) => ({
          id: r.id,
          referenceNo: r.reference_no,
          direction: r.direction,
          regimeCode: r.regime_code,
          status: r.status,
          currency: r.currency,
          createdAt: r.created_at,
          tenantName: r.tenant_name,
          clientName: r.client_name,
          lineCount: Number(r.line_count ?? 0),
          warningCount: Number(r.warning_count ?? 0),
        })),
      });
    } catch (err) {
      console.error('Admin shipments failed:', err);
      return c.json({ error: 'Internal server error' }, 500);
    }
  });

  app.get('/ai-providers', async (c) => {
    let dbVal: string | undefined;
    try {
      const rows = await deps.db.query<{ value: string }>(
        `SELECT value FROM shared.system_settings WHERE key = 'active_ai_provider' LIMIT 1`,
      );
      dbVal = rows[0]?.value?.trim().toLowerCase();
    } catch {
      // Fall back to env.AI_PROVIDER if system_settings table is not yet migrated
    }
    const envVal = (c.env?.AI_PROVIDER ?? 'gemini').trim().toLowerCase();
    const isValidDbVal = dbVal === 'openai' || dbVal === 'anthropic' || dbVal === 'gemini';
    return c.json({
      activeProvider: isValidDbVal ? dbVal : envVal,
      source: isValidDbVal ? 'db' : 'env',
      configured: {
        openai: Boolean(c.env?.OPENAI_API_KEY),
        anthropic: Boolean(c.env?.ANTHROPIC_API_KEY),
        gemini: Boolean(c.env?.GEMINI_API_KEY),
      },
    });
  });

  app.patch('/ai-provider', async (c) => {
    const parsed = switchProviderSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: 'Invalid provider' }, 400);
    }
    const keyPresent =
      parsed.data.provider === 'openai'
        ? Boolean(c.env?.OPENAI_API_KEY)
        : parsed.data.provider === 'anthropic'
          ? Boolean(c.env?.ANTHROPIC_API_KEY)
          : Boolean(c.env?.GEMINI_API_KEY);
    if (!keyPresent) {
      return c.json({ error: `Provider ${parsed.data.provider} is not configured` }, 400);
    }
    try {
      await deps.db.query(
        `INSERT INTO shared.system_settings (key, value, updated_at)
         VALUES ('active_ai_provider', $1, NOW())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [parsed.data.provider],
      );
      return c.json({ activeProvider: parsed.data.provider, source: 'db' });
    } catch (err) {
      console.error('Admin switch ai-provider failed:', err);
      return c.json({ error: 'Internal server error' }, 500);
    }
  });

  app.post('/ai-providers/check', async (c) => {
    const results = await Promise.all([
      pingProvider('openai', c.env),
      pingProvider('anthropic', c.env),
      pingProvider('gemini', c.env),
    ]);
    return c.json({ results });
  });

  app.get('/rules', async (c) => {
    try {
      const rows = await deps.db.query<{
        id: string;
        hs_prefix: string;
        rule_type: string;
        authority: string | null;
        legal_basis: string;
        title_vi: string;
        severity: string;
        active: boolean;
      }>(
        `SELECT id, hs_prefix, rule_type, authority, legal_basis, title_vi, severity, active
         FROM shared.compliance_rules
         ORDER BY hs_prefix, id`,
      );

      return c.json({
        rules: rows.map((r) => ({
          id: r.id,
          hsPrefix: r.hs_prefix,
          ruleType: r.rule_type,
          authority: r.authority,
          legalBasis: r.legal_basis,
          titleVi: r.title_vi,
          severity: r.severity,
          active: Boolean(r.active),
        })),
      });
    } catch (err) {
      console.error('Admin rules failed:', err);
      return c.json({ error: 'Internal server error' }, 500);
    }
  });

  app.patch('/rules/:id', async (c) => {
    const id = c.req.param('id');
    const parsed = toggleRuleSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: 'Invalid payload' }, 400);
    }
    try {
      const rows = await deps.db.query<{ id: string; active: boolean }>(
        `UPDATE shared.compliance_rules
         SET active = $1, updated_at = NOW()
         WHERE id = $2
         RETURNING id, active`,
        [parsed.data.active, id],
      );
      if (rows.length === 0) {
        return c.json({ error: 'Rule not found' }, 404);
      }
      return c.json({ rule: rows[0] });
    } catch (err) {
      console.error('Admin toggle rule failed:', err);
      return c.json({ error: 'Internal server error' }, 500);
    }
  });

  return app;
}
