export function buildOpenApiSpec(version: string): Record<string, unknown> {
  return {
    openapi: '3.0.3',
    info: {
      title: 'Zippit Auth Service API',
      version,
      description: 'Authentication, RBAC, RS256 JWT rotation, refresh token rotation, and Admin TOTP MFA.',
    },
    paths: {
      '/api/v1/auth/register': { post: { summary: 'Register customer, store owner, or delivery partner (ADMIN forbidden)' } },
      '/api/v1/auth/login': { post: { summary: 'Authenticate user; returns MFA challenge for ADMIN' } },
      '/api/v1/auth/mfa/verify': { post: { summary: 'Verify Admin TOTP MFA code and issue session tokens' } },
      '/api/v1/auth/refresh': { post: { summary: 'Rotate refresh token with reuse detection and CSRF check' } },
      '/api/v1/auth/logout': { post: { summary: 'Revoke refresh token family and clear session cookies' } },
      '/api/v1/auth/.well-known/jwks.json': { get: { summary: 'Public JWKS for asymmetric JWT verification' } },
      '/api/v1/auth/me': { get: { summary: 'Inspect authenticated caller identity claims' } },
      '/api/v1/auth/admin/users': { get: { summary: 'Admin list platform accounts' } },
      '/api/v1/auth/admin/users/{id}/status': { patch: { summary: 'Admin approve or suspend account' } },
      '/api/v1/auth/admin/audit-logs': { get: { summary: 'Admin read security audit records' } },
      '/health/live': { get: { summary: 'Process liveness probe' } },
      '/health/ready': { get: { summary: 'Dependency readiness probe' } },
      '/metrics': { get: { summary: 'Prometheus metrics' } },
    },
  };
}
