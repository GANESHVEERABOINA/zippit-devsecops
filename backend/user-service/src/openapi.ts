export function buildOpenApiSpec(version: string): Record<string, unknown> {
  return {
    openapi: '3.0.3',
    info: { title: 'Zippit User Service API', version },
    paths: {
      '/api/v1/users/me': { get: { summary: 'Get authenticated profile' }, patch: { summary: 'Update profile and preferences' } },
      '/api/v1/users/me/addresses': { get: { summary: 'List saved Hyderabad addresses' }, post: { summary: 'Create saved address' } },
      '/api/v1/users/me/addresses/{addressId}': { patch: { summary: 'Update own address' }, delete: { summary: 'Delete own address' } },
      '/api/v1/users/admin/profiles': { get: { summary: 'Admin list customer profiles' } },
      '/health/live': { get: { summary: 'Liveness probe' } },
      '/health/ready': { get: { summary: 'Readiness probe' } },
      '/metrics': { get: { summary: 'Prometheus metrics' } },
    },
  };
}
