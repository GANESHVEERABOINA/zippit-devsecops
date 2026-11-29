import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from '../App';

describe('Zippit Store Partner Portal', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  function setupMockFetch(opts?: { loggedIn?: boolean; failToggle?: boolean }) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.includes('/config.json')) return new Response(JSON.stringify({ apiBaseUrl: '/api/v1' }), { status: 200 });
        if (input.includes('/auth/refresh')) {
          if (opts?.loggedIn) {
            return new Response(
              JSON.stringify({
                accessToken: 'store-tok',
                user: { id: 'u2', email: 'owner@freshmart.local', fullName: 'Ramesh Nair', role: 'STORE_OWNER' },
              }),
              { status: 200 },
            );
          }
          return new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED' } }), { status: 401 });
        }
        if (input.includes('/stores/mine')) {
          return new Response(
            JSON.stringify({
              stores: [
                {
                  id: 's1',
                  name: 'FreshMart Supermarket',
                  storeType: 'SUPERMARKET',
                  description: 'Local grocery store',
                  area: 'Ameerpet',
                  city: 'Hyderabad',
                  addressLine: 'Ameerpet Rd',
                  pincode: '500016',
                  approvalStatus: 'APPROVED',
                  isOpen: true,
                  openingTime: '07:00',
                  closingTime: '22:30',
                  avgPrepMinutes: 12,
                  serviceRadiusMeters: 5000,
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (input.includes('/stores/s1') && init?.method === 'PATCH') {
          if (opts?.failToggle) {
            return new Response(JSON.stringify({ error: { message: 'Temporary store lock failure' } }), { status: 500 });
          }
          return new Response(JSON.stringify({ store: { id: 's1', name: 'FreshMart Supermarket', isOpen: false, area: 'Ameerpet' } }), { status: 200 });
        }
        if (input.includes('/orders/store/stream')) {
          return new Response('event: connected\ndata: {"status":"connected"}\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } });
        }
        if (input.includes('/orders/store')) {
          return new Response(
            JSON.stringify({
              orders: [
                {
                  id: 'o1',
                  orderNumber: 'ZPT-1001',
                  storeName: 'FreshMart Supermarket',
                  status: 'PENDING_STORE_CONFIRMATION',
                  deliveryArea: 'SR Nagar',
                  subtotalPaise: 45000,
                  totalPaise: 48500,
                  items: [{ id: 'i1', productName: 'Aashirvaad Atta', unitLabel: '5 kg', quantity: 1, lineTotalPaise: 45000 }],
                  createdAt: new Date().toISOString(),
                },
              ],
              total: 1,
              statusCounts: { all: 1, PENDING_STORE_CONFIRMATION: 1 },
            }),
            { status: 200 },
          );
        }
        if (input.includes('/catalog/owner/listings')) return new Response(JSON.stringify({ listings: [] }), { status: 200 });
        if (input.includes('/inventory/owner/items')) return new Response(JSON.stringify({ items: [] }), { status: 200 });
        if (input.includes('/payments/store/settlements')) return new Response(JSON.stringify({ settlements: [], totalNetPaise: 0 }), { status: 200 });
        return new Response('{}', { status: 404 });
      }),
    );
  }

  it('renders store merchant login cleanly with zero tokens stored in localStorage', async () => {
    setupMockFetch({ loggedIn: false });
    render(<App />);
    await waitFor(() => {
      expect(screen.getByText('ZIPPIT Store Partner')).toBeInTheDocument();
      expect(screen.getByText('Sign In to Store Console')).toBeInTheDocument();
    });
    expect(window.localStorage.length).toBe(0);
  });

  it('renders store initials, formatted metadata without undefined/NaN, and confirms before closing store with rollback', async () => {
    setupMockFetch({ loggedIn: true, failToggle: true });
    render(<App />);
    await waitFor(() => {
      expect(screen.getByText('FreshMart Supermarket')).toBeInTheDocument();
      expect(screen.getByText('FS')).toBeInTheDocument();
      expect(screen.getByText(/Ameerpet • 07:00–22:30 • 5\.0 km radius/)).toBeInTheDocument();
      expect(screen.getByText('#ZPT-1001')).toBeInTheDocument();
    });

    // Ensure no raw undefined/NaN text leaked anywhere
    expect(document.body.textContent).not.toContain('undefined');
    expect(document.body.textContent).not.toContain('NaN');

    // Toggle open switch triggers confirmation modal
    const toggle = screen.getByRole('switch');
    fireEvent.click(toggle);
    await waitFor(() => {
      expect(screen.getByText('Close FreshMart Supermarket?')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Pause Store Orders'));
    await waitFor(() => {
      // Failed PATCH rolls switch back cleanly to checked & emits toast
      expect(screen.getByText('Could not update store availability')).toBeInTheDocument();
      expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true');
    });
  });
});
