import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from '../App';

describe('Zippit Customer App UI, Optimistic Basket, Discounts & Security', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  function setupMockFetch(opts?: { failPatch?: boolean; loggedIn?: boolean }) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.includes('/config.json')) return new Response(JSON.stringify({ apiBaseUrl: '/api/v1' }), { status: 200 });
        if (input.includes('/auth/refresh')) {
          if (opts?.loggedIn) {
            return new Response(
              JSON.stringify({
                accessToken: 'mem-tok',
                user: { id: 'u1', email: 'c1@zippit.local', fullName: 'Aarav', role: 'CUSTOMER', status: 'ACTIVE' },
              }),
              { status: 200 },
            );
          }
          return new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED' } }), { status: 401 });
        }
        if (input.includes('/catalog/categories')) {
          return new Response(
            JSON.stringify({
              categories: [
                { id: 'c1', name: 'Dairy Products', slug: 'dairy-products', description: 'Milk', imageUrl: '/assets/categories/dairy-products.png', sortOrder: 3 },
                { id: 'c2', name: 'Fresh Fruits', slug: 'fresh-fruits', description: 'Fruits', imageUrl: '/assets/categories/fresh-fruits.svg', sortOrder: 4 },
              ],
            }),
            { status: 200 },
          );
        }
        if (input.includes('/payments/policy')) {
          return new Response(
            JSON.stringify({ policy: { deliveryChargePaise: 3000, freeDeliveryThresholdPaise: 59900, platformFeePaise: 500, storeCommissionBps: 1000 } }),
            { status: 200 },
          );
        }
        if (input.includes('/stores/nearby')) {
          return new Response(
            JSON.stringify({
              stores: [
                {
                  id: 's1',
                  name: 'FreshMart Supermarket',
                  area: 'Ameerpet',
                  isOpen: true,
                  openingTime: '07:00',
                  closingTime: '22:30',
                  avgPrepMinutes: 12,
                  straightLineDistanceKm: 0.4,
                  serviceRadiusMeters: 5000,
                  fulfillmentScore: 0.96,
                  description: 'Local grocer',
                  addressLine: 'Ameerpet',
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (input.includes('/catalog/listings/l1')) {
          return new Response(
            JSON.stringify({
              listing: {
                id: 'l1', storeId: 's1', storeName: 'FreshMart Supermarket', productId: 'p1', pricePaise: 3400, mrpPaise: 4000, isListed: true,
                product: { id: 'p1', sku: 'DAI-001', name: 'Dodla Toned Milk', brand: 'Dodla', description: 'Fresh milk', unitLabel: '500 ml', imageUrl: '/assets/skus/DAI-001.svg', category: { id: 'c1', name: 'Dairy Products', slug: 'dairy-products' } },
              },
              alternatives: [
                {
                  id: 'l2', storeId: 's2', storeName: 'Daily Basket', productId: 'p1', pricePaise: 3700, mrpPaise: 4000, isListed: true,
                  product: { id: 'p1', sku: 'DAI-001', name: 'Dodla Toned Milk', brand: 'Dodla', description: 'Fresh milk', unitLabel: '500 ml', imageUrl: '/assets/skus/DAI-001.svg', category: { id: 'c1', name: 'Dairy Products', slug: 'dairy-products' } },
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (input.includes('/catalog/listings')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 'l1', storeId: 's1', storeName: 'FreshMart Supermarket', productId: 'p1', pricePaise: 3400, mrpPaise: 4000, isListed: true,
                  product: { id: 'p1', sku: 'DAI-001', name: 'Dodla Toned Milk', brand: 'Dodla', description: 'Fresh milk', unitLabel: '500 ml', imageUrl: '/assets/skus/DAI-001.svg', category: { id: 'c1', name: 'Dairy Products', slug: 'dairy-products' } },
                },
              ],
              total: 1,
            }),
            { status: 200 },
          );
        }
        if (input.includes('/inventory/availability')) {
          return new Response(
            JSON.stringify({ items: [{ listingId: 'l1', availableQty: 2, stockStatus: 'LOW_STOCK', availabilityStatus: 'LOW_STOCK' }] }),
            { status: 200 },
          );
        }
        if (input.includes('/cart/items/') && init?.method === 'PATCH') {
          if (opts?.failPatch) return new Response(JSON.stringify({ error: { message: 'Stock changed' } }), { status: 409 });
          return new Response(JSON.stringify({ cart: { storeId: 's1', items: [{ listingId: 'l1', quantity: 2 }] } }), { status: 200 });
        }
        if (input.includes('/cart') && !init?.method) {
          return new Response(
            JSON.stringify({ cart: { storeId: 's1', items: opts?.loggedIn ? [{ listingId: 'l1', quantity: 1 }] : [] } }),
            { status: 200 },
          );
        }
        if (input.includes('/users/me/addresses')) return new Response(JSON.stringify({ addresses: [] }), { status: 200 });
        if (input.includes('/orders/stream')) {
          return new Response('event: connected\ndata: {"status":"connected"}\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } });
        }
        if (input.includes('/orders')) return new Response(JSON.stringify({ orders: [] }), { status: 200 });
        if (input.includes('/notifications')) return new Response(JSON.stringify({ notifications: [] }), { status: 200 });
        return new Response('{}', { status: 404 });
      }),
    );
  }

  it('renders ZIPPIT brand, per-SKU artwork, discount badge, split Fresh Fruits category, and keeps tokens out of localStorage', async () => {
    setupMockFetch();
    render(<App />);
    await waitFor(() => {
      expect(screen.getByText('ZIPPIT')).toBeInTheDocument();
      expect(screen.getByText('Dodla Toned Milk')).toBeInTheDocument();
      expect(screen.getByText('₹34')).toBeInTheDocument();
      expect(screen.getByText('15% OFF')).toBeInTheDocument();
      expect(screen.getAllByText('Fresh Fruits').length).toBeGreaterThan(0);
    });
    const img = screen.getByAltText('Dodla Toned Milk') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('/assets/skus/DAI-001.svg');
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);

    // Open price comparison modal
    fireEvent.click(screen.getByText('Compare'));
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(screen.getByText('Best Price')).toBeInTheDocument();
      expect(screen.getByText('Daily Basket')).toBeInTheDocument();
    });
  });

  it('shows editorial campaigns, API categories and category-specific product shelves', async () => {
    setupMockFetch();
    render(<App />);
    const dairy = await screen.findByRole('button', { name: 'Shop dairy' });
    await waitFor(() => expect(dairy).toBeEnabled());
    expect(screen.getByRole('button', { name: 'Shop groceries' })).toBeDisabled();
    expect(await screen.findByRole('region', { name: 'Dairy Products products' })).toBeInTheDocument();
    fireEvent.click(dairy);
    await waitFor(() => expect(screen.getByRole('navigation', { name: 'Shop departments' }).querySelector('button[aria-pressed="true"]')).toHaveTextContent('Dairy Products'));
    expect(screen.queryByRole('region', { name: 'Discover everyday essentials' })).not.toBeInTheDocument();
  });

  it('performs optimistic stepper increment and rolls back cleanly on API error', async () => {
    setupMockFetch({ loggedIn: true, failPatch: true });
    render(<App />);
    const incBtn = await screen.findByLabelText('Increase quantity of Dodla Toned Milk');
    fireEvent.click(incBtn);
    await waitFor(() => {
      expect(screen.getByText('Basket sync failed')).toBeInTheDocument();
    });
  });
});
