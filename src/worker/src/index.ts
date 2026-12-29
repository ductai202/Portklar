import { Hono } from 'hono';
import { NeonQueryExecutor, type QueryExecutor } from './db/client';
import type { AppVariables, Env } from './env';
import { createAuthRoutes, createClientRoutes } from './modules/identity/routes';
import { createMasterdataRoutes } from './modules/masterdata/routes';

export interface AppDeps {
  db: QueryExecutor;
  jwtSecret?: string;
}

export function createApp(deps: AppDeps) {
  const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

  app.get('/api/health', (c) => {
    return c.json({
      status: 'ok',
      service: 'portklar-worker',
      timestamp: new Date().toISOString(),
    });
  });

  app.route('/api/auth', createAuthRoutes({ db: deps.db, jwtSecret: deps.jwtSecret }));
  app.route('/api/clients', createClientRoutes({ db: deps.db, jwtSecret: deps.jwtSecret }));
  app.route('/api/masterdata', createMasterdataRoutes({ db: deps.db, jwtSecret: deps.jwtSecret }));

  return app;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const db = new NeonQueryExecutor(env.DATABASE_URL);
    const app = createApp({ db, jwtSecret: env.JWT_SECRET });
    return app.fetch(request, env, ctx);
  },
};
