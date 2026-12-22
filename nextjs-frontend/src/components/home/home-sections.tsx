import { InlineError } from '@/components/catalogue/inline-error';
import { fetchHomepageLaunchesSafe } from '@/lib/api/launches';
import {
  DEFAULT_QUERY,
  getCategories,
  getFeaturedOffers,
  getMerchants,
  searchOffers,
  settle,
} from '@/lib/catalogue';
import { CategoryGrid } from './category-grid';
import { FreshlyFound } from './freshly-found';
import { ProductLaunchesBand } from './product-launches-band';

const SECTION_LIMIT = 4;

/** Render crawlable catalogue links on the first response, without waiting on launches. */
export async function HomeSections({ demo }: { demo: boolean }) {
  const [categories, featured, latest, merchants] = await Promise.all([
    settle(getCategories()),
    settle(getFeaturedOffers(SECTION_LIMIT)),
    settle(searchOffers({ ...DEFAULT_QUERY, sort: 'newest' })),
    getMerchants(),
  ]);
  const featuredOffers = featured.ok ? featured.data : [];
  const seen = new Set(featuredOffers.map((offer) => offer.id));
  const recentOffers = latest.ok
    ? latest.data.items
        .filter((offer) => {
          if (seen.has(offer.id)) return false;
          seen.add(offer.id);
          return true;
        })
        .slice(0, SECTION_LIMIT)
    : [];
  const partial = featured.ok !== latest.ok;

  return (
    <>
      {categories.ok ? (
        <CategoryGrid categories={categories.data} />
      ) : (
        <InlineError
          title="Categories could not load"
          message="You can still search or browse all offers."
          className="mt-8"
        />
      )}
      {featuredOffers.length > 0 && (
        <FreshlyFound
          title="Featured offers"
          offers={featuredOffers}
          merchants={merchants}
          demo={demo}
        />
      )}
      {recentOffers.length > 0 && (
        <FreshlyFound
          title="Recently added"
          offers={recentOffers}
          merchants={merchants}
          demo={demo}
        />
      )}
      {featured.ok && latest.ok && !featuredOffers.length && !recentOffers.length && (
        <FreshlyFound title="Latest offers" offers={[]} merchants={merchants} demo={demo} />
      )}
      {(!featured.ok || !latest.ok) && (
        <InlineError
          title={
            partial
              ? `${featured.ok ? 'Recent' : 'Featured'} offers could not load`
              : 'Offers could not load'
          }
          message="Try again to refresh the offer list."
          className="mt-8"
        />
      )}
    </>
  );
}

export async function HomeLaunches() {
  return <ProductLaunchesBand launches={await fetchHomepageLaunchesSafe(4)} />;
}
