import { NextResponse, type NextRequest } from 'next/server';
import { logger } from '@/lib/logger';
import { fetchProductDestination } from '@/lib/api/products';

const PRODUCT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function isAllowedDestination(value: string): URL | null {
  let destination: URL;
  try {
    destination = new URL(value);
  } catch {
    return null;
  }
  const hostAllowed =
    destination.hostname === 'awin1.com' || destination.hostname.endsWith('.awin1.com');
  if (
    destination.protocol !== 'https:' ||
    !hostAllowed ||
    destination.username ||
    destination.password ||
    (destination.port !== '' && destination.port !== '443')
  ) {
    return null;
  }
  return destination;
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ productId: string }> }
) {
  const { productId } = await params;
  const headers = {
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
  };
  if (!PRODUCT_ID_PATTERN.test(productId)) {
    return new NextResponse('Product not found', { status: 404, headers });
  }

  const result = await fetchProductDestination(productId);
  if (!result.success) {
    logger.warn('Product destination lookup failed', {
      status: result.status,
      error: result.error,
    });
    return new NextResponse('Product destination unavailable', { status: 503, headers });
  }

  const destination = isAllowedDestination(result.data.destination_url);
  if (!destination) {
    logger.error('Product destination rejected by the frontend host guard');
    return new NextResponse('Product link unavailable', { status: 502, headers });
  }
  return NextResponse.redirect(destination, { status: 302, headers });
}
