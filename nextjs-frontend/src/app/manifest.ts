import type { MetadataRoute } from 'next';
import { siteConfig } from '@/config/site';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: siteConfig.name,
    short_name: siteConfig.name,
    description: siteConfig.description,
    start_url: '/',
    display: 'standalone',
    background_color: '#FBFAF7',
    theme_color: '#F66A54',
    icons: [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
      { src: '/icon-192.png.svg', sizes: '192x192', type: 'image/svg+xml' },
      { src: '/icon-512.png.svg', sizes: '512x512', type: 'image/svg+xml' },
    ],
  };
}
