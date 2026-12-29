import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { NeonQueryExecutor, type QueryExecutor } from './db/client';
import type { AppVariables, Env } from './env';
import type { LLMProvider } from './modules/ai/providers/types';
import { createAdminRoutes } from './modules/admin/routes';
import { createExportRoutes } from './modules/export/routes';
import { createAuthRoutes, createClientRoutes } from './modules/identity/routes';
import { createMasterdataRoutes } from './modules/masterdata/routes';
import { createShipmentRoutes } from './modules/shipments/routes';
import { R2ObjectStorage, type ObjectStorage } from './modules/shipments/storage';

export interface AppDeps {
  db: QueryExecutor;
  storage?: ObjectStorage;
  llm?: LLMProvider;
  jwtSecret?: string;
  corsOrigin?: string;
  superAdminEmails?: string;
}

export function createApp(deps: AppDeps) {
  const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

  app.use(
    '/api/*',
    cors({
      origin: (origin, c) => {
        const configured = deps.corsOrigin ?? c.env?.CORS_ORIGIN;
        if (!configured || configured === '*') {
          return origin || '*';
        }
        const allowed = configured
          .split(',')
          .map((s: string) => s.trim())
          .filter(Boolean);
        return allowed.includes(origin) ? origin : '';
      },
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization'],
      exposeHeaders: ['Content-Disposition'],
    }),
  );

  app.get('/api/health', (c) => {
    return c.json({
      status: 'ok',
      service: 'portklar-worker',
      timestamp: new Date().toISOString(),
    });
  });

  app.route('/api/auth', createAuthRoutes({ db: deps.db, jwtSecret: deps.jwtSecret }));
  app.route('/api/clients', createClientRoutes({ db: deps.db, jwtSecret: deps.jwtSecret }));
  app.route(
    '/api/admin',
    createAdminRoutes({
      db: deps.db,
      jwtSecret: deps.jwtSecret,
      superAdminEmails: deps.superAdminEmails,
    }),
  );
  app.route('/api/masterdata', createMasterdataRoutes({ db: deps.db, jwtSecret: deps.jwtSecret }));
  app.route(
    '/api/shipments',
    createExportRoutes({ db: deps.db, jwtSecret: deps.jwtSecret }),
  );
  app.route(
    '/api/shipments',
    createShipmentRoutes({
      db: deps.db,
      storage: deps.storage,
      llm: deps.llm,
      jwtSecret: deps.jwtSecret,
    }),
  );

  return app;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const db = new NeonQueryExecutor(env.DATABASE_URL);
    const storage = env.R2_BUCKET ? new R2ObjectStorage(env.R2_BUCKET) : undefined;
    const app = createApp({
      db,
      storage,
      jwtSecret: env.JWT_SECRET,
      corsOrigin: env.CORS_ORIGIN,
      superAdminEmails: env.SUPER_ADMIN_EMAILS,
    });
    return app.fetch(request, env, ctx);
  },
};
