'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Heart, Menu, Search, X } from 'lucide-react';
import { DialogOverlay } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { BrandMark } from './brand-mark';
import { MOBILE_NAV_ITEMS, SAVED_NAV_ITEM, SITE_NAV_ITEMS } from './nav-items';
import { SearchForm } from './search-form';
import { useSignedIn } from './use-signed-in';

export const PILL_CTA_CLASS =
  'inline-flex min-h-11 shrink-0 items-center justify-center whitespace-nowrap rounded-pill bg-cta px-5 text-sm font-bold text-cta-foreground shadow-pill transition-[background-color,transform,box-shadow] duration-200 hover:-translate-y-px hover:bg-cta-hover hover:shadow-card';
const ICON_BUTTON =
  'flex h-11 w-11 shrink-0 items-center justify-center rounded-pill border border-border bg-card text-foreground shadow-sm transition-[background-color,border-color] duration-200 hover:border-foreground/20 hover:bg-muted';
const ALERTS_INFO_LINK =
  'inline-flex min-h-11 shrink-0 items-center justify-center whitespace-nowrap rounded-pill border border-border px-5 text-sm font-semibold text-foreground transition-colors hover:bg-muted';

function isCurrentNav(href: string, pathname: string | null): boolean {
  return pathname === href && !href.includes('#') && !href.includes('?');
}

/**
 * Public header (design screens 01-04 desktop, 05-07 mobile). Desktop: stacked wordmark, 5 single-row
 * nav links, expandable search trigger, Saved, Log in / Dashboard, coral alerts pill. Below 1024px:
 * wordmark, search toggle, and a focus-trapped menu sheet (Radix dialog). Sign-in is optional
 * everywhere: "Log in" is a plain link to /login. The markup is session-blind (static pages); after
 * hydration `useSignedIn` swaps "Log in" for a "Dashboard" link when a session cookie exists.
 */
