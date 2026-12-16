import { FileText, MapPin, ShieldCheck, Sparkles, Tag, type LucideIcon } from 'lucide-react';

interface TrustItem {
  title: string;
  detail: string;
  icon: LucideIcon;
  tint: string;
}

/** Site intentions, not metrics: no counts, dates, absolutes or verification claims belong here. */
const SHARED_ITEMS: ReadonlyArray<TrustItem> = [
  {
    title: 'Terms in plain words',
    detail: 'Postage, eligibility and card needs on each listing',
    icon: FileText,
    tint: 'bg-good text-good-foreground',
  },
  {
    title: 'UK offers',
    detail: 'Samples, trials, cashback, vouchers and competitions',
    icon: MapPin,
    tint: 'bg-secondary text-foreground',
  },
  {
    title: 'Clear labels',
    detail: 'Cashback and vouchers are labelled for what they are',
    icon: Tag,
    tint: 'bg-info text-info-foreground',
  },
];

const DEMO_ITEM: TrustItem = {
  title: 'Design preview',
  detail: 'Sample listings, not live offers',
  icon: Sparkles,
  tint: 'bg-warn text-warn-foreground',
};

const LIVE_ITEM: TrustItem = {
  title: 'Read the terms',
  detail: 'Offers can change at the provider, so check before you claim',
  icon: ShieldCheck,
  tint: 'bg-good text-good-foreground',
};

export function TrustStrip({ demo }: { demo: boolean }) {
  const items = [...SHARED_ITEMS, demo ? DEMO_ITEM : LIVE_ITEM];
  return (
    <section aria-label="How we list offers" className="py-7">
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:gap-4">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <li
              key={item.title}
              className="flex items-start gap-3.5 rounded-card border border-border/80 bg-card p-4 shadow-card"
            >
              <span
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-input ${item.tint}`}
              >
                <Icon className="h-4 w-4" strokeWidth={2.25} aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-bold text-foreground">{item.title}</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                  {item.detail}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
