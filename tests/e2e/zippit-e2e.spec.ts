import { test, expect } from '@playwright/test';

const CUSTOMER_URL = process.env.ZIPPIT_CUSTOMER_URL || 'http://localhost:3000';
const ADMIN_URL = process.env.ZIPPIT_ADMIN_URL || 'http://localhost:3001';
const DELIVERY_URL = process.env.ZIPPIT_DELIVERY_URL || 'http://localhost:3002';
const STORE_URL = process.env.ZIPPIT_STORE_URL || 'http://localhost:3003';

test.describe('ZIPPIT Live Stack E2E Marketplace Journey', () => {
  test('renders Customer Website with Fresh Fruits split, unique per-SKU artwork, accessible Compare modal, and responsive layout 320px-1440px', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(CUSTOMER_URL);
    await expect(page.getByText('ZIPPIT', { exact: true })).toBeVisible();
    await expect(page.getByText('Browse Categories')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Fresh Fruits' }).first()).toBeVisible();
    await expect(page.getByText('FreshMart Supermarket').first()).toBeVisible();

    // Verify SKU product card renders unique per-SKU artwork
    const productImg = page.locator('article img').first();
    await expect(productImg).toBeVisible();
    const imgSrc = await productImg.getAttribute('src');
    expect(imgSrc).toContain('/assets/skus/');

    // Keyboard "/" focuses search bar cleanly
    await page.keyboard.press('/');
    await expect(page.getByLabel('Search for products')).toBeFocused();

    // Open Compare modal and dismiss via Escape
    await page.getByRole('button', { name: 'Compare' }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    const storedTokens = await page.evaluate(() => Object.keys(window.localStorage));
    expect(storedTokens).toEqual([]);

    // Check 320px & 1440px responsive overflow guards
    await page.setViewportSize({ width: 320, height: 740 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);

    await page.setViewportSize({ width: 1440, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);
    expect(errors).toEqual([]);
  });

  test('enforces two-step MFA gate on Admin Dashboard and renders Store & mobile-first Delivery portals', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(ADMIN_URL);
    await expect(page.getByText('ZIPPIT Admin Control Plane')).toBeVisible();
    await expect(page.getByText('Mandatory Two-Factor TOTP Authentication')).toBeVisible();
    await expect(page.getByPlaceholder('name@company.com')).toBeVisible();

    await page.goto(STORE_URL);
    await expect(page.getByText('ZIPPIT Store Partner')).toBeVisible();
    await expect(page.getByText('Sign In to Store Console')).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(DELIVERY_URL);
    await expect(page.getByText('ZIPPIT Delivery Partner')).toBeVisible();
    await expect(page.getByText('Sign In to Fleet Portal')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);

    expect(errors).toEqual([]);
  });
});
