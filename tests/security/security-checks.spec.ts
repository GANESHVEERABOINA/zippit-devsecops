import { test, expect } from '@playwright/test';

const GATEWAY_URL = process.env.ZIPPIT_GATEWAY_URL || 'http://localhost:8080';

test.describe('ZIPPIT Public Gateway Security Controls', () => {
  test('blocks external calls to internal service paths and rejects forged headers', async ({ request }) => {
    const internalRes = await request.get(`${GATEWAY_URL}/api/v1/inventory/internal/reserve`);
    expect([401, 403]).toContain(internalRes.status());

    const ordersUnauth = await request.get(`${GATEWAY_URL}/api/v1/orders`, {
      headers: {
        'X-User-Id': '10000000-0000-4000-8000-000000000001',
        'X-Service-Token': 'forged',
      },
    });
    expect(ordersUnauth.status()).toBe(401);
  });

  test('forbids public registration with ADMIN role', async ({ request }) => {
    const res = await request.post(`${GATEWAY_URL}/api/v1/auth/register`, {
      data: {
        fullName: 'Attacker',
        email: 'attacker@example.com',
        password: 'StrongPassword@2026!',
        role: 'ADMIN',
      },
    });
    expect([400, 403]).toContain(res.status());
  });
});
