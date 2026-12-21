import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ImageResponse } from 'next/og';
import { siteConfig } from '@/config/site';

export const alt = `${siteConfig.name} – UK Freebies, Samples, Vouchers & Launches`;
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function OpenGraphImage() {
  const logoBuffer = await readFile(path.join(process.cwd(), 'public', 'brand-logo.png'));
  const logoDataUri = `data:image/png;base64,${logoBuffer.toString('base64')}`;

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
      <div style={{ display: 'flex', alignItems: 'center' }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={logoDataUri} alt={siteConfig.name} width={252} height={100} />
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
