import Link from 'next/link';
import {
  ArrowRight,
  Baby,
  BookOpen,
  Coffee,
  Palette,
  Gift,
  HeartPulse,
  Home,
  Monitor,
  PawPrint,
  ShoppingBag,
  Sparkles,
  Ticket,
  UtensilsCrossed,
  type LucideIcon,
} from 'lucide-react';
import type { Category, Tint } from '@/lib/catalogue';

/** Theme-token approximation of each fixture tint, so the badges follow the active theme. */
const TINT_BADGE: Record<Tint, string> = {
  blush: 'bg-cta/25',
  mint: 'bg-good',
  lavender: 'bg-primary/10',
  sky: 'bg-info',
  butter: 'bg-warn',
  cream: 'bg-secondary',
  sage: 'bg-accent-ink/15',
  sand: 'bg-muted',
};

const CATEGORY_ICON_RULES: ReadonlyArray<{ pattern: RegExp; icon: LucideIcon }> = [
  { pattern: /beauty|skin|cosmetic|fragrance|perfume|grooming/i, icon: Sparkles },
  { pattern: /food|snack|grocer|eat|dining/i, icon: UtensilsCrossed },
  { pattern: /drink|coffee|tea|beverage/i, icon: Coffee },
  { pattern: /craft|hobb|art/i, icon: Palette },
  { pattern: /home|garden|living|clean/i, icon: Home },
  { pattern: /baby|kid|child|parent|family/i, icon: Baby },
  { pattern: /pet|dog|cat/i, icon: PawPrint },
  { pattern: /tech|digital|app|software|stream|music|game/i, icon: Monitor },
  { pattern: /health|well|vitamin|fitness/i, icon: HeartPulse },
  { pattern: /book|read|mag|news/i, icon: BookOpen },
  { pattern: /fashion|style|cloth|shop|retail/i, icon: ShoppingBag },
  { pattern: /comp|ticket|day|event|travel|cinema/i, icon: Ticket },
  { pattern: /sample|gift|freebie|treat/i, icon: Gift },
];

function categoryIconFor(category: Category): LucideIcon | null {
  const haystack = `${category.slug} ${category.shortName}`;
  return CATEGORY_ICON_RULES.find((rule) => rule.pattern.test(haystack))?.icon ?? null;
}

export function CategoryGrid({ categories }: { categories: Category[] }) {
  if (categories.length === 0) return null;

  return (
    <section aria-labelledby="category-heading" className="mt-7 sm:mt-9">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <div>
          <h2
            id="category-heading"
            className="font-display text-2xl font-extrabold tracking-tight sm:text-3xl"
          >
            Browse by category
          </h2>
          <p className="mt-1 hidden text-sm text-muted-foreground sm:block">
            Find offers for the things you&apos;re into.
          </p>
        </div>
        <Link
          href="/freebies#categories"
          className="group inline-flex min-h-11 shrink-0 items-center gap-1 text-sm font-bold text-accent-ink hover:underline"
        >
          All categories
          <ArrowRight
            className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </Link>
      </div>
      <ul className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 lg:grid-cols-6">
        {categories.slice(0, 6).map((category) => {
          const Icon = categoryIconFor(category);
          return (
            <li key={category.slug} className="flex">
              <Link
                href={`/category/${category.slug}`}
                className="card-interactive group flex min-h-14 w-full items-center gap-2.5 rounded-card border border-border bg-card p-2.5 text-left text-sm font-bold text-foreground"
              >
                <span
                  aria-hidden="true"
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-base font-extrabold text-accent-ink ${TINT_BADGE[category.tint]}`}
                >
                  {Icon ? (
                    <Icon className="h-4 w-4" strokeWidth={2.25} />
                  ) : (
                    category.shortName.charAt(0).toUpperCase()
                  )}
                </span>
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  {category.shortName}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