export function SiteHeader({ alertsLive = false }: { alertsLive?: boolean }) {
  const alertsLabel = alertsLive ? 'Get free alerts' : 'Email alerts';
  const alertsClass = alertsLive ? PILL_CTA_CLASS : ALERTS_INFO_LINK;
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchTrigger = useRef<HTMLButtonElement>(null);
  const signedIn = useSignedIn();
  const account = signedIn
    ? { href: '/dashboard', label: 'Dashboard', prefetch: false }
    : { href: '/login', label: 'Log in', prefetch: undefined };

  useEffect(() => {
    if (!searchOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setSearchOpen(false);
        searchTrigger.current?.focus();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [searchOpen]);

  return (
    <header className="sticky top-0 z-40 border-b border-border/80 bg-background/95 shadow-[0_1px_0_hsl(var(--border)/0.45)] backdrop-blur-md supports-[backdrop-filter]:bg-background/85">
      <div className="mx-auto flex h-[72px] max-w-content items-center gap-4 px-4 sm:px-6">
        <BrandMark />

        <nav aria-label="Main" className="hidden lg:block">
          <ul className="flex items-center gap-1">
            {SITE_NAV_ITEMS.map(({ href, label }) => {
              const current = isCurrentNav(href, pathname);
              return (
                <li key={href} className="shrink-0">
                  <Link
                    href={href}
                    aria-current={current ? 'page' : undefined}
                    className={cn(
                      'inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-pill px-3 text-sm font-semibold text-foreground transition-colors duration-200 hover:bg-muted/90 xl:px-3.5',
                      current && 'bg-accent text-accent-ink shadow-sm'
                    )}
                  >
                    {label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="ml-auto hidden items-center justify-end gap-2 lg:flex">
          <button
            type="button"
            className={cn(ICON_BUTTON, searchOpen && 'border-foreground/25 bg-muted')}
            aria-expanded={searchOpen}
            aria-controls="site-header-search"
            aria-label={searchOpen ? 'Close search' : 'Search freebies'}
            onClick={(event) => {
              searchTrigger.current = event.currentTarget;
              setSearchOpen((open) => !open);
            }}
          >
            {searchOpen ? (
              <X className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Search className="h-5 w-5" aria-hidden="true" />
            )}
          </button>
          <Link
            href={SAVED_NAV_ITEM.href}
            aria-current={pathname === SAVED_NAV_ITEM.href ? 'page' : undefined}
            className={cn(
              'inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-pill px-3 text-sm font-semibold text-foreground transition-colors duration-200 hover:bg-muted/90',
              pathname === SAVED_NAV_ITEM.href && 'bg-accent text-accent-ink shadow-sm'
            )}
          >
            <Heart className="h-4 w-4 shrink-0" aria-hidden="true" />
            {/* Icon only at 1024px so the row stays airy; the word shows from 1280px. */}
            <span className="sr-only xl:not-sr-only">{SAVED_NAV_ITEM.label}</span>
          </Link>
          <Link
            href={account.href}
            // The dashboard layout verifies the session and loads the profile: never prefetch it from public pages.
            prefetch={account.prefetch}
            className="inline-flex min-h-11 min-w-[6rem] shrink-0 items-center justify-center whitespace-nowrap rounded-pill px-3 text-sm font-semibold text-foreground transition-colors duration-200 hover:bg-muted/90"
          >
            {account.label}
          </Link>
          <Link href="/alerts" className={alertsClass}>
            {alertsLabel}
          </Link>
        </div>

        <div className="ml-auto flex items-center gap-2 lg:hidden">
          <button
            type="button"
            className={cn(ICON_BUTTON, searchOpen && 'border-foreground/25 bg-muted')}
            aria-expanded={searchOpen}
            aria-controls="site-header-search"
            aria-label={searchOpen ? 'Close search' : 'Search freebies'}
            onClick={(event) => {
              searchTrigger.current = event.currentTarget;
              setSearchOpen((open) => !open);
            }}
          >
            {searchOpen ? (
              <X className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Search className="h-5 w-5" aria-hidden="true" />
            )}
          </button>

          <DialogPrimitive.Root
            open={menuOpen}
            onOpenChange={(open) => {
              setMenuOpen(open);
              if (open) setSearchOpen(false);
            }}
          >
            <DialogPrimitive.Trigger className={ICON_BUTTON} aria-label="Open menu">
              <Menu className="h-5 w-5" aria-hidden="true" />
            </DialogPrimitive.Trigger>
            <DialogPrimitive.Portal>
              <DialogOverlay className="bg-foreground/40 backdrop-blur-[2px]" />
              <DialogPrimitive.Content
                aria-describedby={undefined}
                className="fixed inset-y-0 right-0 z-50 flex w-full max-w-sm flex-col gap-6 border-l border-border bg-background p-6 shadow-editorial data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right"
              >
                <div className="flex items-center justify-between border-b border-border pb-4">
                  <DialogPrimitive.Title className="font-display text-xl font-extrabold">
                    Menu
                  </DialogPrimitive.Title>
                  <DialogPrimitive.Close aria-label="Close menu" className={ICON_BUTTON}>
                    <X className="h-5 w-5" aria-hidden="true" />
                  </DialogPrimitive.Close>
                </div>
                <nav aria-label="Main">
                  <ul className="flex flex-col gap-1.5">
                    {MOBILE_NAV_ITEMS.map(({ href, label }) => {
                      const current = isCurrentNav(href, pathname);
                      return (
                        <li key={href}>
                          <Link
                            href={href}
                            aria-current={current ? 'page' : undefined}
                            onClick={() => setMenuOpen(false)}
                            className={cn(
                              'flex min-h-12 items-center rounded-input px-3.5 text-base font-semibold transition-colors hover:bg-muted',
                              current && 'bg-accent text-accent-ink'
                            )}
                          >
                            {label}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </nav>
                <div className="mt-auto flex flex-col gap-3 border-t border-border pt-5">
                  <Link href="/alerts" onClick={() => setMenuOpen(false)} className={alertsClass}>
                    {alertsLabel}
                  </Link>
                  <Link
                    href={account.href}
                    prefetch={account.prefetch}
                    onClick={() => setMenuOpen(false)}
                    className="inline-flex min-h-11 items-center justify-center rounded-pill border border-border bg-card px-5 text-sm font-semibold transition-colors hover:bg-muted"
                  >
                    {account.label}
                  </Link>
                </div>
              </DialogPrimitive.Content>
            </DialogPrimitive.Portal>
          </DialogPrimitive.Root>
        </div>
      </div>

      {searchOpen && (
        <div
          id="site-header-search"
          className="border-t border-border bg-background/95 px-4 py-3 sm:px-6"
        >
          <div className="mx-auto max-w-content">
            <SearchForm id="header-site-search" autoFocus className="w-full" />
          </div>
        </div>
      )}
    </header>
  );
}
