import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { LaunchCard, type LaunchCardItem } from '@/components/launches/launch-card';
import { ProductLaunchesBand } from '@/components/home/product-launches-band';
import { AnnouncementBar } from '@/components/site/announcement-bar';

const sampleLaunch: LaunchCardItem = {
  id: 'launch-1',
  slug: 'aerobrew-precision-kettle',
  title: 'AeroBrew Precision Kettle',
  tagline: 'Variable temperature pour-over kettle built for specialty coffee.',
  launch_stage: 'JUST_LAUNCHED',
  launch_date: '2026-04-10',
  key_features: [
    { title: '1-degree control', detail: 'Dial in exact brew temps.' },
    { title: 'Fast boil', detail: 'Reaches 96C in under two minutes.' },
    { title: 'Gooseneck spout', detail: 'Balanced flow rate.' },
    { title: 'Fourth feature hidden on card', detail: 'Shown on detail page.' },
  ],
  price_minor: 8900,
  currency: 'GBP',
  hero_image_url: 'https://cdn.example.com/kettle.jpg',
  hero_image_alt: 'AeroBrew kettle on counter',
  is_sponsored: true,
  merchant: { name: 'AeroBrew', slug: 'aerobrew' },
  category: { name: 'Kitchen', slug: 'kitchen' },
};

describe('LaunchCard', () => {
  it('renders stage badge, sponsored badge, price, tagline, image and top 3 features', () => {
    render(<LaunchCard launch={sampleLaunch} />);

    expect(screen.getByText('Just launched')).toBeInTheDocument();
    expect(screen.getByText('Sponsored')).toBeInTheDocument();
    expect(screen.getByText('AeroBrew')).toBeInTheDocument();
    expect(screen.getByText('£89')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'AeroBrew Precision Kettle' })).toHaveAttribute(
      'href',
      '/launches/aerobrew-precision-kettle'
    );
    expect(screen.getByAltText('AeroBrew kettle on counter')).toHaveAttribute(
      'src',
      'https://cdn.example.com/kettle.jpg'
    );
    expect(screen.getByText('1-degree control')).toBeInTheDocument();
    expect(screen.getByText('Fast boil')).toBeInTheDocument();
    expect(screen.getByText('Gooseneck spout')).toBeInTheDocument();
    expect(screen.queryByText('Fourth feature hidden on card')).not.toBeInTheDocument();
  });

  it('omits Sponsored badge and renders image fallback when hero_image_url is absent', () => {
    render(
      <LaunchCard
        launch={{
          ...sampleLaunch,
          hero_image_url: null,
          is_sponsored: false,
          price_minor: null,
          currency: null,
        }}
      />
    );

    expect(screen.queryByText('Sponsored')).not.toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });
});

describe('ProductLaunchesBand', () => {
  it('omits itself cleanly when there are no launches', () => {
    const { container } = render(<ProductLaunchesBand launches={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders the showcase heading, See all link, and launch cards when launches exist', () => {
    render(<ProductLaunchesBand launches={[sampleLaunch]} />);

    expect(screen.getByRole('heading', { name: 'New Product Launches' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /See all launches/i })).toHaveAttribute(
      'href',
      '/launches'
    );
    expect(screen.getByText('AeroBrew Precision Kettle')).toBeInTheDocument();
  });
});

describe('AnnouncementBar', () => {
  it('renders static fallback copy when no launch is promoted', () => {
    render(<AnnouncementBar />);

    expect(
      screen.getByText(/UK samples, trials and offers, with the terms in plain words/i)
    ).toBeInTheDocument();
  });

  it('highlights a promoted launch linking to /launches/[slug]', () => {
    render(
      <AnnouncementBar
        promotedLaunch={{
          slug: 'aerobrew-precision-kettle',
          title: 'AeroBrew Precision Kettle',
          merchantName: 'AeroBrew',
        }}
      />
    );

    expect(screen.getByText(/AeroBrew Precision Kettle/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Explore/i })).toHaveAttribute(
      'href',
      '/launches/aerobrew-precision-kettle'
    );
  });
});
