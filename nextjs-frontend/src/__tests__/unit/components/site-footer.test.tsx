import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';

import { SiteFooter } from '@/components/site/site-footer';
import { FOOTER_LINKS } from '@/components/site/nav-items';

describe('site footer links', () => {
  it('links the retailer page from the footer navigation', () => {
    render(<SiteFooter />);

    const nav = screen.getByRole('navigation', { name: 'Legal and about' });
    expect(within(nav).getByRole('link', { name: 'For retailers' })).toHaveAttribute(
      'href',
      '/partners'
    );
  });

  it('keeps the existing links and lists each destination once', () => {
    const hrefs = FOOTER_LINKS.map((link) => link.href);

    expect(hrefs).toEqual(
      expect.arrayContaining([
        '/about',
        '/contact',
        '/privacy',
        '/cookies',
        '/terms',
        '/affiliate-disclosure',
        '/partners',
      ])
    );
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it('includes storefront explore links, offer-type shortcuts, and an alerts CTA', () => {
    render(<SiteFooter />);

    const explore = screen.getByRole('navigation', { name: 'Explore GrabYourPerks' });
    expect(within(explore).getByRole('link', { name: 'All freebies' })).toHaveAttribute(
      'href',
      '/freebies'
    );
    expect(within(explore).getByRole('link', { name: 'Products' })).toHaveAttribute(
      'href',
      '/products'
    );
    expect(within(explore).getByRole('link', { name: 'How it works' })).toHaveAttribute(
      'href',
      '/about#how-it-works'
    );

    const types = screen.getByRole('navigation', { name: 'Offer types' });
    expect(within(types).getByRole('link', { name: 'Free samples' })).toHaveAttribute(
      'href',
      '/freebies?type=free_sample'
    );
    expect(within(types).queryByRole('link', { name: 'Cashback' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Email alerts' })).toHaveAttribute('href', '/alerts');
  });

  it('does not render stray bullet separators in the legal navigation', () => {
    render(<SiteFooter />);

    expect(
      screen.getByRole('navigation', { name: 'Legal and about' })
    ).not.toHaveTextContent('•');
  });
});
