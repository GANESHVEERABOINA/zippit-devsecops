import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from '../App';

describe('Zippit Admin Dashboard MFA Login Gate & Analytics', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('enforces two-step login -> auto-submit TOTP flow, generic error handling, and renders INR KPIs without NaN', async () => {
    let mfaStepCalls = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.includes('/config.json')) return new Response(JSON.stringify({ apiBaseUrl: '/api/v1' }), { status: 200 });
        if (input.includes('/auth/refresh')) return new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED' } }), { status: 401 });
        if (input.includes('/auth/login')) {
          const parsed = JSON.parse(String(init?.body ?? '{}')) as { password?: string };
          if (parsed.password === 'wrong') {
            return new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Invalid credentials' } }), { status: 401 });
          }
          return new Response(
            JSON.stringify({
              mfaRequired: true,
              mfaChallengeToken: 'mfa-chal-1',
              user: { id: 'adm-1', email: 'admin@company.com', fullName: 'Platform Admin', role: 'ADMIN', status: 'ACTIVE' },
            }),
            { status: 200 },
          );
        }
        if (input.includes('/auth/mfa/verify')) {
          mfaStepCalls += 1;
          return new Response(
            JSON.stringify({
              accessToken: 'adm-jwt-1',
              user: { id: 'adm-1', email: 'admin@company.com', fullName: 'Platform Admin', role: 'ADMIN', status: 'ACTIVE', mfaVerified: true },
            }),
            { status: 200 },
          );
        }
        if (input.includes('/payments/admin/analytics')) {
          return new Response(
            JSON.stringify({
              policy: { deliveryChargePaise: 3000, freeDeliveryThresholdPaise: 59900, platformFeePaise: 500, storeCommissionBps: 1000 },
              summary: {
                totalTransactions: 2,
                succeededCount: 1,
                refundedCount: 0,
                failedCount: 1,
                totalGrossMerchandisePaise: 53500,
                totalPlatformGrossRevenuePaise: 5500,
                totalStoreNetSettlementPaise: 45000,
                totalPartnerCompensationPaise: 3000,
              },
              payments: [],
              settlements: [],
            }),
            { status: 200 },
          );
        }
        if (input.includes('/stores/admin/all')) return new Response(JSON.stringify({ stores: [] }), { status: 200 });
        if (input.includes('/delivery/admin/partners')) return new Response(JSON.stringify({ partners: [] }), { status: 200 });
        if (input.includes('/catalog/categories')) return new Response(JSON.stringify({ categories: [] }), { status: 200 });
        if (input.includes('/orders/admin/stream')) {
          return new Response('event: connected\ndata: {"status":"connected"}\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } });
        }
        if (input.includes('/orders/admin')) return new Response(JSON.stringify({ orders: [] }), { status: 200 });
        if (input.includes('/auth/admin/users')) return new Response(JSON.stringify({ users: [] }), { status: 200 });
        if (input.includes('/support/admin/tickets')) return new Response(JSON.stringify({ tickets: [] }), { status: 200 });
        if (input.includes('/support/admin/disputes')) return new Response(JSON.stringify({ disputes: [] }), { status: 200 });
        if (input.includes('/auth/admin/audit-logs')) return new Response(JSON.stringify({ logs: [] }), { status: 200 });
        return new Response('{}', { status: 404 });
      }),
    );

    render(<App />);
    await waitFor(() => {
      expect(screen.getByText('ZIPPIT Admin Control Plane')).toBeInTheDocument();
      expect(screen.getByText('Mandatory Two-Factor TOTP Authentication')).toBeInTheDocument();
      expect(screen.getByPlaceholderText('name@company.com')).toBeInTheDocument();
    });

    // Step 1 wrong password -> generic error alert
    fireEvent.change(screen.getByLabelText('Administrator Email'), { target: { value: 'admin@company.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrong' } });
    fireEvent.click(screen.getByText('Verify Credentials'));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Invalid email or password.');
    });

    // Step 1 valid password -> advances to Step 2 TOTP
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'correct' } });
    fireEvent.click(screen.getByText('Verify Credentials'));

    const totpInput = await screen.findByLabelText('6-Digit Verification Code');
    // Auto-submit upon typing 6 digits
    fireEvent.change(totpInput, { target: { value: '123456' } });

    await waitFor(() => {
      expect(mfaStepCalls).toBe(1);
      expect(screen.getByText('Gross Merchandise Volume')).toBeInTheDocument();
      expect(screen.getByText('₹535')).toBeInTheDocument();
      expect(screen.getByText('₹55')).toBeInTheDocument();
      expect(screen.getByText('₹450')).toBeInTheDocument();
    });

    expect(document.body.textContent).not.toContain('NaN');
    expect(window.localStorage.length).toBe(0);
  });
});
