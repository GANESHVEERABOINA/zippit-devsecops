import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from '../App';

describe('Zippit Delivery Partner Portal', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  function setupMockFetch(opts?: { loggedIn?: boolean }) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        if (input.includes('/config.json')) return new Response(JSON.stringify({ apiBaseUrl: '/api/v1' }), { status: 200 });
        if (input.includes('/auth/refresh')) {
          if (opts?.loggedIn) {
            return new Response(
              JSON.stringify({
                accessToken: 'fleet-tok',
                user: { id: 'p-u1', email: 'partner01@zippit.local', fullName: 'Kiran Kumar', role: 'DELIVERY_PARTNER' },
              }),
              { status: 200 },
            );
          }
          return new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED' } }), { status: 401 });
        }
        if (input.includes('/delivery/partner/me')) {
          return new Response(
            JSON.stringify({
              partner: {
                id: 'p1',
                fullName: 'Kiran Kumar',
                phone: '+919849001001',
                vehicleType: 'TWO_WHEELER',
                vehicleNumber: 'TS09EF1101',
                approvalStatus: 'APPROVED',
                availabilityStatus: 'ONLINE_AVAILABLE',
                currentArea: 'Ameerpet',
                currentLat: 17.4371,
                currentLng: 78.4481,
                activeAssignmentCount: 0,
                completedDeliveries: 50,
                ratingAvg: 4.9,
              },
            }),
            { status: 200 },
          );
        }
        if (input.includes('/delivery/partner/stream')) {
          return new Response('event: connected\ndata: {"status":"connected"}\n\n', {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
          });
        }
        if (input.includes('/delivery/partner/assignments')) {
          return new Response(
            JSON.stringify({
              assignments: [
                {
                  id: 'a-offer',
                  orderId: 'o1',
                  orderNumber: 'ZPT-OFFER-1',
                  storeName: 'FreshMart Supermarket',
                  pickupLat: 17.4368,
                  pickupLng: 78.4479,
                  deliveryLabel: 'Home',
                  deliveryArea: 'Ameerpet',
                  addressStatus: 'PROTECTED_UNTIL_ACCEPTED',
                  deliveryAddressLine: '[Protected until offer is accepted]',
                  deliveryLat: null,
                  deliveryLng: null,
                  status: 'OFFERED',
                  compensationPaise: 3000,
                  offerExpiresAt: new Date(Date.now() + 30000).toISOString(),
                },
                {
                  id: 'a-done',
                  orderId: 'o0',
                  orderNumber: 'ZPT-HIST-0',
                  storeName: 'Daily Basket',
                  pickupLat: 17.4368,
                  pickupLng: 78.4479,
                  deliveryLabel: 'Home',
                  deliveryArea: 'SR Nagar',
                  addressStatus: 'ARCHIVED',
                  deliveryAddressLine: null,
                  deliveryLat: null,
                  deliveryLng: null,
                  status: 'DELIVERED',
                  compensationPaise: 3000,
                  offerExpiresAt: null,
                  deliveredAt: new Date().toISOString(),
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (input.includes('/payments/partner/earnings')) {
          return new Response(
            JSON.stringify({
              earnings: [{ id: 'e1', orderId: 'o0-order-id', compensationPaise: 3000, earnedAt: new Date().toISOString() }],
              totalEarnedPaise: 3000,
            }),
            { status: 200 },
          );
        }
        if (input.includes('/support/tickets')) return new Response(JSON.stringify({ tickets: [] }), { status: 200 });
        return new Response('{}', { status: 404 });
      }),
    );
  }

  it('renders mobile-first fleet sign in without persisting tokens in browser storage', async () => {
    setupMockFetch({ loggedIn: false });
    render(<App />);
    await waitFor(() => {
      expect(screen.getByText('ZIPPIT Delivery Partner')).toBeInTheDocument();
      expect(screen.getByText('Sign In to Fleet Portal')).toBeInTheDocument();
    });
    expect(window.localStorage.length).toBe(0);
  });

  it('uses human-readable statuses, separates DELIVERED history from active offers without leaking Protected PII text, and watches geolocation', async () => {
    const watchMock = vi.fn(() => 99);
    const clearMock = vi.fn();
    Object.defineProperty(globalThis.navigator, 'geolocation', {
      configurable: true,
      value: { watchPosition: watchMock, clearWatch: clearMock },
    });

    setupMockFetch({ loggedIn: true });
    const { unmount } = render(<App />);

    await waitFor(() => {
      expect(screen.getByText('#ZPT-OFFER-1', { exact: false })).toBeInTheDocument();
      expect(screen.getByText('New Offer')).toBeInTheDocument();
      expect(screen.getAllByText('Online • Ready for orders').length).toBeGreaterThan(0);
    });

    // DELIVERED order is NOT in Active Assignments & NEVER renders "Protected until offer is accepted"
    expect(screen.queryByText(/ZPT-HIST-0/)).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain('Protected until offer is accepted');
    expect(watchMock).toHaveBeenCalled();

    // Switch to Earnings tab to inspect completed delivery history
    fireEvent.click(screen.getByRole('tab', { name: /Earnings/i }));
    await waitFor(() => {
      expect(screen.getByText(/ZPT-HIST-0/)).toBeInTheDocument();
      expect(screen.getByText(/Customer address archived/)).toBeInTheDocument();
    });
    expect(document.body.textContent).not.toContain('Protected until offer is accepted');
    expect(document.body.textContent).not.toContain('Invalid Date');

    unmount();
    expect(clearMock).toHaveBeenCalledWith(99);
  });
});
