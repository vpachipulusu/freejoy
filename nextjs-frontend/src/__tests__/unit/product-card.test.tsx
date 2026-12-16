import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ProductData } from '@/lib/api/generated';
import { ProductCard } from '@/components/catalogue/product-card';

const product: ProductData = {
  id: 'product-1',
  locale: 'en_GB',
  product_id: 'feed-item-1',
  title: 'Reusable water bottle',
  description: 'A stainless steel bottle.',
  brand: 'Example',
  price_minor: 2499,
  currency: 'GBP',
  availability: 'IN_STOCK',
  image_url: null,
  earns_commission: true,
};

describe('ProductCard', () => {
  it('discloses affiliate commission and links through the first-party redirect', () => {
    render(<ProductCard product={product} />);

    expect(screen.getByRole('heading', { name: 'Reusable water bottle' })).toBeInTheDocument();
    expect(screen.getByText('£24.99')).toBeInTheDocument();
    expect(screen.getByText(/we may earn a commission/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Shop at Example' })).toHaveAttribute(
      'href',
      '/go/products/product-1'
    );
  });

  it('does not render a redirect link for an invalid product id', () => {
    render(<ProductCard product={{ ...product, id: '../external.example' }} />);

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('does not send the site referrer when loading a retailer image', () => {
    render(<ProductCard product={{ ...product, image_url: 'https://images.example/item.jpg' }} />);

    expect(screen.getByRole('presentation')).toHaveAttribute('referrerPolicy', 'no-referrer');
  });

  it('renders semantic availability pills and the Ad badge', () => {
    const { rerender } = render(<ProductCard product={product} />);
    expect(screen.getByText('Ad')).toBeInTheDocument();
    expect(screen.getByText('In stock')).toHaveClass('bg-good', 'text-good-foreground');

    rerender(<ProductCard product={{ ...product, availability: 'PREORDER' }} />);
    expect(screen.getByText('Pre-order')).toHaveClass('bg-warn', 'text-warn-foreground');

    rerender(<ProductCard product={{ ...product, availability: 'OUT_OF_STOCK' }} />);
    expect(screen.getByText('Out of stock')).toHaveClass('bg-muted', 'text-muted-foreground');
  });
});
