import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { SearchForm } from '@/components/site/search-form';
import { HomeHeroArt } from './home-hero-art';

export function HomeHero({ demo }: { demo: boolean }) {
  return (
    <section
      aria-labelledby="home-hero-heading"
      className="grid items-center gap-5 rounded-editorial border border-[#dcc8ef] bg-[#f3eafb] px-4 py-5 text-[#273044] dark:border-[#695281] dark:bg-[#30253d] dark:text-[#f3eafb] sm:px-8 sm:py-7 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:px-11"
    >
      <div className="min-w-0">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#7041a0] dark:text-[#dfc4fa]">
          Your UK offer finder
        </p>
        <h1
          id="home-hero-heading"
          className="mt-2 text-pretty font-display text-[clamp(2rem,4vw,3.4rem)] font-extrabold leading-[1.07] tracking-tight"
        >
          Small treats.{' '}
          <span className="block text-[#7041a0] dark:text-[#dfc4fa]">Big free energy.</span>
        </h1>
        <p className="mt-3 max-w-md text-sm leading-relaxed sm:text-base">
          Find free samples, trials and vouchers. Check the terms before you click.
        </p>
        <SearchForm
          id="home-offer-search"
          variant="hero"
          label="Search offers"
          placeholder="Brand or offer"
          className="mt-4 max-w-md"
        />
        <Link
          href="/freebies"
          className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-pill bg-[#ffca66] px-4 text-sm font-bold text-[#273044] hover:bg-[#ffda94] focus-visible:outline-[#7041a0] dark:focus-visible:outline-[#ffca66]"
        >
          Browse all offers <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
        {demo && <p className="mt-3 text-xs font-bold">Design preview with sample listings</p>}
      </div>
      <HomeHeroArt className="mx-auto hidden max-w-[25rem] lg:block" />
    </section>
  );
}
