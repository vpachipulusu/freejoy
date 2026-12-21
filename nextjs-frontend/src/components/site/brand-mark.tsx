import Image from 'next/image';
import Link from 'next/link';
import { cn } from '@/lib/utils';

/** The coral spark used across the brand: hero accents, cards and empty states. */
export function Spark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={cn('h-5 w-5', className)}
      fill="currentColor"
    >
      <path d="M12 1.5c.6 4.9 4.6 8.9 9.5 9.5v2c-4.9.6-8.9 4.6-9.5 9.5h-2c-.6-4.9-4.6-8.9-9.5-9.5v-2c4.9-.6 8.9-4.6 9.5-9.5h2Z" />
    </svg>
  );
}

interface BrandMarkProps {
  /** Subtle light pill backing for dark ink surfaces like the admin sidebar. */
  inverse?: boolean;
  className?: string;
}

/** GrabYourPerks custom logo lockup (shopping bag with grabbing-hand G + stacked wordmark). */
export function BrandMark({ inverse = false, className }: BrandMarkProps) {
  return (
    <Link
      href="/"
      className={cn(
        'inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-input',
        inverse ? 'bg-background/95 px-2.5 py-1 shadow-sm' : 'pr-1',
        className
      )}
      aria-label="GrabYourPerks home"
    >
      <Image
        src="/brand-logo.png"
        alt=""
        width={720}
        height={286}
        priority
        className="h-10 w-auto shrink-0 sm:h-11"
      />
    </Link>
  );
}
