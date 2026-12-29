export type UserRole = 'Admin' | 'Declarant' | 'Reviewer';

export interface TenantContext {
  tenantId: string;
  userId: string;
  email: string;
  role: UserRole;
}

export interface Env {
  DATABASE_URL: string;
  JWT_SECRET: string;
  AI_PROVIDER?: 'gemini' | 'openai' | 'anthropic' | string;
  GEMINI_API_KEY?: string;
  OPENAI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  R2_BUCKET?: R2Bucket;
  ENVIRONMENT?: string;
  CORS_ORIGIN?: string;
  SUPER_ADMIN_EMAILS?: string;
}

export interface AppVariables {
  tenant: TenantContext;
}
