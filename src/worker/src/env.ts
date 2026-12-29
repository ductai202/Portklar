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
  GEMINI_API_KEY?: string;
  R2_BUCKET?: R2Bucket;
  ENVIRONMENT?: string;
}

export interface AppVariables {
  tenant: TenantContext;
}
