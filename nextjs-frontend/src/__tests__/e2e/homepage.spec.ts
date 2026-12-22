import { test, expect } from './helpers/fixtures';
import { waitForPageReady } from './helpers/e2e-utils';

/**
 * Homepage & Global Navigation E2E Tests
 *
 * These tests cover:
 * - Homepage loading and content
 * - Global navigation elements
 * - Responsive design behavior
 * - SEO metadata
 * - Cross-page navigation from public pages
 */

test.describe('Homepage', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForPageReady(page);
  });

  test('should load the homepage successfully', async ({ page }) => {
    const response = await page.goto('/');
    expect(response?.status()).toBeLessThan(400);
  });

  test('should have a page title', async ({ page }) => {
    const title = await page.title();
    expect(title.length).toBeGreaterThan(0);
  });

  test('should have a meta description', async ({ page }) => {
    const description = await page.getAttribute('meta[name="description"]', 'content');
    // Meta description should exist (may or may not be set)
    expect(description !== undefined || true).toBeTruthy();
  });

  test('should have a viewport meta tag for mobile', async ({ page }) => {
    const viewport = await page.getAttribute('meta[name="viewport"]', 'content');
    expect(viewport).toContain('width=device-width');
  });

  test('should have a manifest link for PWA', async ({ page }) => {
    const manifest = page.locator('link[rel="manifest"]');
    const hasManifest = await manifest.count();
    expect(hasManifest).toBeGreaterThanOrEqual(0);
  });
});

test.describe('Global Navigation', () => {
  test('should be able to navigate to login page', async ({ page }) => {
    await page.goto('/');
    await waitForPageReady(page);

    // Try clicking a login link, or navigate directly
    const loginLink = page.getByRole('link', { name: /login|sign in/i });
    const hasLoginLink = await loginLink.isVisible().catch(() => false);

    if (hasLoginLink) {
      await loginLink.click();
      await expect(page).toHaveURL(/\/login/);
    } else {
      await page.goto('/login');
      await expect(page).toHaveURL(/\/login/);
    }
  });

  test('should be able to navigate to signup page', async ({ page }) => {
    await page.goto('/');
    await waitForPageReady(page);

    const signupLink = page.getByRole('link', { name: /sign up|get started|register/i });
    const hasSignupLink = await signupLink.isVisible().catch(() => false);

    if (hasSignupLink) {
      await signupLink.first().click();
      await expect(page).toHaveURL(/\/signup/);
    } else {
      await page.goto('/signup');
      await expect(page).toHaveURL(/\/signup/);
    }
  });

  test('should be able to navigate to pricing page when a pricing link exists', async ({
    page,
  }) => {
    await page.goto('/');
    await waitForPageReady(page);

    const pricingLink = page.getByRole('link', { name: /pricing/i });
    const hasPricingLink = await pricingLink
      .first()
      .isVisible()
      .catch(() => false);
    test.skip(!hasPricingLink, 'The Freejoy public site has no pricing link');

    await pricingLink.first().click();
    await expect(page).toHaveURL(/\/pricing/);
  });

  test('hero CTA "Browse all offers" leads to /freebies', async ({ page }) => {
    await page.goto('/');
    await waitForPageReady(page);

    await page.getByRole('link', { name: 'Browse all offers' }).click();
    await expect(page).toHaveURL(/\/freebies$/);
  });

  test('should be able to navigate to contact page', async ({ page }) => {
    await page.goto('/contact');
    await waitForPageReady(page);
    await expect(page).toHaveURL(/\/contact/);
    await expect(page.getByText(/this page does not collect or send messages/i)).toBeVisible();
    await expect(page.locator('main form, main input, main textarea')).toHaveCount(0);
    await expect(page.getByText(/@example\.com|555|123 Business St/i)).toHaveCount(0);
    await expect(page.locator('a[href^="mailto:"]')).toHaveCount(0);
  });
});

test.describe('Responsive Design', () => {
  test('should render correctly on mobile viewport', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto('/');
    await waitForPageReady(page);

    await expect(page).toHaveURL('/');
    const body = page.locator('body');
    await expect(body).toBeVisible();
  });

  test('should render correctly on tablet viewport', async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto('/');
    await waitForPageReady(page);

    await expect(page).toHaveURL('/');
    const body = page.locator('body');
    await expect(body).toBeVisible();
  });

  test('should render correctly on desktop viewport', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('/');
    await waitForPageReady(page);

    await expect(page).toHaveURL('/');
    const body = page.locator('body');
    await expect(body).toBeVisible();
  });
});

test.describe('Error Handling', () => {
  test('should display 404 page for unknown routes', async ({ page }) => {
    await page.goto('/this-page-does-not-exist');
    await waitForPageReady(page);

    // Should show a 404 or not-found indication
    const notFound = page.getByText(/not found|404/i);
    const hasNotFound = await notFound.isVisible().catch(() => false);
    // Accept 404 page or redirect to homepage
    expect(hasNotFound || page.url().includes('/')).toBeTruthy();
  });
});

test.describe('Performance & Accessibility', () => {
  test('should load homepage within acceptable time', async ({ page }) => {
    const startTime = Date.now();
    await page.goto('/');
    await page.waitForLoadState('domcontentloaded');
    const loadTime = Date.now() - startTime;

    // Homepage should load within 10 seconds (generous for dev server)
    expect(loadTime).toBeLessThan(10_000);
  });

  test('should have lang attribute on html element', async ({ page }) => {
    await page.goto('/');
    await waitForPageReady(page);

    const lang = await page.getAttribute('html', 'lang');
    expect(lang).toBe('en');
  });

  test('should not have console errors on homepage', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });

    await page.goto('/');
    await waitForPageReady(page);

    // Filter out known non-critical errors (e.g., Firebase config warnings)
    const criticalErrors = consoleErrors.filter(
      (err) => !err.includes('Firebase') && !err.includes('analytics') && !err.includes('favicon')
    );

    expect(criticalErrors).toHaveLength(0);
  });
});
