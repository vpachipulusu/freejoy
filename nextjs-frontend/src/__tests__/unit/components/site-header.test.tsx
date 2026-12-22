import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import { setupUser } from '@/__tests__/unit/helpers/user';
import { SiteHeader } from '@/components/site/site-header';
import { SITE_TAB_ITEMS, activeTabHref } from '@/components/site/nav-items';

const fetchMock = vi.fn();

function answerWith(response: Response | Error) {
  if (response instanceof Error) fetchMock.mockRejectedValue(response);
  else fetchMock.mockResolvedValue(response);
}

describe('SiteHeader', () => {
  beforeEach(() => {
    answerWith(new Response(JSON.stringify({ signedIn: false }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  it('renders the custom brand logo, 5 non-wrapping desktop nav links, expandable search trigger, and alerts CTA', () => {
    render(<SiteHeader />);

    const brand = screen.getByRole('link', { name: 'GrabYourPerks home' });
    expect(brand).toHaveAttribute('href', '/');
    expect(brand).toHaveClass('shrink-0', 'whitespace-nowrap');
    const logoImg = brand.querySelector('img');
    expect(logoImg).not.toBeNull();
    expect(logoImg?.getAttribute('src')).toContain('brand-logo.png');

    const nav = screen.getByRole('navigation', { name: 'Main' });
    const navLinks = within(nav).getAllByRole('link');
    expect(navLinks.map((link) => link.textContent)).toEqual([
      'All freebies',
      'Categories',
      'Just added',
      'Launches',
      'Products',
    ]);
    for (const link of navLinks) {
      expect(link).toHaveClass('shrink-0', 'whitespace-nowrap');
    }
    expect(within(nav).queryByRole('link', { name: 'How it works' })).not.toBeInTheDocument();

    expect(screen.queryByRole('search')).not.toBeInTheDocument();
    const [desktopSearchBtn] = screen.getAllByRole('button', { name: 'Search freebies' });
    expect(desktopSearchBtn).toHaveAttribute('aria-expanded', 'false');
    expect(desktopSearchBtn).toHaveAttribute('aria-controls', 'site-header-search');

    expect(screen.getAllByRole('link', { name: 'Email alerts' })[0]).toHaveAttribute(
      'href',
      '/alerts'
    );
    expect(screen.getAllByRole('link', { name: 'Log in' })[0]).toHaveAttribute('href', '/login');
  });

  it('opens and closes the phone menu sheet, including How it works', async () => {
    const user = setupUser();
    render(<SiteHeader />);

    await user.click(screen.getByRole('button', { name: 'Open menu' }));
    const dialog = screen.getByRole('dialog', { name: 'Menu' });
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'How it works' })).toHaveAttribute(
      'href',
      '/about#how-it-works'
    );

    await user.click(screen.getByRole('button', { name: 'Close menu' }));
    expect(screen.queryByRole('dialog', { name: 'Menu' })).not.toBeInTheDocument();
  });

  it('toggles the expandable search bar via button click and closes on Escape', async () => {
    const user = setupUser();
    render(<SiteHeader />);

    const [desktopSearchBtn] = screen.getAllByRole('button', { name: 'Search freebies' });
    await user.click(desktopSearchBtn);

    const searchForm = screen.getByRole('search');
    expect(searchForm).toHaveAttribute('action', '/freebies');
    expect(desktopSearchBtn).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('searchbox')).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('search')).not.toBeInTheDocument();
    expect(desktopSearchBtn).toHaveAttribute('aria-expanded', 'false');
    expect(desktopSearchBtn).toHaveFocus();

    const [, mobileSearchBtn] = screen.getAllByRole('button', { name: 'Search freebies' });
    await user.click(mobileSearchBtn);
    expect(screen.getByRole('search')).toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: 'Close search' })[1]);
    expect(screen.queryByRole('search')).not.toBeInTheDocument();
  });
});

describe('SiteHeader sign-in state', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  it('shows Log in on the first render, before the status answer arrives', () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    render(<SiteHeader />);

    expect(screen.getAllByRole('link', { name: 'Log in' })).toHaveLength(1);
    expect(screen.queryByRole('link', { name: 'Dashboard' })).not.toBeInTheDocument();
  });

  it('shows Log in when the visitor is signed out', async () => {
    answerWith(new Response(JSON.stringify({ signedIn: false }), { status: 200 }));
    render(<SiteHeader />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login');
    expect(screen.queryByRole('link', { name: 'Dashboard' })).not.toBeInTheDocument();
  });

  it('shows Dashboard instead of Log in when signed in, and keeps the alerts button', async () => {
    answerWith(new Response(JSON.stringify({ signedIn: true }), { status: 200 }));
    render(<SiteHeader />);

    expect(await screen.findByRole('link', { name: 'Dashboard' })).toHaveAttribute(
      'href',
      '/dashboard'
    );
    expect(screen.queryByRole('link', { name: 'Log in' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Email alerts' })).toHaveAttribute('href', '/alerts');
  });

  it('shows Dashboard in the phone menu sheet too when signed in', async () => {
    const user = setupUser();
    answerWith(new Response(JSON.stringify({ signedIn: true }), { status: 200 }));
    render(<SiteHeader />);
    await screen.findByRole('link', { name: 'Dashboard' });

    await user.click(screen.getByRole('button', { name: 'Open menu' }));
    const dialog = screen.getByRole('dialog', { name: 'Menu' });
    expect(within(dialog).getByRole('link', { name: 'Dashboard' })).toHaveAttribute(
      'href',
      '/dashboard'
    );
    expect(within(dialog).queryByRole('link', { name: 'Log in' })).not.toBeInTheDocument();
  });

  it('keeps Log in when the status request fails', async () => {
    answerWith(new TypeError('offline'));
    render(<SiteHeader />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login');
    expect(screen.queryByRole('link', { name: 'Dashboard' })).not.toBeInTheDocument();
  });

  it('keeps Log in when the route is rate limited', async () => {
    answerWith(new Response(JSON.stringify({ error: 'slow' }), { status: 429 }));
    render(<SiteHeader />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.getByRole('link', { name: 'Log in' })).toBeInTheDocument();
  });
});

describe('activeTabHref', () => {
  it('matches the home tab only on the root path', () => {
    expect(activeTabHref('/')).toBe('/');
    expect(activeTabHref('/freebies/glow-boosting-face-cream-sample')).toBe('/freebies');
    expect(activeTabHref('/alerts')).toBe('/alerts');
    expect(activeTabHref('/about')).toBeNull();
    expect(activeTabHref(null)).toBeNull();
  });

  it('reports the tab for each tab path and for pages beneath it, whatever the other tabs are', () => {
    for (const item of SITE_TAB_ITEMS) {
      expect(activeTabHref(item.href)).toBe(item.href);
    }
    expect(activeTabHref('/alerts/confirm')).toBe('/alerts');
    expect(activeTabHref('/saved/anything')).toBe('/saved');
  });
});
