import { ImageResponse } from 'next/og';
import { siteConfig } from '@/config/site';

export const alt = `${siteConfig.name} – UK Freebies, Samples, Vouchers & Launches`;
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function OpenGraphImage() {
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        backgroundColor: '#FBFAF7',
        color: '#1F3630',
        padding: '64px 72px',
        fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '20px' }}>
        <div
          style={{
            width: '72px',
            height: '72px',
            borderRadius: '18px',
            backgroundColor: '#F66A54',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <svg viewBox="0 0 24 24" width="36" height="36" fill="#FFFFFF">
            <path d="M12 1.5c.6 4.9 4.6 8.9 9.5 9.5v2c-4.9.6-8.9 4.6-9.5 9.5h-2c-.6-4.9-4.6-8.9-9.5-9.5v-2c4.9-.6 8.9-4.6 9.5-9.5h2Z" />
          </svg>
        </div>
        <div
          style={{
            display: 'flex',
            fontSize: '48px',
            fontWeight: 800,
            letterSpacing: '-0.03em',
          }}
        >
          <span>grabyourperks</span>
          <span style={{ color: '#F66A54' }}>.</span>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', maxWidth: '960px' }}>
        <div
          style={{
            fontSize: '60px',
            fontWeight: 800,
            lineHeight: 1.1,
            letterSpacing: '-0.03em',
          }}
        >
          UK freebies, samples, vouchers &amp; launches
        </div>
        <div
          style={{
            display: 'flex',
            fontSize: '28px',
            lineHeight: 1.4,
            color: '#4C625A',
          }}
        >
          {`${siteConfig.tagline} Postage, card requirements and terms shown upfront before you click.`}
        </div>
      </div>

      <div style={{ display: 'flex', gap: '16px' }}>
        {['Free samples', 'Vouchers', 'Cashback', 'Product launches'].map((label) => (
          <div
            key={label}
            style={{
              backgroundColor: '#DDF4E8',
              color: '#1F3630',
              fontSize: '22px',
              fontWeight: 700,
              padding: '12px 24px',
              borderRadius: '999px',
            }}
          >
            {label}
          </div>
        ))}
      </div>
    </div>,
    { ...size }
  );
}
