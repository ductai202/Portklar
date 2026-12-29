import { neon } from '@neondatabase/serverless';

export interface QueryExecutor {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
}

/**
 * Production Neon PostgreSQL serverless adapter (HTTP fetch based, Workers compatible).
 */
export class NeonQueryExecutor implements QueryExecutor {
  private readonly sqlClient: ReturnType<typeof neon>;

  constructor(databaseUrl: string) {
    this.sqlClient = neon(databaseUrl);
  }

  async query<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ): Promise<T[]> {
    const rows = await this.sqlClient(sql, params);
    return rows as T[];
  }
}
